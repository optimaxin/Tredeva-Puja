import { enc, query, type Sender } from "@tredeva/shared";

/** Response shapes of the /pandit/* endpoints used by this app (mirrors backend dispatch/dto/schemas.ts and payouts). */
export interface PujaCard {
  slug: string;
  nameEn: string;
  nameHi: string;
}
export interface Offer {
  id: string;
  bookingId: string;
  status: "offered" | "accepted" | "rejected" | "expired" | "cancelled" | "failed";
  expiresAt: string;
  puja: PujaCard;
  mode: "offline" | "online";
  scheduledFor: string;
  durationMinutes: number;
  area: { city: string; pincode: string | null };
  distanceKm: number | null;
}
export interface JobSummary {
  bookingId: string;
  code: string;
  status: string;
  puja: PujaCard;
  mode: "offline" | "online";
  scheduledFor: string;
  durationMinutes: number;
  city: string;
  customerFirstName: string;
}
export interface JobDetail extends JobSummary {
  address: {
    line1: string;
    line2: string | null;
    landmark: string | null;
    city: string;
    state: string;
    pincode: string;
    latitude: number | null;
    longitude: number | null;
  } | null;
  sankalpName: string | null;
  gotra: string | null;
  language: string;
  notes: string | null;
  canDepart: boolean;
  canArrive: boolean;
  canStart: boolean;
  canComplete: boolean;
  chatOpen: boolean;
  callAvailable: boolean;
  otp: { locked: boolean; attemptsLeft: number } | null;
}
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}
export interface EarningItem {
  id: string;
  bookingCode: string | null;
  pujaName: string | null;
  kind: string;
  amountPaise: number;
  status: string;
  payableAt: string;
  createdAt: string;
}
export interface Earnings extends Page<EarningItem> {
  pendingPaise: number;
  paidPaise: number;
  deductionsOpenPaise: number;
  nextBatchAt: string;
}
export interface PayoutItem {
  id: string;
  grossPaise: number;
  deductedPaise: number;
  netPaise: number;
  status: string;
  utr: string | null;
  createdAt: string;
}
export interface WeeklyWindow {
  /** 0 = Sunday. */
  weekday: number;
  /** "HH:MM" */
  start: string;
  end: string;
}
export interface BlockedDate {
  /** YYYY-MM-DD */
  date: string;
  reason: string | null;
}
export interface Availability {
  isOnline: boolean;
  weekly: WeeklyWindow[];
  blockedDates: BlockedDate[];
}

export type DocumentKind = "photo" | "aadhaar" | "pan" | "education" | "experience" | "other";
export type PanditStatus =
  | "pending"
  | "documents_submitted"
  | "interview_scheduled"
  | "trial_puja"
  | "approved"
  | "rejected"
  | "suspended"
  | "deactivated";
export type Gender = "male" | "female" | "other";
export interface EducationEntry {
  degree: string;
  institution: string;
  year: number;
}
export interface DocumentSummary {
  id: string;
  kind: DocumentKind;
  mimeType: string;
  sizeBytes: number;
  review: "uploaded" | "accepted" | "rejected";
  reviewNote: string | null;
  uploadedAt: string;
}
export interface BankSummary {
  accountHolder: string;
  bankName: string | null;
  ifsc: string;
  last4: string;
  status: "unverified" | "verified" | "failed";
  statusNote: string | null;
  updatedAt: string;
}
export interface GeoPoint {
  latitude: number;
  longitude: number;
}
export interface PanditApplication {
  id: string;
  status: PanditStatus;
  fullName: string | null;
  dateOfBirth: string | null;
  gender: Gender | null;
  bio: string | null;
  education: EducationEntry[];
  experienceYears: number | null;
  specializations: string[];
  languages: string[];
  serviceLocation: GeoPoint | null;
  serviceRadiusKm: number | null;
  serviceAddressText: string | null;
  panLast4: string | null;
  aadhaarProvided: boolean;
  isOnline: boolean;
  reviewNote: string | null;
  interview: { scheduledAt: string; meetUrl: string } | null;
  documents: DocumentSummary[];
  bank: BankSummary | null;
  checklist: { complete: boolean; missing: string[] };
  submittedAt: string | null;
  approvedAt: string | null;
  createdAt: string;
}
export interface UpdateApplicationInput {
  fullName?: string;
  dateOfBirth?: string;
  gender?: Gender;
  bio?: string | null;
  education?: EducationEntry[];
  experienceYears?: number;
  specializations?: string[];
  languages?: string[];
  serviceLocation?: GeoPoint;
  serviceRadiusKm?: number;
  serviceAddressText?: string | null;
  panNumber?: string;
  aadhaarNumber?: string;
}
export interface BankInput {
  accountHolder: string;
  accountNumber: string;
  ifsc: string;
  bankName?: string;
}

