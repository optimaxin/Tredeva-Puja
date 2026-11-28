import type { JobDetail, JobSummary, Offer } from "@/lib/api/pandit-jobs";

export const offer = (over: Partial<Offer> = {}): Offer => ({
  id: "o1",
  bookingId: "b1",
  status: "offered",
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
  puja: { slug: "ganesh-puja", nameEn: "Ganesh Puja", nameHi: "गणेश पूजा" },
  mode: "offline",
  scheduledFor: "2026-12-02T03:30:00.000Z",
  durationMinutes: 90,
  area: { city: "Varanasi", pincode: "221001" },
  distanceKm: 3.2,
  ...over,
});

export const summary = (over: Partial<JobSummary> = {}): JobSummary => ({
  bookingId: "b1",
  code: "TP-7K3Q9X",
  status: "pandit_assigned",
  puja: offer().puja,
  mode: "offline",
  scheduledFor: "2026-12-02T03:30:00.000Z",
  durationMinutes: 90,
  city: "Varanasi",
  customerFirstName: "Asha",
  ...over,
});

export const job = (over: Partial<JobDetail> = {}): JobDetail => ({
  ...summary(),
  address: {
    line1: "12 Temple Road",
    line2: null,
    landmark: "Near the ghat",
    city: "Varanasi",
    state: "Uttar Pradesh",
    pincode: "221001",
    latitude: 25.3176,
    longitude: 82.9739,
  },
  sankalpName: "Asha Rao",
  gotra: "Kashyap",
  language: "hi",
  notes: null,
  canDepart: true,
  canArrive: false,
  canStart: false,
  canComplete: false,
  chatOpen: true,
  callAvailable: false,
  otp: null,
  ...over,
});
