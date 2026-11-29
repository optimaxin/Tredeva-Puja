import type { ChadawaStatus } from '../../../db/schema/temples.js';
import type { AuthUser } from '../../auth/auth.types.js';
import type {
  OfferingRecord,
  TransactionRecord,
} from '../../chadawa/repositories/chadawa.repository.js';
import type { TempleRecord } from '../../temples/repositories/temples.repository.js';
import type { BookingRecord } from '../../temple-pujas/repositories/temple-pujas.repository.js';
import type { TemplePortalKit } from './kit.js';
import { ADMIN_USER, META } from './kit.js';

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

/** The error code of a rejected promise (or undefined when it resolved). */
export const codeOf = async (p: Promise<unknown>): Promise<string | undefined> => {
  try {
    await p;
    return undefined;
  } catch (err) {
    return (err as { getResponse(): { code?: string } }).getResponse().code;
  }
};

/** A bookable temple with a fixed (INR 501) and a custom offering, and one puja (INR 1,100, capacity 50, all modes). */
export async function seedTemple(k: TemplePortalKit, over: Partial<TempleRecord> = {}) {
  const { temple, fixed, custom } = await k.bookableTemple(over);
  const puja = await k.admin.createPuja(
    ADMIN_USER,
    temple.id,
    {
      pujaTypeId: k.puja.id,
      pricePaise: 110_000,
      viewingModes: ['live', 'in_person', 'recording'],
      capacity: 50,
      description: null,
      isActive: true,
    },
    META,
  );
  return { temple, fixed, custom, puja };
}

/** An open slot of `pujaId` starting `startsInMs` after the kit clock. */
export async function addSlot(
  k: TemplePortalKit,
  pujaId: string,
  startsInMs = 2 * DAY,
  capacity = 50,
  lengthMs = 2 * HOUR,
) {
  const startsAt = new Date(k.time.now.getTime() + startsInMs);
  return k.admin.createSlot(
    ADMIN_USER,
    pujaId,
    {
      startsAt,
      endsAt: new Date(startsAt.getTime() + lengthMs),
      capacity,
      streamUrl: null,
      recordingUrl: null,
      status: 'open',
    },
    META,
  );
}

/** A paid offering made through the real services, then moved to the state and instant a scenario needs. */
export async function paidOffering(
  k: TemplePortalKit,
  u: AuthUser,
  offering: OfferingRecord,
  patch: Partial<TransactionRecord> & { amountPaise?: number } = {},
): Promise<TransactionRecord> {
  const { amountPaise, ...rest } = patch;
  const done = await k.paidAndVerified(u, offering, amountPaise ? { amountPaise } : {});
  const tx = k.chadawaRepo.transactions.get(done.view.id)!;
  Object.assign(tx, { devoteeName: 'Asha Verma', ...rest });
  return tx;
}

export const asStatus = (s: ChadawaStatus) => s;

/** A confirmed temple puja booking through the real services, then moved to the instant a scenario needs. */
export async function confirmedBooking(
  k: TemplePortalKit,
  u: AuthUser,
  slotId: string,
  patch: Partial<
    Omit<BookingRecord, 'slotStartsAt' | 'slotEndsAt' | 'slotStreamUrl' | 'slotRecordingUrl'>
  > = {},
  names: string[] = ['Asha Verma'],
) {
  const done = await k.confirmedBooking(u, slotId, 'live', names);
  const row = k.pujasRepo.bookings.get(done.held.id)!;
  Object.assign(row, { devoteeName: 'Asha Verma', ...patch });
  return row;
}