export interface TrainingModuleView {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  videoUrl: string;
  required: boolean;
  position: number;
  videoCompleted: boolean;
  quiz: { questionCount: number; passPercent: number; attempts: number; passed: boolean; bestScorePercent: number | null } | null;
}
export interface PolicyView {
  id: string;
  kind: "pandit_agreement" | "code_of_conduct" | "privacy";
  version: number;
  title: string;
  bodyMarkdown: string;
  required: boolean;
  acknowledgedAt: string | null;
}
export interface TrainingOverview {
  modules: TrainingModuleView[];
  policies: PolicyView[];
  prerequisitesMet: boolean;
}
export interface QuizQuestion {
  id: string;
  text: string;
  options: string[];
}
export interface QuizAnswer {
  questionId: string;
  optionIndex: number;
}
export interface QuizResult {
  scorePercent: number;
  passed: boolean;
  attempts: number;
}

export interface PanditPenalty {
  id: string;
  kind: "warning" | "suspension" | "deactivation";
  step: number;
  reason: string;
  deductionPaise: number;
  decidedAt: string;
}

export interface TierView {
  id: string;
  threshold: number;
  nameEn: string;
  nameHi: string;
  bonusPaise: number;
  perksEn: string;
  perksHi: string;
}
export interface AchievedTier extends TierView {
  achievedAt: string;
  bonusStatus: string | null;
}
export interface PanditRewards {
  completedBookings: number;
  currentTier: TierView | null;
  nextTier: TierView | null;
  remainingToNext: number;
  progressPercent: number;
  achieved: AchievedTier[];
  tiers: TierView[];
}

export interface AppNotification {
  id: string;
  template: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  priority: "urgent" | "normal" | "low";
  readAt: string | null;
  createdAt: string;
}
export interface NotificationPage {
  items: AppNotification[];
  nextCursor: string | null;
  unread: number;
}

export interface ChatMessage {
  id: string;
  bookingId: string;
  senderRole: "customer" | "pandit";
  body: string | null;
  flagged: boolean;
  masked: boolean;
  createdAt: string;
  mine: boolean;
  purged: boolean;
  notice?: { code: "CONTACT_SHARING_NOT_ALLOWED"; message: string };
}
export interface ChatPage {
  items: ChatMessage[];
  nextCursor: string | null;
  open: boolean;
  closesAt: string | null;
}
export interface CallToken {
  url: string;
  token: string;
  room: string;
  expiresAt: string;
}

export type LiveState = "scheduled" | "open" | "live" | "ended" | "failed";
export interface LiveInfo {
  state: LiveState;
  opensAt: string | null;
  closesAt: string | null;
  canJoin: boolean;
  room: string;
  recording: { enabled: boolean; customerConsent: boolean; panditConsent: boolean; state: string };
}

export interface KitScanData {
  alreadyCollected: boolean;
  unit: { id: string; code: string; status: string; pickedUpAt: string | null };
  kit: { nameEn: string; nameHi: string; items: { nameEn: string; nameHi: string; qty: number; unit: string }[] };
}
export interface WhatsappConsent {
  available: boolean;
  hasVerifiedPhone: boolean;
  status: "opted_in" | "opted_out" | "none";
  changedAt: string | null;
}

export type KitScanResult = KitScanData;

export const REJECT_NOTE_MAX = 200;
export type RejectReason = "busy" | "too_far" | "personal" | "other";
export type JobScope = "today" | "upcoming" | "past";

