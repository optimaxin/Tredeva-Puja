import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import type { LinkedAccountEvent } from '../bookings/payments/temple-order-events.js';
import type { CreateLinkedAccountBody } from './dto/schemas.js';
import { linkedAccountMissing, templeNotFound, templeNotReady } from './errors.js';
import {
  TEMPLES_REPOSITORY,
  type AuditBuilder,
  type LinkedAccountPatch,
  type LinkedAccountRecord,
  type TemplesRepository,
} from './repositories/temples.repository.js';
import {
  ROUTE_PROVIDER,
  mapLinkedAccountStatus,
  type LinkedAccountSnapshot,
  type RouteProvider,
} from './route/route-provider.js';
import { TempleOnboardingService } from './temple-onboarding.service.js';
import { toLinkedAccountView } from './temples-view.js';

const linkedAudit = (l: LinkedAccountRecord | null) =>
  l && {
    status: l.status,
    statusDetail: l.statusDetail,
    providerAccountId: l.providerAccountId,
    providerProductId: l.providerProductId,
    settlementSubmitted: l.settlementSubmittedAt !== null,
  };

/**
 * The temple's Razorpay Route linked account (decision 4). `create` walks the provider steps and SAVES AFTER EACH ONE, so
 * a failure half way never loses the account id; calling it again resumes where it stopped (it never creates a second
 * account). Needs the trust document and a VERIFIED bank account. The status is mirrored from the provider (`refresh`, or a
 * webhook through `TemplesEventHandler`); only an `activated` account makes the temple bookable.
 */
@Injectable()
export class TempleLinkedAccountService {
  private readonly logger = new Logger('LinkedAccount');
  private readonly clock: Clock;

