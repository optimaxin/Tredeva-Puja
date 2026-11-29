import { Inject, Injectable, Optional } from '@nestjs/common';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.schema.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import {
  CATALOG_REPOSITORY,
  type CatalogRepository,
} from '../catalog/repositories/catalog.repository.js';
import {
  TEMPLES_REPOSITORY,
  type TemplesRepository,
} from '../temples/repositories/temples.repository.js';
import {
  badReference,
  streamUrlRejected,
  templeNotFound,
  validationError,
} from '../temples/errors.js';
import type {
  CreatePujaBody,
  CreateSlotBody,
  UpdatePujaBody,
  UpdateSlotBody,
} from './dto/schemas.js';
import {
  slotCapacityBelowBooked,
  slotHasBookings,
  templePujaExists,
  templePujaInUse,
  templePujaNotFound,
  templeSlotNotFound,
} from './errors.js';
import {
  TEMPLE_PUJAS_REPOSITORY,
  type AuditBuilder,
  type SlotRecord,
  type TemplePujaPatch,
  type TemplePujaRecord,
  type TemplePujasRepository,
} from './repositories/temple-pujas.repository.js';
import { liveKitHostOf, normaliseStreamUrl } from './stream-url.js';
import { toAdminPuja, toAdminSlot } from './temple-puja-view.js';

const pujaAudit =
  (m: AuditMeta, action: string): AuditBuilder<TemplePujaRecord> =>
  (before, after) => ({
    action,
    targetType: 'temple_puja',
    targetId: (after ?? before)?.id ?? '',
    requestId: m.requestId,
    ip: m.ip,
    before: before && { ...before },
    after: after && { ...after },
  });

const slotAudit =
  (m: AuditMeta, action: string): AuditBuilder<SlotRecord> =>
  (before, after) => ({
    action,
    targetType: 'temple_puja_slot',
    targetId: (after ?? before)?.id ?? '',
    requestId: m.requestId,
    ip: m.ip,
    before: before && { ...before },
    after: after && { ...after },
  });

/**
 * Admin CRUD for a temple's pujas and their dated slots (`temples.manage`). Every write is audited in the same transaction.
 * The stream and recording links go through the strict normaliser (decision 10): what is stored is the rebuilt embed URL,
 * never the pasted text; anything not on the allowlist is 422 STREAM_URL_REJECTED.
 */
@Injectable()
export class TemplePujasAdminService {
  private readonly clock: Clock;
  private readonly liveKitHost: string | null;

  constructor(
    @Inject(TEMPLE_PUJAS_REPOSITORY) private readonly repo: TemplePujasRepository,
    @Inject(TEMPLES_REPOSITORY) private readonly temples: TemplesRepository,
    @Inject(CATALOG_REPOSITORY) private readonly catalog: CatalogRepository,
    @Inject(ENV) env: Pick<Env, 'LIVEKIT_URL'>,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
    this.liveKitHost = liveKitHostOf(env.LIVEKIT_URL);
  }

  // ------------------------------------------------------------------ pujas
  private async requireTemple(id: string) {
    const t = await this.temples.findTemple(id);
    if (!t) throw templeNotFound();
    return t;
  }

  /** Name and Hindi name come from the catalog puja type (copied, so a later rename never rewrites history). */
  private async pujaTypeNames(id: string) {
    const type = await this.catalog.findPujaById(id);
    if (!type || type.status === 'archived') throw badReference('puja type');
    return { name: type.nameEn, nameHi: type.nameHi };
  }

  async listPujas(templeId: string) {
    await this.requireTemple(templeId);
    return { items: (await this.repo.listPujas(templeId)).map(toAdminPuja) };
  }

  async createPuja(_actor: AuthUser, templeId: string, body: CreatePujaBody, m: AuditMeta) {
    await this.requireTemple(templeId);
    const names = await this.pujaTypeNames(body.pujaTypeId);
    const created = await this.repo.createPuja(
      {
        templeId,
        pujaTypeId: body.pujaTypeId,
        ...names,
        description: body.description ?? null,
        descriptionHi: body.descriptionHi ?? null,
        pricePaise: body.pricePaise,
        viewingModes: body.viewingModes,
        capacity: body.capacity,
        isActive: body.isActive,
      },
      _actor.id,
      pujaAudit(m, 'temple_puja.create'),
    );
    if (created === 'exists') throw templePujaExists();
    return toAdminPuja(created);
  }

  /** The puja must belong to the temple in the path (a mismatch is a 404, never another temple's data). */
  private async ownPuja(templeId: string, pujaId: string): Promise<TemplePujaRecord> {
    const p = await this.repo.findPuja(pujaId);
    if (!p || p.templeId !== templeId) throw templePujaNotFound();
    return p;
  }

