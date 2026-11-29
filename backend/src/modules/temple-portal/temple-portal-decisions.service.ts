import { Inject, Injectable, Optional } from '@nestjs/common';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.schema.js';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import {
  CHADAWA_REPOSITORY,
  type AuditBuilder,
  type ChadawaRepository,
  type OfferingPatch,
  type OfferingRecord,
} from '../chadawa/repositories/chadawa.repository.js';
import { offeringNotFound, streamUrlRejected } from '../temples/errors.js';
import {
  slotCapacityBelowBooked,
  templePujaNotFound,
  templeSlotNotFound,
} from '../temple-pujas/errors.js';
import {
  TEMPLE_PUJAS_REPOSITORY,
  type SlotPatch,
  type SlotRecord,
  type TemplePujaRecord,
  type TemplePujasRepository,
} from '../temple-pujas/repositories/temple-pujas.repository.js';
import { liveKitHostOf, normaliseStreamUrl } from '../temple-pujas/stream-url.js';
import type {
  CreateSlotBody,
  PatchOfferingBody,
  PatchPujaBody,
  PatchSlotBody,
} from './dto/schemas.js';
import { slotNotEditable, slotOverlap, validationFailed } from './errors.js';
import {
  TEMPLE_PORTAL_REPOSITORY,
  type TemplePortalRepository,
} from './repositories/temple-portal.repository.js';
import type { TempleScope } from './temple-scope.guard.js';
import { toOfferingItem, toPujaItem, toSlotDetail } from './views.js';

/**
 * Audit summaries. The actor of every row is the TEMPLE USER (so admins can tell portal changes from admin changes) and the
 * action prefix is `temple_portal.`. Ids and states only; the PII redactor blanks keys that look like `name*`, so display
 * text travels as `title*`. Stream links are not logged (only whether one is set).
 */
const offeringAudit = (o: OfferingRecord | null) =>
  o && {
    templeId: o.templeId,
    title: o.name,
    titleHi: o.nameHi,
    description: o.description,
    descriptionHi: o.descriptionHi,
    isActive: o.isActive,
  };
const pujaAudit = (p: TemplePujaRecord | null) =>
  p && { templeId: p.templeId, title: p.name, isActive: p.isActive, pricePaise: p.pricePaise };
const slotAudit = (templeId: string) => (s: SlotRecord | null) =>
  s && {
    templeId,
    templePujaId: s.templePujaId,
    startsAt: s.startsAt.toISOString(),
    endsAt: s.endsAt.toISOString(),
    capacity: s.capacity,
    booked: s.booked,
    status: s.status,
    hasStream: s.streamUrl !== null,
    hasRecording: s.recordingUrl !== null,
  };

/**
 * The decisions a temple takes DIRECTLY (manager / owner; the guard already refused a suspended temple): pause or resume an
 * offering or a puja, edit an offering's display text, create future slots, change a slot's capacity, close and reopen it and
 * set its stream and recording links. Everything goes through the existing repositories (guarded updates, same-transaction
 * audit); every id is checked against the caller's own temple. Money and the catalogue (price, new offering / puja,
 * cancelling a slot with bookings, the profile) are REQUESTS (see `TemplePortalRequestsService`).
 */
@Injectable()
export class TemplePortalDecisionsService {
  private readonly clock: Clock;
  private readonly liveKitHost: string | null;

  constructor(
    @Inject(TEMPLE_PORTAL_REPOSITORY) private readonly repo: TemplePortalRepository,
    @Inject(CHADAWA_REPOSITORY) private readonly offerings: ChadawaRepository,
    @Inject(TEMPLE_PUJAS_REPOSITORY) private readonly pujas: TemplePujasRepository,
    @Inject(ENV) env: Pick<Env, 'LIVEKIT_URL'>,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
    this.liveKitHost = liveKitHostOf(env.LIVEKIT_URL);
  }

