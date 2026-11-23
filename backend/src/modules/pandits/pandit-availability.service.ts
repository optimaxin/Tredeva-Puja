import { Inject, Injectable } from '@nestjs/common';
import type { AvailabilityView, BlockedDatesInput, WeeklyInput } from './dto/schemas.js';
import { noSchedule, notApproved } from './errors.js';
import { PANDITS_REPOSITORY, type PanditsRepository } from './repositories/pandits.repository.js';
import { PanditApplicationService } from './pandit-application.service.js';

const byWindow = (
  a: { weekday: number; start: string },
  b: { weekday: number; start: string },
): number => a.weekday - b.weekday || a.start.localeCompare(b.start);

@Injectable()
export class PanditAvailabilityService {
  constructor(
    @Inject(PANDITS_REPOSITORY) private readonly pandits: PanditsRepository,
    private readonly application: PanditApplicationService,
  ) {}

  async get(userId: string): Promise<AvailabilityView> {
    const p = await this.application.requireOwn(userId);
    const { weekly, blocked } = await this.pandits.getAvailability(p.id);
    return { isOnline: p.isOnline, weekly, blockedDates: blocked };
  }

  async putWeekly(
    userId: string,
    input: WeeklyInput,
  ): Promise<{ weekly: AvailabilityView['weekly'] }> {
    const p = await this.application.requireOwn(userId);
    const windows = [...input.windows].sort(byWindow);
    await this.pandits.replaceWeekly(p.id, windows);
    return { weekly: windows };
  }

  async putBlocked(
    userId: string,
    input: BlockedDatesInput,
  ): Promise<{ blockedDates: AvailabilityView['blockedDates'] }> {
    const p = await this.application.requireOwn(userId);
    const dates = [...input.dates].sort((a, b) => a.date.localeCompare(b.date));
    await this.pandits.replaceBlocked(p.id, dates);
    return { blockedDates: dates };
  }

  async setOnline(userId: string, online: boolean): Promise<{ isOnline: boolean }> {
    const p = await this.application.requireOwn(userId);
    if (p.status !== 'approved') throw notApproved();
    if (online) {
      const { weekly } = await this.pandits.getAvailability(p.id);
      if (weekly.length === 0) throw noSchedule();
    }
    // The UPDATE re-checks status = approved, so a concurrent suspension still wins.
    const updated = await this.pandits.setOnline(p.id, online);
    if (!updated) throw notApproved();
    return { isOnline: updated.isOnline };
  }
}
