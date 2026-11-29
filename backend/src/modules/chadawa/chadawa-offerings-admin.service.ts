import { Inject, Injectable } from '@nestjs/common';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import {
  offeringInUse,
  offeringNotFound,
  offeringSlugTaken,
  templeNotFound,
  validationError,
} from '../temples/errors.js';
import {
  TEMPLES_REPOSITORY,
  type TemplesRepository,
} from '../temples/repositories/temples.repository.js';
import { toAdminOffering } from './chadawa-view.js';
import type { CreateOfferingBody, UpdateOfferingBody } from './dto/schemas.js';
import {
  CHADAWA_REPOSITORY,
  type AuditBuilder,
  type ChadawaRepository,
  type OfferingPatch,
  type OfferingRecord,
} from './repositories/chadawa.repository.js';

/** Audit summary (the redactor blanks `name*`: the label travels as `title`). */
const offeringAudit = (o: OfferingRecord | null) =>
  o && {
    slug: o.slug,
    title: o.name,
    templeId: o.templeId,
    amountPaise: o.amountPaise,
    minPaise: o.minPaise,
    maxPaise: o.maxPaise,
    isActive: o.isActive,
    sort: o.sort,
  };

/** Admin CRUD of a temple's chadawa offerings (`temples.manage`), each write audited in the same transaction. */
@Injectable()
export class ChadawaOfferingsAdminService {
  constructor(
    @Inject(CHADAWA_REPOSITORY) private readonly repo: ChadawaRepository,
    @Inject(TEMPLES_REPOSITORY) private readonly temples: TemplesRepository,
  ) {}

  private audit(m: AuditMeta, action: string): AuditBuilder<OfferingRecord> {
    return (before, after) => ({
      action,
      targetType: 'chadawa_offering',
      targetId: (after ?? before)?.id ?? '',
      requestId: m.requestId,
      ip: m.ip,
      before: offeringAudit(before),
      after: offeringAudit(after),
    });
  }

  private async requireTemple(templeId: string): Promise<void> {
    if (!(await this.temples.findTemple(templeId))) throw templeNotFound();
  }

  async list(templeId: string) {
    await this.requireTemple(templeId);
    return { items: (await this.repo.listOfferings(templeId)).map(toAdminOffering) };
  }

  async create(actor: AuthUser, templeId: string, body: CreateOfferingBody, m: AuditMeta) {
    await this.requireTemple(templeId);
    const fixed = body.amountPaise ?? null;
    const row = await this.repo.createOffering(
      {
        templeId,
        slug: body.slug,
        name: body.name,
        nameHi: body.nameHi ?? null,
        description: body.description ?? null,
        descriptionHi: body.descriptionHi ?? null,
        amountPaise: fixed,
        minPaise: fixed ?? body.minPaise!,
        maxPaise: fixed ?? body.maxPaise!,
        isActive: body.isActive ?? true,
        sort: body.sort ?? 0,
      },
      actor.id,
      this.audit(m, 'chadawa.offering.create'),
    );
    if (!row) throw offeringSlugTaken();
    return toAdminOffering(row);
  }

  async update(
    actor: AuthUser,
    templeId: string,
    offeringId: string,
    body: UpdateOfferingBody,
    m: AuditMeta,
  ) {
    const cur = await this.repo.findOffering(offeringId);
    if (!cur || cur.templeId !== templeId) throw offeringNotFound();
    const patch: OfferingPatch = {
      ...(body.slug !== undefined ? { slug: body.slug } : {}),
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.nameHi !== undefined ? { nameHi: body.nameHi } : {}),
      ...(body.description !== undefined ? { description: body.description } : {}),
      ...(body.descriptionHi !== undefined ? { descriptionHi: body.descriptionHi } : {}),
      ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
      ...(body.sort !== undefined ? { sort: body.sort } : {}),
    };
    // Amount model: a fixed amount pins min = max = amount; `amountPaise: null` turns it custom (min/max then required).
    if (
      body.amountPaise !== undefined ||
      body.minPaise !== undefined ||
      body.maxPaise !== undefined
    ) {
      const amount = body.amountPaise === undefined ? cur.amountPaise : body.amountPaise;
      if (amount !== null) {
        patch.amountPaise = amount;
        patch.minPaise = amount;
        patch.maxPaise = amount;
      } else {
        const min = body.minPaise ?? cur.minPaise;
        const max = body.maxPaise ?? cur.maxPaise;
        if (max < min) throw validationError('maxPaise must be at least minPaise');
        patch.amountPaise = null;
        patch.minPaise = min;
        patch.maxPaise = max;
      }
    }
    const row = await this.repo.updateOffering(
      offeringId,
      patch,
      actor.id,
      this.audit(m, 'chadawa.offering.update'),
    );
    if (row === 'slug_taken') throw offeringSlugTaken();
    if (!row) throw offeringNotFound();
    return toAdminOffering(row);
  }

  /** Deleting an offering that was ever quoted or paid is refused (409): deactivate it instead. */
  async remove(actor: AuthUser, templeId: string, offeringId: string, m: AuditMeta): Promise<void> {
    const cur = await this.repo.findOffering(offeringId);
    if (!cur || cur.templeId !== templeId) throw offeringNotFound();
    const result = await this.repo.deleteOffering(
      offeringId,
      actor.id,
      this.audit(m, 'chadawa.offering.delete'),
    );
    if (result === 'not_found') throw offeringNotFound();
    if (result === 'in_use')
      throw offeringInUse('this offering has been quoted or paid: deactivate it instead');
  }
}