  // ------------------------------------------------------------------------------------------ offerings
  async patchOffering(scope: TempleScope, id: string, body: PatchOfferingBody, m: AuditMeta) {
    const cur = await this.offerings.findOffering(id);
    if (!cur || cur.templeId !== scope.templeId) throw offeringNotFound();
    const patch: OfferingPatch = {
      ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.nameHi !== undefined ? { nameHi: body.nameHi } : {}),
      ...(body.description !== undefined ? { description: body.description } : {}),
      ...(body.descriptionHi !== undefined ? { descriptionHi: body.descriptionHi } : {}),
    };
    const audit: AuditBuilder<OfferingRecord> = (before, after) => ({
      action: 'temple_portal.offering.update',
      targetType: 'chadawa_offering',
      targetId: (after ?? before)?.id ?? id,
      requestId: m.requestId,
      ip: m.ip,
      before: offeringAudit(before),
      after: offeringAudit(after),
    });
    const row = await this.offerings.updateOffering(id, patch, scope.userId, audit);
    if (!row || row === 'slug_taken') throw offeringNotFound();
    return toOfferingItem(row);
  }

  // ------------------------------------------------------------------------------------------ pujas
  private async ownPuja(scope: TempleScope, id: string): Promise<TemplePujaRecord> {
    const p = await this.pujas.findPuja(id);
    if (!p || p.templeId !== scope.templeId) throw templePujaNotFound();
    return p;
  }

  async patchPuja(scope: TempleScope, id: string, body: PatchPujaBody, m: AuditMeta) {
    await this.ownPuja(scope, id);
    const row = await this.pujas.updatePuja(
      id,
      { isActive: body.isActive },
      scope.userId,
      (before, after) => ({
        action: 'temple_portal.puja.update',
        targetType: 'temple_puja',
        targetId: (after ?? before)?.id ?? id,
        requestId: m.requestId,
        ip: m.ip,
        before: pujaAudit(before),
        after: pujaAudit(after),
      }),
    );
    if (!row || row === 'exists') throw templePujaNotFound();
    const withCounts = (await this.repo.listPujasWithCounts(scope.templeId, this.clock())).find(
      (p) => p.id === id,
    );
    return toPujaItem(withCounts ?? { ...row, upcomingSlots: 0 });
  }

  // ------------------------------------------------------------------------------------------ slots
  /** null input = no link; a link that is not on the allowlist is refused (422 STREAM_URL_REJECTED). */
  private link(value: string | null, kind: 'stream' | 'recording'): string | null {
    if (value === null) return null;
    const normalised = normaliseStreamUrl(value, kind, { liveKitHost: this.liveKitHost });
    if (normalised === null) throw streamUrlRejected();
    return normalised;
  }

  async createSlot(scope: TempleScope, pujaId: string, body: CreateSlotBody, m: AuditMeta) {
    const puja = await this.ownPuja(scope, pujaId);
    const now = this.clock();
    if (body.startsAt <= now) throw validationFailed('A new slot must start in the future');
    if (body.capacity > puja.capacity) {
      throw validationFailed(`A slot cannot hold more than the puja capacity (${puja.capacity})`, {
        maxCapacity: puja.capacity,
      });
    }
    // No overlap with another OPEN slot of the same puja (a closed or cancelled slot does not block).
    const around = await this.pujas.listSlots({
      templePujaId: pujaId,
      from: body.startsAt,
      to: body.endsAt,
      hideCancelled: true,
      limit: 50,
    });
    if (around.some((s) => s.status === 'open')) throw slotOverlap();
    const slot = await this.pujas.createSlot(
      {
        templePujaId: pujaId,
        startsAt: body.startsAt,
        endsAt: body.endsAt,
        capacity: body.capacity,
        streamUrl: null,
        recordingUrl: null,
        status: 'open',
      },
      scope.userId,
      (before, after) => ({
        action: 'temple_portal.slot.create',
        targetType: 'temple_puja_slot',
        targetId: (after ?? before)?.id ?? '',
        requestId: m.requestId,
        ip: m.ip,
        before: slotAudit(scope.templeId)(before),
        after: slotAudit(scope.templeId)(after),
      }),
    );
    const view = await this.repo.findSlot(scope.templeId, slot.id);
    if (!view) throw templeSlotNotFound();
    return toSlotDetail(view);
  }

  async patchSlot(scope: TempleScope, slotId: string, body: PatchSlotBody, m: AuditMeta) {
    const cur = await this.repo.findSlot(scope.templeId, slotId);
    if (!cur) throw templeSlotNotFound();
    if (cur.status === 'cancelled') throw slotNotEditable('cancelled');
    const started = cur.startsAt <= this.clock();
    // After the slot has started only its links can change (a recording link is normally added AFTER the puja).
    if ((body.capacity !== undefined || body.status !== undefined) && started) {
      throw slotNotEditable('past');
    }
    if (body.capacity !== undefined && body.capacity > cur.pujaCapacity) {
      throw validationFailed(
        `A slot cannot hold more than the puja capacity (${cur.pujaCapacity})`,
        {
          maxCapacity: cur.pujaCapacity,
        },
      );
    }
    const patch: SlotPatch = {
      ...(body.capacity !== undefined ? { capacity: body.capacity } : {}),
      ...(body.status !== undefined ? { status: body.status } : {}),
      ...(body.streamUrl !== undefined ? { streamUrl: this.link(body.streamUrl, 'stream') } : {}),
      ...(body.recordingUrl !== undefined
        ? { recordingUrl: this.link(body.recordingUrl, 'recording') }
        : {}),
    };
    const r = await this.pujas.updateSlot(slotId, patch, scope.userId, (before, after) => ({
      action: 'temple_portal.slot.update',
      targetType: 'temple_puja_slot',
      targetId: (after ?? before)?.id ?? slotId,
      requestId: m.requestId,
      ip: m.ip,
      before: slotAudit(scope.templeId)(before),
      after: slotAudit(scope.templeId)(after),
    }));
    if (r === 'capacity_below_booked') throw slotCapacityBelowBooked(cur.booked);
    if (!r) throw templeSlotNotFound();
    const view = await this.repo.findSlot(scope.templeId, slotId);
    if (!view) throw templeSlotNotFound();
    return toSlotDetail(view);
  }
}
