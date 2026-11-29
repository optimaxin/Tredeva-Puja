import { Inject, Injectable, Optional } from '@nestjs/common';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import {
  TEMPLES_REPOSITORY,
  type TemplesRepository,
} from '../temples/repositories/temples.repository.js';
import { templeNotFound } from '../temples/errors.js';
import { SLOTS_DEFAULT_DAYS, SLOTS_MAX_DAYS, SLOTS_MAX_ITEMS } from './constants.js';
import type { SlotsQuery } from './dto/schemas.js';
import { templePujaNotFound } from './errors.js';
import {
  TEMPLE_PUJAS_REPOSITORY,
  type TemplePujasRepository,
} from './repositories/temple-pujas.repository.js';
import { toPublicPuja, toPublicSlot } from './temple-puja-view.js';
import { validationError } from '../temples/errors.js';

const IST_OFFSET_MS = 5.5 * 3_600_000;
const DAY_MS = 86_400_000;

/** `YYYY-MM-DD` is an IST day (start of it for `from`, END of it for `to`); an ISO instant is taken as is. */
export function parseSlotBound(value: string, edge: 'from' | 'to'): Date {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const startOfDayIst = new Date(`${value}T00:00:00.000Z`).getTime() - IST_OFFSET_MS;
    return new Date(edge === 'from' ? startOfDayIst : startOfDayIst + DAY_MS);
  }
  return new Date(value);
}

/**
 * The public side: a temple's pujas and their slots. Only temples that pass the `bookable_temples` rule are visible, and no
 * response here ever carries a stream or recording link (decision 10) or the commission.
 */
@Injectable()
export class TemplePujasPublicService {
  private readonly clock: Clock;

  constructor(
    @Inject(TEMPLE_PUJAS_REPOSITORY) private readonly repo: TemplePujasRepository,
    @Inject(TEMPLES_REPOSITORY) private readonly temples: TemplesRepository,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  async pujas(slug: string) {
    const temple = await this.temples.findBookableBySlug(slug);
    if (!temple) throw templeNotFound();
    const items = await this.repo.listPujas(temple.id, { activeOnly: true });
    return { items: items.map(toPublicPuja) };
  }

  async slots(pujaId: string, q: SlotsQuery) {
    const puja = await this.repo.findPuja(pujaId);
    const temple = puja?.isActive ? await this.temples.findBookableById(puja.templeId) : null;
    if (!puja || !temple) throw templePujaNotFound();
    const now = this.clock();
    const from = q.from ? parseSlotBound(q.from, 'from') : now;
    const to = q.to
      ? parseSlotBound(q.to, 'to')
      : new Date(from.getTime() + SLOTS_DEFAULT_DAYS * DAY_MS);
    if (to <= from || to.getTime() - from.getTime() > SLOTS_MAX_DAYS * DAY_MS) {
      throw validationError(`The period must be positive and at most ${SLOTS_MAX_DAYS} days`);
    }
    const slots = await this.repo.listSlots({
      templePujaId: puja.id,
      from,
      to,
      hideCancelled: true,
      limit: SLOTS_MAX_ITEMS,
    });
    return { items: slots.map((s) => toPublicSlot(s, now)) };
  }
}
