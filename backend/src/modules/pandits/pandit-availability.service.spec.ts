import { codeOf } from './testing/helpers.js';
import { createPanditsKit } from './testing/kit.js';

const future = (days: number): string => {
  const d = new Date(Date.now() + days * 86_400_000 + 5.5 * 3_600_000);
  return d.toISOString().slice(0, 10);
};

describe('PanditAvailabilityService', () => {
  it('needs an application', async () => {
    const kit = createPanditsKit();
    expect(await codeOf(kit.availability.get(kit.applicant().id))).toBe('APPLICATION_NOT_FOUND');
  });

  it('replaces the weekly schedule (sorted) and the blocked dates (sorted)', async () => {
    const kit = createPanditsKit();
    const u = kit.applicant();
    await kit.application.start(u.id);
    await kit.availability.putWeekly(u.id, {
      windows: [
        { weekday: 3, start: '14:00', end: '18:00' },
        { weekday: 1, start: '08:00', end: '12:00' },
        { weekday: 1, start: '05:00', end: '07:00' },
      ],
    });
    await kit.availability.putBlocked(u.id, {
      dates: [
        { date: future(10), reason: null },
        { date: future(2), reason: 'Wedding' },
      ],
    });
    const view = await kit.availability.get(u.id);
    expect(view.isOnline).toBe(false);
    expect(view.weekly.map((w) => `${w.weekday}@${w.start}`)).toEqual([
      '1@05:00',
      '1@08:00',
      '3@14:00',
    ]);
    expect(view.blockedDates.map((b) => b.date)).toEqual([future(2), future(10)]);

    // a second PUT replaces, it does not append
    await kit.availability.putWeekly(u.id, {
      windows: [{ weekday: 0, start: '06:00', end: '10:00' }],
    });
    expect((await kit.availability.get(u.id)).weekly).toHaveLength(1);
    await kit.availability.putBlocked(u.id, { dates: [] });
    expect((await kit.availability.get(u.id)).blockedDates).toEqual([]);
  });

  describe('online toggle', () => {
    it('409 NOT_APPROVED for anyone who is not approved', async () => {
      const kit = createPanditsKit();
      const u = kit.applicant();
      await kit.application.start(u.id);
      expect(await codeOf(kit.availability.setOnline(u.id, true))).toBe('NOT_APPROVED');
      // going offline is refused too: there is nothing to turn off
      expect(await codeOf(kit.availability.setOnline(u.id, false))).toBe('NOT_APPROVED');
    });

    it('409 NO_SCHEDULE until a weekly window exists, then works both ways', async () => {
      const kit = createPanditsKit();
      const u = kit.applicant();
      kit.mem.pandits.seed(u.id, { status: 'approved' });
      expect(await codeOf(kit.availability.setOnline(u.id, true))).toBe('NO_SCHEDULE');
      await kit.availability.putWeekly(u.id, {
        windows: [{ weekday: 2, start: '09:00', end: '13:00' }],
      });
      expect(await kit.availability.setOnline(u.id, true)).toEqual({ isOnline: true });
      expect((await kit.availability.get(u.id)).isOnline).toBe(true);
      expect(await kit.availability.setOnline(u.id, false)).toEqual({ isOnline: false });
    });

    it('a suspended pandit cannot go online', async () => {
      const kit = createPanditsKit();
      const u = kit.applicant();
      kit.mem.pandits.seed(u.id, { status: 'suspended' });
      expect(await codeOf(kit.availability.setOnline(u.id, true))).toBe('NOT_APPROVED');
    });
  });
});