  constructor(
    @Inject(TEMPLES_REPOSITORY) private readonly repo: TemplesRepository,
    @Inject(ROUTE_PROVIDER) private readonly route: RouteProvider,
    private readonly onboarding: TempleOnboardingService,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  private audit(m: AuditMeta, action: string, templeId: string): AuditBuilder<LinkedAccountRecord> {
    return (before, after) => ({
      action,
      targetType: 'temple_linked_account',
      targetId: templeId,
      requestId: m.requestId,
      ip: m.ip,
      before: linkedAudit(before),
      after: linkedAudit(after),
    });
  }

  async get(templeId: string) {
    if (!(await this.repo.findTemple(templeId))) throw templeNotFound();
    return toLinkedAccountView(await this.repo.getLinkedAccount(templeId));
  }

  async create(actor: AuthUser, templeId: string, body: CreateLinkedAccountBody, m: AuditMeta) {
    const temple = await this.repo.findTemple(templeId);
    if (!temple) throw templeNotFound();
    const o = await this.repo.getOnboarding(templeId);
    const missing: string[] = [];
    if (!o?.documentKey) missing.push('trust_document');
    if (!o?.bankVerifiedAt) missing.push('bank_verified');
    if (temple.legalName.length < 4) missing.push('legal_name_min_4_characters');
    if (missing.length > 0) throw templeNotReady(missing);

    let linked = await this.repo.getLinkedAccount(templeId);
    // 1. the account (never twice)
    if (!linked) {
      const created = await this.route.createLinkedAccount({
        referenceId: temple.id,
        legalBusinessName: temple.legalName,
        businessType: body.businessType,
        email: body.email,
        phone: body.phone,
        contactName: body.contactName,
        category: body.category,
        subcategory: body.subcategory,
        registeredAddress: {
          street1: body.address.street1,
          ...(body.address.street2 ? { street2: body.address.street2 } : {}),
          city: body.address.city,
          state: body.address.state,
          postalCode: body.address.postalCode,
        },
        ...(body.pan ? { pan: body.pan } : {}),
        ...(body.gst ? { gst: body.gst } : {}),
      });
      linked = await this.repo.saveLinkedAccount(
        templeId,
        {
          providerAccountId: created.accountId,
          status: mapLinkedAccountStatus(created.status, null),
          statusDetail: null,
          lastSyncedAt: this.clock(),
        },
        actor.id,
        this.audit(m, 'temples.linked_account.create', templeId),
      );
      if (body.stakeholder) {
        // Only on the first run (a resume never repeats it). A failure here is surfaced; the account id is already saved.
        await this.route.addStakeholder(linked.providerAccountId, {
          name: body.stakeholder.name,
          email: body.stakeholder.email,
          ...(body.stakeholder.percentageOwnership !== undefined
            ? { percentageOwnership: body.stakeholder.percentageOwnership }
            : {}),
          ...(body.stakeholder.phone ? { phone: body.stakeholder.phone } : {}),
          ...(body.stakeholder.pan ? { pan: body.stakeholder.pan } : {}),
          director: true,
        });
      }
    }
    // 2. the Route product
    if (!linked.providerProductId) {
      const product = await this.route.requestRouteProduct(linked.providerAccountId);
      linked = await this.repo.saveLinkedAccount(
        templeId,
        { providerProductId: product.productId, lastSyncedAt: this.clock() },
        actor.id,
        this.audit(m, 'temples.linked_account.product', templeId),
      );
    }
    // 3. the settlement bank account (the plain number lives only in this call)
    if (!linked.settlementSubmittedAt) {
      const details = await this.onboarding.settlementDetails(templeId);
      const settled = await this.route.updateSettlement(
        linked.providerAccountId,
        linked.providerProductId!,
        details,
      );
      linked = await this.repo.saveLinkedAccount(
        templeId,
        {
          settlementSubmittedAt: this.clock(),
          status: mapLinkedAccountStatus('created', settled.activationStatus),
          lastSyncedAt: this.clock(),
        },
        actor.id,
        this.audit(m, 'temples.linked_account.settlement', templeId),
      );
    }
    return toLinkedAccountView(linked);
  }

  /** Re-reads the account from the provider (the admin "Refresh" button) and mirrors its status. */
  async refresh(actor: AuthUser | null, templeId: string, m: AuditMeta | null) {
    const linked = await this.repo.getLinkedAccount(templeId);
    if (!linked) {
      if (!(await this.repo.findTemple(templeId))) throw templeNotFound();
      throw linkedAccountMissing();
    }
    const snapshot = await this.route.fetchLinkedAccount(
      linked.providerAccountId,
      linked.providerProductId,
    );
    const saved = await this.repo.saveLinkedAccount(
      templeId,
      this.patchFrom(linked, snapshot),
      actor?.id ?? null,
      actor && m ? this.audit(m, 'temples.linked_account.refresh', templeId) : null,
    );
    return toLinkedAccountView(saved);
  }

  private patchFrom(linked: LinkedAccountRecord, s: LinkedAccountSnapshot): LinkedAccountPatch {
    return {
      status: s.status,
      statusDetail:
        s.requirements.length > 0
          ? `requirements: ${s.requirements.join(', ')}`.slice(0, 500)
          : null,
      lastSyncedAt: this.clock(),
      ...(s.productId && !linked.providerProductId ? { providerProductId: s.productId } : {}),
    };
  }

  /**
   * A `product.route.*` / `account.*` webhook: find our account (by product id, or the account id with or without the
   * `acc_` prefix) and RE-READ it from the provider (the event only says "something changed"). Returns false when the
   * account is not ours.
   */
  async onProviderEvent(event: LinkedAccountEvent): Promise<boolean> {
    let linked = event.productId
      ? await this.repo.findLinkedAccountByProductId(event.productId)
      : null;
    if (!linked && event.accountId) {
      const id = event.accountId;
      linked =
        (await this.repo.findLinkedAccountByProviderId(id)) ??
        (await this.repo.findLinkedAccountByProviderId(
          id.startsWith('acc_') ? id.slice(4) : `acc_${id}`,
        ));
    }
    if (!linked) return false;
    this.logger.log(
      `linked account of temple ${linked.templeId} changed (${event.event}): refreshing`,
    );
    await this.refresh(null, linked.templeId, null);
    return true;
  }
}