export const panditApi = (send: Sender) => ({
  offers: () => send<{ items: Offer[] }>("GET", "/pandit/jobs/offers"),
  accept: (offerId: string) => send<JobDetail>("POST", `/pandit/jobs/offers/${enc(offerId)}/accept`, {}),
  reject: (offerId: string, reason: RejectReason, note?: string) =>
    send<void>("POST", `/pandit/jobs/offers/${enc(offerId)}/reject`, note?.trim() ? { reason, note: note.trim() } : { reason }),
  jobs: (scope: JobScope, cursor?: string | null) =>
    send<Page<JobSummary>>("GET", `/pandit/jobs${query({ scope, cursor, limit: 30 })}`),
  job: (bookingId: string) => send<JobDetail>("GET", `/pandit/jobs/${enc(bookingId)}`),
  act: (bookingId: string, action: "depart" | "arrive" | "complete") =>
    send<JobDetail>("POST", `/pandit/jobs/${enc(bookingId)}/${action}`, {}),
  start: (bookingId: string, otp: string) => send<JobDetail>("POST", `/pandit/jobs/${enc(bookingId)}/start`, { otp }),
  /** Contract shape for the batched upload (backend endpoint is a sibling slice): idempotent per `ts`. */
  uploadLocations: (bookingId: string, pings: { lat: number; lng: number; accuracy?: number; ts: number }[]) =>
    send<void>("POST", `/pandit/jobs/${enc(bookingId)}/locations`, {
      points: pings.map(({ ts, ...p }) => ({ ...p, recordedAt: new Date(ts).toISOString() })),
    }),
  scanKit: (bookingId: string, payload: string) =>
    send<KitScanResult>("POST", "/pandit/kits/scan", { bookingId, payload }),
  availability: () => send<Availability>("GET", "/pandit/availability"),
  setOnline: async (online: boolean) =>
    (await send<{ isOnline: boolean }>("PUT", "/pandit/availability/online", { online })).isOnline,
  saveWeekly: async (windows: WeeklyWindow[]) =>
    (await send<{ weekly: WeeklyWindow[] }>("PUT", "/pandit/availability/weekly", { windows })).weekly,
  saveBlockedDates: async (dates: BlockedDate[]) =>
    (await send<{ blockedDates: BlockedDate[] }>("PUT", "/pandit/availability/blocked-dates", { dates })).blockedDates,

  getApplication: () => send<PanditApplication>("GET", "/pandit/application"),
  startApplication: () => send<PanditApplication>("POST", "/pandit/application"),
  updateApplication: (input: UpdateApplicationInput) => send<PanditApplication>("PATCH", "/pandit/application", input),
  deleteDocument: (documentId: string) => send<void>("DELETE", `/pandit/application/documents/${enc(documentId)}`),
  saveBank: (input: BankInput) => send<BankSummary>("PUT", "/pandit/application/bank", input),
  submitApplication: () => send<PanditApplication>("POST", "/pandit/application/submit"),

  getTraining: () => send<TrainingOverview>("GET", "/pandit/training"),
  getQuiz: async (moduleId: string) =>
    (await send<{ questions: QuizQuestion[] }>("GET", `/pandit/training/modules/${enc(moduleId)}/quiz`)).questions,
  completeVideo: (moduleId: string) => send<TrainingModuleView>("POST", `/pandit/training/modules/${enc(moduleId)}/video-complete`),
  submitQuiz: (moduleId: string, answers: QuizAnswer[]) =>
    send<QuizResult>("POST", `/pandit/training/modules/${enc(moduleId)}/quiz`, { answers }),
  acknowledgePolicy: (policyId: string) => send<PolicyView>("POST", `/pandit/policies/${enc(policyId)}/acknowledge`),

  penalties: (cursor?: string | null) => send<Page<PanditPenalty>>("GET", `/pandit/penalties${query({ cursor })}`),
  rewards: () => send<PanditRewards>("GET", "/pandit/rewards"),

  notifications: (params: { cursor?: string | null; limit?: number } = {}) =>
    send<NotificationPage>("GET", `/me/notifications${query({ cursor: params.cursor, limit: params.limit })}`),
  markRead: (id: string) => send<void>("POST", `/me/notifications/${enc(id)}/read`, {}),
  whatsapp: () => send<WhatsappConsent>("GET", "/me/whatsapp"),
  setWhatsapp: (optIn: boolean) => send<WhatsappConsent>("PUT", "/me/whatsapp", { optIn }),
  markAllRead: () => send<void>("POST", "/me/notifications/read-all", {}),

  chatMessages: (bookingId: string, params: { cursor?: string | null; limit?: number } = {}) =>
    send<ChatPage>("GET", `/pandit/jobs/${enc(bookingId)}/chat/messages${query({ cursor: params.cursor, limit: params.limit })}`),
  chatSend: (bookingId: string, body: string, clientId?: string) =>
    send<ChatMessage>("POST", `/pandit/jobs/${enc(bookingId)}/chat/messages`, clientId ? { body, clientId } : { body }),
  callToken: (bookingId: string) => send<CallToken>("POST", `/pandit/jobs/${enc(bookingId)}/call/token`, {}),

  liveInfo: (bookingId: string) => send<LiveInfo>("GET", `/bookings/${enc(bookingId)}/live`),
  setRecordingConsent: (bookingId: string, consent: boolean) =>
    send<LiveInfo>("PUT", `/pandit/jobs/${enc(bookingId)}/live/recording-consent`, { consent }),
  earnings: (cursor?: string | null) => send<Earnings>("GET", `/pandit/earnings${query({ cursor, limit: 20 })}`),
  payouts: (cursor?: string | null) => send<Page<PayoutItem>>("GET", `/pandit/earnings/payouts${query({ cursor, limit: 20 })}`),
  registerPush: (token: string, platform: string) => send<void>("POST", "/me/push-tokens", { token, platform }),
  unregisterPush: (token: string) => send<void>("DELETE", "/me/push-tokens", { token }),
  deleteAccount: () => send<void>("DELETE", "/me", { confirm: "DELETE" }),
});

export type PanditApi = ReturnType<typeof panditApi>;
