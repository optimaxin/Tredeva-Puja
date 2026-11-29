import { HttpException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { buildPage, parsePageQuery, type Page } from '../../common/pagination/cursor.js';
import type { RequestKind } from '../../db/schema/temple-portal.js';
import { OUTBOX_TOPIC } from '../../workers/outbox-topics.js';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { ChadawaOfferingsAdminService } from '../chadawa/chadawa-offerings-admin.service.js';
import {
  CHADAWA_REPOSITORY,
  type ChadawaRepository,
} from '../chadawa/repositories/chadawa.repository.js';
import type { CreateOfferingBody } from '../chadawa/dto/schemas.js';
import { TemplePujasAdminService } from '../temple-pujas/temple-pujas-admin.service.js';
import type { CreatePujaBody } from '../temple-pujas/dto/schemas.js';
import {
  templePujaExists,
  templePujaNotFound,
  templeSlotNotFound,
} from '../temple-pujas/errors.js';
import {
  TEMPLE_PUJAS_REPOSITORY,
  type SlotRecord,
  type TemplePujasRepository,
} from '../temple-pujas/repositories/temple-pujas.repository.js';
import { offeringNotFound, offeringSlugTaken } from '../temples/errors.js';
import { TemplesAdminService } from '../temples/temples-admin.service.js';
import { LIST_MAX_LIMIT, MAX_PENDING_REQUESTS, SLOT_CANCEL_SECOND_PASS_MS } from './constants.js';
import {
  KIND_TARGETS,
  parseRequestPayload,
  type AdminRequestsQuery,
  type ApproveBody,
  type CreateRequestBody,
  type RejectBody,
  type RequestsQuery,
} from './dto/schemas.js';
import {
  requestDuplicate,
  requestLimit,
  requestNotApplicable,
  requestNotFound,
  requestNotPending,
  slotNotEditable,
  validationFailed,
  portalRoleTooLow,
} from './errors.js';
import { istIso } from './range.js';
import {
  TEMPLE_PORTAL_REPOSITORY,
  type AuditBuilder,
  type Keyset,
  type RequestRecord,
  type RequestRow,
  type TemplePortalRepository,
} from './repositories/temple-portal.repository.js';
import type { TempleScope } from './temple-scope.guard.js';
import { toAdminRequestView, toRequestView } from './views.js';

const isKeyset = (v: Record<string, unknown>): v is Keyset & Record<string, unknown> =>
  typeof v['at'] === 'string' && typeof v['id'] === 'string' && !Number.isNaN(Date.parse(v['at']));

/** Audit summary of a request: ids, kind and state (the free text reason / note is audited as `reason` / `decisionNote`). */
const requestAudit = (r: RequestRecord | null) =>
  r && {
    templeId: r.templeId,
    kind: r.kind,
    targetId: r.targetId,
    status: r.status,
    reason: r.reason,
    decisionNote: r.decisionNote,
    applied: r.appliedAt !== null,
  };

const slotSummary = (templeId: string) => (s: SlotRecord | null) =>
  s && {
    templeId,
    templePujaId: s.templePujaId,
    startsAt: s.startsAt.toISOString(),
    capacity: s.capacity,
    booked: s.booked,
    status: s.status,
  };

/**
 * Change requests. The TEMPLE files them (manager / owner) for everything that touches money or the catalogue and can
 * withdraw them; an ADMIN (`temples.manage`) approves or rejects.
 *
 * Approving a request is exactly-once and all-or-nothing from the request's point of view: the request row is locked, the
 * payload is VALIDATED AGAIN against the world as it is now, then applied through the existing admin services (the same business
 * rules and audit rows as when an admin does it by hand), and only then marked approved with its audit row and the e-mail to
 * the temple. If anything no longer applies (a taken slug, a deleted target, a started slot) the approval answers 409
 * TEMPLE_REQUEST_NOT_APPLICABLE and the request stays `pending`. Each admin service commits in its own transaction, so a
 * crash in the instant between the apply and the final update could leave the change applied with the request still
 * `pending`; re-approving then fails re-validation (or re-applies an idempotent change) rather than doubling it.
 */
@Injectable()
export class TemplePortalRequestsService {
  private readonly logger = new Logger('TemplePortalRequests');
  private readonly clock: Clock;

  constructor(
    @Inject(TEMPLE_PORTAL_REPOSITORY) private readonly repo: TemplePortalRepository,
    @Inject(CHADAWA_REPOSITORY) private readonly offerings: ChadawaRepository,
    @Inject(TEMPLE_PUJAS_REPOSITORY) private readonly pujas: TemplePujasRepository,
    private readonly offeringsAdmin: ChadawaOfferingsAdminService,
    private readonly pujasAdmin: TemplePujasAdminService,
    private readonly templesAdmin: TemplesAdminService,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  // ------------------------------------------------------------------------------------------ labels
  /** A human label of what the request is about (offering / puja name, slot time), for the lists. */
  private async label(r: RequestRecord): Promise<string | null> {
    if (!r.targetId || !r.targetType) return null;
    if (r.targetType === 'offering')
      return (await this.offerings.findOffering(r.targetId))?.name ?? null;
    if (r.targetType === 'temple_puja')
      return (await this.pujas.findPuja(r.targetId))?.name ?? null;
    const ctx = await this.pujas.findSlotContext(r.targetId);
    return ctx
      ? `${ctx.puja.name} ${istIso(ctx.slot.startsAt).slice(0, 16).replace('T', ' ')} IST`
      : null;
  }

  private async view(r: RequestRow) {
    return toRequestView(r, { targetLabel: await this.label(r) });
  }
  private async adminView(r: RequestRow) {
    return toAdminRequestView(r, { targetLabel: await this.label(r) });
  }

  // ------------------------------------------------------------------------------------------ the temple side
  async create(scope: TempleScope, body: CreateRequestBody, m: AuditMeta) {
    const kind = body.kind;
    const targetType = KIND_TARGETS[kind];
    if (targetType === null && body.targetId !== undefined) {
      throw validationFailed('targetId is not allowed for this kind of request');
    }
    if (targetType !== null && body.targetId === undefined) {
      throw validationFailed('targetId is required for this kind of request');
    }
    const parsed = parseRequestPayload(kind, body.payload);
    if (!parsed.ok) throw validationFailed('The request payload is not valid', parsed.issues);
    await this.checkFilable(scope, kind, body.targetId, parsed.payload);

    const result = await this.repo.createRequest(
      {
        templeId: scope.templeId,
        requestedBy: scope.userId,
        kind,
        targetType,
        targetId: body.targetId ?? null,
        payload: parsed.payload,
        reason: body.reason,
      },
      MAX_PENDING_REQUESTS,
      (_before, after) => ({
        action: 'temple_portal.request.create',
        targetType: 'temple_change_request',
        targetId: after?.id ?? '',
        requestId: m.requestId,
        ip: m.ip,
        before: null,
        after: requestAudit(after),
      }),
      (r) => [
        {
          topic: OUTBOX_TOPIC.templePortalRequestFiled,
          payload: { requestId: r.id },
          dedupeKey: `temple-request-filed:${r.id}`,
        },
      ],
    );
    if (!result.ok)
      throw result.reason === 'limit' ? requestLimit(MAX_PENDING_REQUESTS) : requestDuplicate();
    const row = await this.repo.findRequest(scope.templeId, result.request.id);
    if (!row) throw requestNotFound();
    return this.view(row);
  }

  /** What can be checked when the request is FILED (it is checked again when it is approved). */
  private async checkFilable(
    scope: TempleScope,
    kind: RequestKind,
    targetId: string | undefined,
    payload: Record<string, unknown>,
  ): Promise<void> {
    switch (kind) {
      case 'offering_change_amount': {
        const o = await this.offerings.findOffering(targetId!);
        if (!o || o.templeId !== scope.templeId) throw offeringNotFound();
        return;
      }
      case 'puja_change_price': {
        const p = await this.pujas.findPuja(targetId!);
        if (!p || p.templeId !== scope.templeId) throw templePujaNotFound();
        return;
      }
      case 'slot_cancel': {
        const s = await this.repo.findSlot(scope.templeId, targetId!);
        if (!s) throw templeSlotNotFound();
        if (s.status === 'cancelled') throw slotNotEditable('cancelled');
        if (s.startsAt <= this.clock()) throw slotNotEditable('past');
        return;
      }
      case 'offering_create': {
        const slug = String(payload['slug']);
        if ((await this.offerings.listOfferings(scope.templeId)).some((o) => o.slug === slug)) {
          throw offeringSlugTaken();
        }
        return;
      }
      case 'puja_create': {
        const typeId = String(payload['pujaTypeId']);
        if ((await this.pujas.listPujas(scope.templeId)).some((p) => p.pujaTypeId === typeId)) {
          throw templePujaExists();
        }
        return;
      }
      default:
        return;
    }
  }

  async list(
    scope: TempleScope,
    q: RequestsQuery,
  ): Promise<Page<Awaited<ReturnType<TemplePortalRequestsService['view']>>>> {
    const page = parsePageQuery<Keyset & Record<string, unknown>>(q, {
      validate: isKeyset,
      maxLimit: LIST_MAX_LIMIT,
    });
    const rows = await this.repo.listRequests({
      templeId: scope.templeId,
      ...(q.status ? { status: q.status } : {}),
      ...(page.after ? { after: page.after } : {}),
      limit: page.fetchLimit,
    });
    const built = buildPage(rows, page.limit, (r) => ({ at: r.createdAt.toISOString(), id: r.id }));
    return {
      items: await Promise.all(built.items.map((r) => this.view(r))),
      nextCursor: built.nextCursor,
    };
  }

  async get(scope: TempleScope, id: string) {
    const row = await this.repo.findRequest(scope.templeId, id);
    if (!row) throw requestNotFound();
    return this.view(row);
  }

  /** A manager withdraws their own pending requests; an owner can withdraw any pending request of the temple. */
  async withdraw(scope: TempleScope, id: string, m: AuditMeta) {
    const row = await this.repo.findRequest(scope.templeId, id);
    if (!row) throw requestNotFound();
    if (scope.portalRole !== 'owner' && row.requestedBy !== scope.userId) {
      throw portalRoleTooLow('owner');
    }
    const r = await this.repo.withdrawRequest(scope.templeId, id, {
      byUserId: scope.userId,
      now: this.clock(),
      audit: (before, after) => ({
        action: 'temple_portal.request.withdraw',
        targetType: 'temple_change_request',
        targetId: id,
        requestId: m.requestId,
        ip: m.ip,
        before: requestAudit(before),
        after: requestAudit(after),
      }),
    });
    if (!r.ok) throw r.reason === 'not_found' ? requestNotFound() : requestNotPending(r.status);
    return this.view(r.request);
  }

  // ------------------------------------------------------------------------------------------ the admin side
  async adminList(q: AdminRequestsQuery) {
    const oldestFirst = q.status === 'pending';
    const page = parsePageQuery<Keyset & Record<string, unknown>>(q, {
      validate: isKeyset,
      maxLimit: LIST_MAX_LIMIT,
    });
    const rows = await this.repo.listRequests({
      ...(q.templeId ? { templeId: q.templeId } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(page.after ? { after: page.after } : {}),
      oldestFirst,
      limit: page.fetchLimit,
    });
    const built = buildPage(rows, page.limit, (r) => ({ at: r.createdAt.toISOString(), id: r.id }));
    return {
      items: await Promise.all(built.items.map((r) => this.adminView(r))),
      nextCursor: built.nextCursor,
    };
  }

  async adminGet(id: string) {
    const row = await this.repo.findRequest(null, id);
    if (!row) throw requestNotFound();
    return this.adminView(row);
  }

  private decidedAudit(m: AuditMeta, action: string): AuditBuilder<RequestRecord> {
    return (before, after) => ({
      action,
      targetType: 'temple_change_request',
      targetId: (after ?? before)?.id ?? '',
      requestId: m.requestId,
      ip: m.ip,
      before: requestAudit(before),
      after: requestAudit(after),
    });
  }

  private decidedOutbox = (r: RequestRecord) => [
    {
      topic: OUTBOX_TOPIC.templePortalRequestDecided,
      payload: { requestId: r.id },
      dedupeKey: `temple-request-decided:${r.id}`,
    },
  ];

  async approve(actor: AuthUser, id: string, body: ApproveBody, m: AuditMeta) {
    const r = await this.repo.approveRequest(id, {
      decidedBy: actor.id,
      note: body.note ?? null,
      now: this.clock(),
      apply: (req) => this.apply(actor, req, m),
      audit: this.decidedAudit(m, 'temple_portal.request.approve'),
      outbox: this.decidedOutbox,
    });
    if (!r.ok) throw r.reason === 'not_found' ? requestNotFound() : requestNotPending(r.status);
    return this.adminView(r.request);
  }

  async reject(actor: AuthUser, id: string, body: RejectBody, m: AuditMeta) {
    const r = await this.repo.rejectRequest(id, {
      decidedBy: actor.id,
      note: body.note,
      now: this.clock(),
      audit: this.decidedAudit(m, 'temple_portal.request.reject'),
      outbox: this.decidedOutbox,
    });
    if (!r.ok) throw r.reason === 'not_found' ? requestNotFound() : requestNotPending(r.status);
    return this.adminView(r.request);
  }

  // ------------------------------------------------------------------------------------------ applying
  /**
   * Re-validates and applies one request (the world may have changed since it was filed). Any client error of the admin
   * services (taken slug, missing target, bad reference, ...) becomes 409 TEMPLE_REQUEST_NOT_APPLICABLE; a server error
   * propagates as is. Either way the request is left `pending`.
   */
  private async apply(actor: AuthUser, req: RequestRecord, m: AuditMeta): Promise<void> {
    const parsed = parseRequestPayload(req.kind, req.payload);
    if (!parsed.ok) throw requestNotApplicable('payload_invalid');
    const payload = parsed.payload;
    try {
      switch (req.kind) {
        case 'offering_create':
          await this.offeringsAdmin.create(actor, req.templeId, payload as CreateOfferingBody, m);
          return;
        case 'offering_change_amount':
          await this.offeringsAdmin.update(actor, req.templeId, req.targetId!, payload, m);
          return;
        case 'puja_create':
          await this.pujasAdmin.createPuja(actor, req.templeId, payload as CreatePujaBody, m);
          return;
        case 'puja_change_price':
          await this.pujasAdmin.updatePuja(
            actor,
            req.templeId,
            req.targetId!,
            { pricePaise: payload['pricePaise'] as number },
            m,
          );
          return;
        case 'profile_change':
          await this.templesAdmin.update(actor, req.templeId, payload, m);
          return;
        case 'slot_cancel':
          await this.cancelSlot(actor, req, m);
          return;
      }
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) {
        const code = (err.getResponse() as { code?: string }).code ?? 'rejected';
        if (code === 'TEMPLE_REQUEST_NOT_APPLICABLE') throw err;
        this.logger.log(`request ${req.id} no longer applies: ${code}`);
        throw requestNotApplicable(code);
      }
      throw err;
    }
  }

  /**
   * Cancels the slot and queues the refund of every confirmed booking through the EXISTING refund path (transfer reversal
   * first, then the refund; the temple itself can never refund). The cancel and the queued jobs commit together. A second
   * pass 20 minutes later catches a seat that was paid after the cancel (seats are held for 15 minutes).
   */
  private async cancelSlot(actor: AuthUser, req: RequestRecord, m: AuditMeta): Promise<void> {
    const now = this.clock();
    const payload = { slotId: req.targetId!, actorId: actor.id, requestId: req.id };
    const summary = slotSummary(req.templeId);
    const r = await this.repo.cancelSlot(req.targetId!, {
      templeId: req.templeId,
      actorId: actor.id,
      now,
      audit: (before, after) => ({
        action: 'temple_portal.slot.cancel',
        targetType: 'temple_puja_slot',
        targetId: req.targetId!,
        requestId: m.requestId,
        ip: m.ip,
        before: summary(before),
        after: summary(after),
      }),
      outbox: [
        {
          topic: OUTBOX_TOPIC.templePortalSlotCancelRefund,
          payload,
          dedupeKey: `slot-cancel-refund:${req.targetId}:1`,
        },
        {
          topic: OUTBOX_TOPIC.templePortalSlotCancelRefund,
          payload,
          dedupeKey: `slot-cancel-refund:${req.targetId}:2`,
          availableAt: new Date(now.getTime() + SLOT_CANCEL_SECOND_PASS_MS),
        },
      ],
    });
    if (r.ok) return;
    throw requestNotApplicable(
      r.reason === 'not_found'
        ? 'slot_not_found'
        : r.reason === 'already_cancelled'
          ? 'slot_already_cancelled'
          : 'slot_started',
    );
  }
}
