import { Inject, Injectable, Optional } from '@nestjs/common';
import { buildPage, parsePageQuery, type Page } from '../../common/pagination/cursor.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import type { AdminBookingsQuery } from './dto/schemas.js';
import { templeBookingNotFound } from './errors.js';
import {
  TEMPLE_PUJAS_REPOSITORY,
  type TemplePujasRepository,
} from './repositories/temple-pujas.repository.js';
import { toAdminBooking, type AdminBookingView } from './temple-puja-view.js';

const isCursor = (v: Record<string, unknown>): v is { at: string; id: string } =>
  typeof v['at'] === 'string' && typeof v['id'] === 'string';

/** Read side of the admin temple-booking list. No devotee contact details, and never the stream link. */
@Injectable()
export class TempleBookingsAdminService {
  private readonly clock: Clock;

  constructor(
    @Inject(TEMPLE_PUJAS_REPOSITORY) private readonly repo: TemplePujasRepository,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  async list(q: AdminBookingsQuery): Promise<Page<AdminBookingView>> {
    const page = parsePageQuery<{ at: string; id: string }>(q, {
      validate: isCursor,
      maxLimit: 50,
    });
    const rows = await this.repo.listForAdmin({
      ...(q.temple ? { templeId: q.temple } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(page.after ? { after: page.after } : {}),
      limit: page.fetchLimit,
    });
    const built = buildPage(rows, page.limit, (r) => ({ at: r.createdAt.toISOString(), id: r.id }));
    const now = this.clock();
    return { items: built.items.map((r) => toAdminBooking(r, now)), nextCursor: built.nextCursor };
  }

  async get(id: string): Promise<AdminBookingView> {
    const b = await this.repo.findBooking(id);
    if (!b) throw templeBookingNotFound();
    return toAdminBooking(b, this.clock());
  }
}
