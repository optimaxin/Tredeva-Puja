import { HttpException, HttpStatus, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { buildPage, parsePageQuery, type Page } from '../../common/pagination/cursor.js';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import type {
  BookingSamagriKitView,
  BookingSamagriView,
} from '../bookings/booking-detail-extras.js';
import {
  BOOKINGS_REPOSITORY,
  type BookingsRepository,
} from '../bookings/repositories/bookings.repository.js';
import type { BookingRecord } from '../bookings/repositories/records.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PANDIT_DIRECTORY, type PanditDirectory } from '../realtime/pandit-directory.js';
import { CODE_RETRIES, SAMAGRI_DEFAULT_LIMIT } from './constants.js';
import type {
  AdjustStockBody,
  CreateKitBody,
  CreatePickupPointBody,
  IssueUnitsBody,
  KitQueryInput,
  PickupPointQueryInput,
  ReceiveStockBody,
  ScanBody,
  StockQueryInput,
  UnitQueryInput,
  UpdateKitBody,
  UpdatePickupPointBody,
  VoidUnitBody,
} from './dto/schemas.js';
import {
  bookingHasKit,
  bookingNotFound,
  bookingNotScannable,
  insufficientStock,
  kitAlreadyTaken,
  kitInvalid,
  kitMismatch,
  kitNotActive,
  kitNotFound,
  kitSigningNotConfigured,
  kitSkuTaken,
  panditRequired,
  pickupPointInactive,
  pickupPointNotFound,
  pujaTypeNotFound,
  unitNotFound,
  unitNotVoidable,
} from './errors.js';
import {
  KIT_CODE_RE,
  buildKitPayload,
  generateKitCode,
  parseKitPayload,
  safeEqual,
  type KitSigner,
  type KitVerdict,
} from './kit-signing.js';
import { toKitView, toPointView, toStockView, toUnitView, type KitView } from './samagri-view.js';
import {
  BookingHasKitError,
  InsufficientStockError,
  KitSkuTakenError,
  SAMAGRI_REPOSITORY,
  UnitCodeTakenError,
  type KitRecord,
  type PickupPointRecord,
  type SamagriRepository,
  type TxAudit,
  type UnitRecord,
} from './repositories/samagri.repository.js';

export const KIT_SIGNER = Symbol('KIT_SIGNER');

const SCANNABLE = ['pandit_assigned', 'pandit_en_route'];

const kitSummary = (k: KitRecord | null) =>
  k ? { sku: k.sku, status: k.status, items: k.items.length, pricePaise: k.pricePaise } : null;

@Injectable()
export class SamagriService implements BookingSamagriView {
  private readonly logger = new Logger('Samagri');
  private readonly clock: Clock;

  constructor(
    @Inject(SAMAGRI_REPOSITORY) private readonly repo: SamagriRepository,
    @Inject(KIT_SIGNER) private readonly signer: KitSigner,
    @Inject(BOOKINGS_REPOSITORY) private readonly bookings: BookingsRepository,
    @Inject(PANDIT_DIRECTORY) private readonly pandits: PanditDirectory,
    @Optional()
    @Inject(NotificationsService)
    private readonly notifications: NotificationsService | null = null,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  private audit(
    m: AuditMeta,
    action: string,
    targetType: string,
    targetId: string,
    before: unknown,
    after: unknown,
  ): TxAudit {
    return { action, targetType, targetId, requestId: m.requestId, ip: m.ip, before, after };
  }

  // ------------------------------------------------------------------------------------------------ kits
  async listKits(q: KitQueryInput): Promise<Page<KitView>> {
    const page = parsePageQuery<{ s: string; i: string }>(q, {
      defaultLimit: SAMAGRI_DEFAULT_LIMIT,
      maxLimit: 50,
      validate: (v): v is { s: string; i: string } =>
        typeof v.s === 'string' && typeof v.i === 'string',
    });
    const rows = await this.repo.listKits({
      ...(q.status ? { status: q.status } : {}),
      ...(page.after ? { after: { sku: page.after.s, id: page.after.i } } : {}),
      limit: page.fetchLimit,
    });
    return buildPage(rows.map(toKitView), page.limit, (k) => ({ s: k.sku, i: k.id }));
  }

  async getKit(id: string): Promise<KitView> {
    const k = await this.repo.findKit(id);
    if (!k) throw kitNotFound();
    return toKitView(k);
  }

  async createKit(actor: AuthUser, body: CreateKitBody, m: AuditMeta): Promise<KitView> {
    try {
      const k = await this.repo.createKit(
        {
          sku: body.sku,
          nameEn: body.nameEn,
          nameHi: body.nameHi,
          items: body.items,
          pricePaise: body.pricePaise,
        },
        actor.id,
        (after) =>
          this.audit(m, 'samagri.kit.create', 'samagri_kit', after.id, null, kitSummary(after)),
      );
      return toKitView(k);
    } catch (e) {
      if (e instanceof KitSkuTakenError) throw kitSkuTaken();
      throw e;
    }
  }

  async updateKit(
    actor: AuthUser,
    id: string,
    body: UpdateKitBody,
    m: AuditMeta,
  ): Promise<KitView> {
    try {
      const k = await this.repo.updateKit(id, body, actor.id, (before, after) =>
        this.audit(
          m,
          'samagri.kit.update',
          'samagri_kit',
          id,
          kitSummary(before),
          kitSummary(after),
        ),
      );
      if (!k) throw kitNotFound();
      return toKitView(k);
    } catch (e) {
      if (e instanceof KitSkuTakenError) throw kitSkuTaken();
      throw e;
    }
  }

  /** Points a puja type at a kit (or clears it). The kit must exist. */
  async linkPuja(
    actor: AuthUser,
    pujaTypeId: string,
    kitId: string | null,
    m: AuditMeta,
  ): Promise<{ pujaTypeId: string; kitId: string | null }> {
    if (kitId && !(await this.repo.findKit(kitId))) throw kitNotFound();
    const ok = await this.repo.linkPuja(
      pujaTypeId,
      kitId,
      actor.id,
      this.audit(m, 'samagri.kit.link_puja', 'puja_type', pujaTypeId, null, { kitId }),
    );
    if (!ok) throw pujaTypeNotFound();
    return { pujaTypeId, kitId };
  }

  // ------------------------------------------------------------------------------------------------ pickup points
  async listPickupPoints(q: PickupPointQueryInput) {
    const page = parsePageQuery<{ n: string; i: string }>(q, {
      defaultLimit: SAMAGRI_DEFAULT_LIMIT,
      maxLimit: 50,
      validate: (v): v is { n: string; i: string } =>
        typeof v.n === 'string' && typeof v.i === 'string',
    });
    const rows = await this.repo.listPickupPoints({
      ...(q.active !== undefined ? { active: q.active === 'true' } : {}),
      ...(page.after ? { after: { name: page.after.n, id: page.after.i } } : {}),
      limit: page.fetchLimit,
    });
    return buildPage(rows.map(toPointView), page.limit, (p) => ({ n: p.name, i: p.id }));
  }

  async createPickupPoint(actor: AuthUser, body: CreatePickupPointBody, m: AuditMeta) {
    const p = await this.repo.createPickupPoint(body, actor.id, (after) =>
      this.audit(m, 'samagri.pickup_point.create', 'pickup_point', after.id, null, {
        name: after.name,
        city: after.city,
        active: after.active,
      }),
    );
    return toPointView(p);
  }

  async updatePickupPoint(actor: AuthUser, id: string, body: UpdatePickupPointBody, m: AuditMeta) {
    const sum = (p: PickupPointRecord) => ({ name: p.name, city: p.city, active: p.active });
    const p = await this.repo.updatePickupPoint(id, body, actor.id, (b, a) =>
      this.audit(m, 'samagri.pickup_point.update', 'pickup_point', id, sum(b), sum(a)),
    );
    if (!p) throw pickupPointNotFound();
    return toPointView(p);
  }

  // ------------------------------------------------------------------------------------------------ stock
  private async requireKitAndPoint(kitId: string, pointId: string) {
    const [kit, point] = await Promise.all([
      this.repo.findKit(kitId),
      this.repo.findPickupPoint(pointId),
    ]);
    if (!kit) throw kitNotFound();
    if (!point) throw pickupPointNotFound();
    return { kit, point };
  }

  async listStock(q: StockQueryInput) {
    return { items: (await this.repo.listStock(q)).map(toStockView) };
  }

  async receiveStock(actor: AuthUser, body: ReceiveStockBody, m: AuditMeta) {
    await this.requireKitAndPoint(body.kitId, body.pickupPointId);
    return this.apply(
      actor,
      body.kitId,
      body.pickupPointId,
      body.quantity,
      'receive',
      body.note ?? null,
      m,
    );
  }

  async adjustStock(actor: AuthUser, body: AdjustStockBody, m: AuditMeta) {
    await this.requireKitAndPoint(body.kitId, body.pickupPointId);
    return this.apply(actor, body.kitId, body.pickupPointId, body.delta, 'adjust', body.note, m);
  }

  private async apply(
    actor: AuthUser,
    kitId: string,
    pointId: string,
    delta: number,
    reason: 'receive' | 'adjust',
    note: string | null,
    m: AuditMeta,
  ) {
    try {
      const onHand = await this.repo.applyStock({
        kitId,
        pickupPointId: pointId,
        delta,
        reason,
        note,
        actorId: actor.id,
        audit: this.audit(m, `samagri.stock.${reason}`, 'kit_stock', `${kitId}:${pointId}`, null, {
          delta,
          note,
        }),
      });
      return { kitId, pickupPointId: pointId, onHand };
    } catch (e) {
      if (e instanceof InsufficientStockError) throw insufficientStock(e.available);
      throw e;
    }
  }

  // ------------------------------------------------------------------------------------------------ units
  /** Issues `count` signed units, decrementing stock atomically. 503 without a private key, 409 INSUFFICIENT_STOCK. */
  async issueUnits(actor: AuthUser, body: IssueUnitsBody, m: AuditMeta) {
    if (!this.signer.canSign) throw kitSigningNotConfigured();
    const { kit, point } = await this.requireKitAndPoint(body.kitId, body.pickupPointId);
    if (kit.status !== 'active') throw kitNotActive();
    if (!point.active) throw pickupPointInactive();
    for (let attempt = 0; attempt < CODE_RETRIES; attempt++) {
      const units = Array.from({ length: body.count }, () => {
        const code = generateKitCode();
        return { code, signature: this.signer.sign(code, kit.id) };
      });
      try {
        const rows = await this.repo.issueUnits({
          kitId: kit.id,
          pickupPointId: point.id,
          units,
          actorId: actor.id,
          audit: this.audit(m, 'samagri.unit.issue', 'samagri_kit', kit.id, null, {
            count: body.count,
            pickupPointId: point.id,
          }),
        });
        return { items: rows.map(toUnitView) };
      } catch (e) {
        if (e instanceof InsufficientStockError) throw insufficientStock(e.available);
        if (e instanceof UnitCodeTakenError && attempt < CODE_RETRIES - 1) continue;
        throw e;
      }
    }
    throw new Error('unreachable');
  }

  async listUnits(q: UnitQueryInput) {
    const page = parsePageQuery<{ ts: string; id: string }>(q, {
      defaultLimit: SAMAGRI_DEFAULT_LIMIT,
      maxLimit: 50,
      validate: (v): v is { ts: string; id: string } =>
        typeof v.ts === 'string' && typeof v.id === 'string',
    });
    const rows = await this.repo.listUnits({
      ...(q.kitId ? { kitId: q.kitId } : {}),
      ...(q.pickupPointId ? { pickupPointId: q.pickupPointId } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(page.after ? { after: page.after } : {}),
      limit: page.fetchLimit,
    });
    const built = buildPage(rows, page.limit, (u: UnitRecord) => ({
      ts: u.createdAt.toISOString(),
      id: u.id,
    }));
    return { items: built.items.map(toUnitView), nextCursor: built.nextCursor };
  }

  async voidUnit(actor: AuthUser, id: string, body: VoidUnitBody, m: AuditMeta) {
    const r = await this.repo.voidUnit({
      id,
      reason: body.reason,
      actorId: actor.id,
      now: this.clock(),
      audit: (b, a) =>
        this.audit(
          m,
          'samagri.unit.void',
          'kit_unit',
          id,
          { status: b.status },
          { status: a.status, reason: body.reason },
        ),
    });
    if (r === null) throw unitNotFound();
    if (r === 'not_voidable') throw unitNotVoidable();
    return toUnitView(r);
  }

  /** What the frontend prints: the QR payload plus the human text. */
  async label(id: string) {
    const u = await this.repo.findUnit(id);
    if (!u) throw unitNotFound();
    const [kit, point] = await Promise.all([
      this.repo.findKit(u.kitId),
      this.repo.findPickupPoint(u.pickupPointId),
    ]);
    return {
      unitId: u.id,
      code: u.code,
      payload: buildKitPayload(u.code, u.signature),
      status: u.status,
      kit: kit ? { sku: kit.sku, nameEn: kit.nameEn, nameHi: kit.nameHi } : null,
      pickupPoint: point ? { name: point.name, city: point.city } : null,
      issuedAt: u.createdAt.toISOString(),
    };
  }

  // ------------------------------------------------------------------------------------------------ verification
  /** The unit's verdict. Callers never learn which part failed beyond VALID | INVALID | VOID | UNKNOWN. */
  async verifyUnit(
    code: string,
    presentedSignature?: string,
  ): Promise<{ verdict: KitVerdict; unit: UnitRecord | null }> {
    const unit = KIT_CODE_RE.test(code) ? await this.repo.findUnitByCode(code) : null;
    if (!this.signer.canVerify) return { verdict: 'UNKNOWN', unit: null };
    if (!unit) {
      // Same work as a hit, so timing does not tell "no such code" from "bad signature".
      this.signer.verify('AAAAAAAAAAAA', '00000000-0000-4000-8000-000000000000', 'A'.repeat(86));
      return { verdict: 'UNKNOWN', unit: null };
    }
    const sigOk =
      this.signer.verify(unit.code, unit.kitId, unit.signature) &&
      (presentedSignature === undefined || safeEqual(presentedSignature, unit.signature));
    if (!sigOk) return { verdict: 'INVALID', unit: null };
    if (unit.status === 'void') return { verdict: 'VOID', unit: null };
    return { verdict: 'VALID', unit };
  }

  /** `GET /verify/:code`: VALID returns the kit; everything else is the same 404-shaped answer. */
  async publicVerify(code: string) {
    const { verdict, unit } = await this.verifyUnit(code);
    if (verdict !== 'VALID' || !unit) throw kitInvalid404();
    const [kit, point] = await Promise.all([
      this.repo.findKit(unit.kitId),
      this.repo.findPickupPoint(unit.pickupPointId),
    ]);
    if (!kit || !point) throw kitInvalid404();
    return {
      status: 'VALID' as const,
      kit: { name: kit.nameEn, nameEn: kit.nameEn, nameHi: kit.nameHi, items: kit.items },
      pickupPoint: { city: point.city },
      issuedAt: unit.createdAt.toISOString(),
    };
  }

  // ------------------------------------------------------------------------------------------------ pandit scan
  async scan(user: AuthUser, body: ScanBody) {
    const panditId = await this.pandits.panditIdOf(user.id);
    if (!panditId) throw panditRequired();
    const booking = await this.bookings.findById(body.bookingId);
    // Someone else's booking is a 404, like everywhere (owner-only).
    if (booking?.panditId !== panditId) throw bookingNotFound();

    const parsed = parseKitPayload(body.payload);
    if (!parsed) throw kitInvalid();
    const { verdict, unit } = await this.verifyUnit(parsed.code, parsed.signature);
    if (verdict !== 'VALID' || !unit) throw kitInvalid();

    const kit = await this.repo.findKit(unit.kitId);
    if (!kit) throw kitInvalid();

    // Idempotent: the same pandit scanning the unit again for the same booking just sees it.
    if (unit.status !== 'issued') {
      if (unit.pickedUpByPanditId === panditId && unit.bookingId === booking.id) {
        return this.scanResult(unit, kit, true);
      }
      throw kitAlreadyTaken();
    }
    if (!SCANNABLE.includes(booking.status)) throw bookingNotScannable();
    const pujaKit = await this.repo.findKitForPuja(booking.pujaTypeId);
    if (pujaKit?.id !== kit.id) throw kitMismatch();

    let claim;
    try {
      claim = await this.repo.claimUnit({
        unitId: unit.id,
        panditId,
        bookingId: booking.id,
        now: this.clock(),
      });
    } catch (e) {
      if (e instanceof BookingHasKitError) throw bookingHasKit();
      throw e;
    }
    if (claim.outcome === 'already_mine') return this.scanResult(claim.unit, kit, true);
    if (claim.outcome !== 'claimed') {
      // Lost a race for the unit (taken) or it was voided meanwhile.
      throw claim.outcome === 'taken' ? kitAlreadyTaken() : kitInvalid();
    }
    await this.afterCollected(user, booking, claim.unit);
    return this.scanResult(claim.unit, kit, false);
  }

  private scanResult(unit: UnitRecord, kit: KitRecord, alreadyCollected: boolean) {
    return {
      alreadyCollected,
      unit: {
        id: unit.id,
        code: unit.code,
        status: unit.status,
        pickedUpAt: unit.pickedUpAt?.toISOString() ?? null,
      },
      kit: { name: kit.nameEn, nameEn: kit.nameEn, nameHi: kit.nameHi, items: kit.items },
    };
  }

  /** Booking event note + customer notification. Best effort: the unit is already claimed and the scan stays idempotent. */
  private async afterCollected(
    user: AuthUser,
    booking: BookingRecord,
    unit: UnitRecord,
  ): Promise<void> {
    try {
      await this.bookings.withBookingLock(booking.id, async (tx) => {
        const key = `kit-collected:${unit.id}`;
        if (await tx.findEventByKey(key)) return;
        await tx.insertEvent({
          fromStatus: tx.booking.status,
          toStatus: tx.booking.status,
          event: 'samagri_kit_collected',
          actorUserId: user.id,
          actorRole: 'pandit',
          reason: null,
          meta: { unitId: unit.id },
          idempotencyKey: key,
          requestId: null,
        });
      });
    } catch (err) {
      this.logger.warn(
        `booking event for kit ${unit.id} failed: ${err instanceof Error ? err.message : 'error'}`,
      );
    }
    try {
      await this.notifications?.notify(
        booking.customerId,
        'samagri_kit_collected',
        { bookingId: booking.id, code: booking.code },
        { dedupeKey: `kit-collected:${unit.id}` },
      );
    } catch (err) {
      this.logger.warn(`kit notification failed: ${err instanceof Error ? err.message : 'error'}`);
    }
  }

  // ------------------------------------------------------------------------------------------------ booking detail
  async kitFor(b: BookingRecord): Promise<BookingSamagriKitView | null> {
    const [kit, unit] = await Promise.all([
      this.repo.findKitForPuja(b.pujaTypeId),
      this.repo.findUnitForBooking(b.id),
    ]);
    if (!kit) return null;
    if (kit.status !== 'active' && !unit) return null;
    return {
      name: kit.nameEn,
      nameEn: kit.nameEn,
      nameHi: kit.nameHi,
      items: kit.items,
      status:
        unit && (unit.status === 'picked_up' || unit.status === 'used') ? 'collected' : 'pending',
    };
  }
}

/** 404 with the SAME body for every non-valid code (unknown, forged, void, malformed). */
const kitInvalid404 = () =>
  new HttpException(
    { code: 'KIT_INVALID', message: 'Invalid', details: { status: 'INVALID' } },
    HttpStatus.NOT_FOUND,
  );