  async updatePuja(
    actor: AuthUser,
    templeId: string,
    pujaId: string,
    body: UpdatePujaBody,
    m: AuditMeta,
  ) {
    const current = await this.ownPuja(templeId, pujaId);
    const patch: TemplePujaPatch = {};
    if (body.pujaTypeId !== undefined && body.pujaTypeId !== current.pujaTypeId) {
      patch.pujaTypeId = body.pujaTypeId;
      Object.assign(patch, await this.pujaTypeNames(body.pujaTypeId));
    }
    if (body.pricePaise !== undefined) patch.pricePaise = body.pricePaise;
    if (body.viewingModes !== undefined) patch.viewingModes = body.viewingModes;
    if (body.capacity !== undefined) patch.capacity = body.capacity;
    if (body.description !== undefined) patch.description = body.description;
    if (body.descriptionHi !== undefined) patch.descriptionHi = body.descriptionHi;
    if (body.isActive !== undefined) patch.isActive = body.isActive;
    const updated = await this.repo.updatePuja(
      pujaId,
      patch,
      actor.id,
      pujaAudit(m, 'temple_puja.update'),
    );
    if (updated === 'exists') throw templePujaExists();
    if (!updated) throw templePujaNotFound();
    return toAdminPuja(updated);
  }

  async deletePuja(actor: AuthUser, templeId: string, pujaId: string, m: AuditMeta) {
    await this.ownPuja(templeId, pujaId);
    const r = await this.repo.deletePuja(pujaId, actor.id, pujaAudit(m, 'temple_puja.delete'));
    if (r === 'in_use') throw templePujaInUse();
    if (r === 'not_found') throw templePujaNotFound();
  }

  // ------------------------------------------------------------------ slots
  /** null input = no link; a link that is not on the allowlist is refused. */
  private link(value: string | null | undefined, kind: 'stream' | 'recording'): string | null {
    if (value === null || value === undefined) return null;
    const normalised = normaliseStreamUrl(value, kind, { liveKitHost: this.liveKitHost });
    if (normalised === null) throw streamUrlRejected();
    return normalised;
  }

  async listSlots(pujaId: string) {
    if (!(await this.repo.findPuja(pujaId))) throw templePujaNotFound();
    const slots = await this.repo.listSlots({ templePujaId: pujaId, limit: 500 });
    return { items: slots.map(toAdminSlot) };
  }

  async createSlot(actor: AuthUser, pujaId: string, body: CreateSlotBody, m: AuditMeta) {
    if (!(await this.repo.findPuja(pujaId))) throw templePujaNotFound();
    const streamUrl = this.link(body.streamUrl, 'stream');
    const recordingUrl = this.link(body.recordingUrl, 'recording');
    if (body.startsAt <= this.clock()) {
      throw validationError('A new slot must start in the future');
    }
    const slot = await this.repo.createSlot(
      {
        templePujaId: pujaId,
        startsAt: body.startsAt,
        endsAt: body.endsAt,
        capacity: body.capacity,
        streamUrl,
        recordingUrl,
        status: body.status,
      },
      actor.id,
      slotAudit(m, 'temple_puja_slot.create'),
    );
    return toAdminSlot(slot);
  }

  private async ownSlot(pujaId: string, slotId: string): Promise<SlotRecord> {
    const s = await this.repo.findSlot(slotId);
    if (!s || s.templePujaId !== pujaId) throw templeSlotNotFound();
    return s;
  }

  async updateSlot(
    actor: AuthUser,
    pujaId: string,
    slotId: string,
    body: UpdateSlotBody,
    m: AuditMeta,
  ) {
    const current = await this.ownSlot(pujaId, slotId);
    const patch: Parameters<TemplePujasRepository['updateSlot']>[1] = {};
    if (body.startsAt !== undefined) patch.startsAt = body.startsAt;
    if (body.endsAt !== undefined) patch.endsAt = body.endsAt;
    if (body.capacity !== undefined) patch.capacity = body.capacity;
    if (body.streamUrl !== undefined) patch.streamUrl = this.link(body.streamUrl, 'stream');
    if (body.recordingUrl !== undefined) {
      patch.recordingUrl = this.link(body.recordingUrl, 'recording');
    }
    if (body.status !== undefined) {
      // A cancelled slot stays cancelled (its seats were dealt with); re-opening one is a new slot.
      if (current.status === 'cancelled') throw templeSlotNotFound();
      patch.status = body.status;
    }
    const startsAt = patch.startsAt ?? current.startsAt;
    const endsAt = patch.endsAt ?? current.endsAt;
    if (endsAt <= startsAt) {
      throw validationError('A slot must end after it starts');
    }
    const r = await this.repo.updateSlot(
      slotId,
      patch,
      actor.id,
      slotAudit(m, 'temple_puja_slot.update'),
    );
    if (r === 'capacity_below_booked') throw slotCapacityBelowBooked(current.booked);
    if (!r) throw templeSlotNotFound();
    return toAdminSlot(r);
  }

  async deleteSlot(actor: AuthUser, pujaId: string, slotId: string, m: AuditMeta) {
    await this.ownSlot(pujaId, slotId);
    const r = await this.repo.deleteSlot(slotId, actor.id, slotAudit(m, 'temple_puja_slot.delete'));
    if (r === 'has_bookings') throw slotHasBookings();
    if (r === 'not_found') throw templeSlotNotFound();
  }
}
