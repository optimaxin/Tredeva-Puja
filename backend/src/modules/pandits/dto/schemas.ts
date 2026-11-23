import { z } from 'zod';
import {
  BANK_STATUSES,
  DOCUMENT_KINDS,
  DOCUMENT_REVIEWS,
  GENDERS,
  INTERVIEW_OUTCOMES,
  PANDIT_STATUSES,
  POLICY_KINDS,
} from '../../../db/schema/pandit-enums.js';
import {
  LANGUAGES,
  MAX_BLOCKED_DATES,
  MAX_EDUCATION_ENTRIES,
  MAX_LANGUAGES,
  MAX_PANDIT_AGE,
  MAX_SPECIALIZATIONS,
  MAX_WEEKLY_WINDOWS_PER_DAY,
  MIN_PANDIT_AGE,
  SPECIALIZATIONS,
} from '../constants.js';
import { PANDIT_ACTIONS } from '../verification-state-machine.js';

/** Actions an admin can request. `submit` belongs to the pandit alone. */
export const ADMIN_ACTIONS = PANDIT_ACTIONS.filter((a) => a !== 'submit') as [
  Exclude<(typeof PANDIT_ACTIONS)[number], 'submit'>,
  ...Exclude<(typeof PANDIT_ACTIONS)[number], 'submit'>[],
];

const atLeastOneField = (value: object) => Object.keys(value).length > 0;
const AT_LEAST_ONE = { message: 'At least one field is required' };

export const nonEmpty = (max: number) => z.string().trim().min(1).max(max);
export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v) => (v === '' ? null : v));

export const idParamSchema = z.uuid();
export const documentKindParamSchema = z.enum(DOCUMENT_KINDS);

// ----------------------------------------------------------------- dates

const pad = (n: number) => String(n).padStart(2, '0');

/** Today's date in India (the only timezone pandit schedules use). */
export function todayIst(now = new Date()): string {
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  return `${ist.getUTCFullYear()}-${pad(ist.getUTCMonth() + 1)}-${pad(ist.getUTCDate())}`;
}

const isRealDate = (value: string): boolean => {
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
};

export const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD')
  .refine(isRealDate, 'must be a real date');

/** Whole years between `dob` (YYYY-MM-DD) and `today` (YYYY-MM-DD). */
export function ageOn(dob: string, today: string): number {
  const [by, bm, bd] = dob.split('-').map(Number) as [number, number, number];
  const [ty, tm, td] = today.split('-').map(Number) as [number, number, number];
  let age = ty - by;
  if (tm < bm || (tm === bm && td < bd)) age -= 1;
  return age;
}

export const dateOfBirth = isoDay.refine((v) => {
  const age = ageOn(v, todayIst());
  return age >= MIN_PANDIT_AGE && age <= MAX_PANDIT_AGE;
}, `age must be between ${MIN_PANDIT_AGE} and ${MAX_PANDIT_AGE}`);

// ------------------------------------------------------------ application

export const educationEntry = z.strictObject({
  degree: nonEmpty(120),
  institution: nonEmpty(160),
  year: z
    .number()
    .int()
    .min(1950)
    .refine((y) => y <= new Date().getUTCFullYear(), 'cannot be in the future'),
});

export const uniqueStrings = <T extends string>(schema: z.ZodType<T>, max: number) =>
  z
    .array(schema)
    .max(max)
    .refine((a) => new Set(a).size === a.length, 'must not contain duplicates');

export const applicationFields = {
  fullName: nonEmpty(100),
  dateOfBirth,
  gender: z.enum(GENDERS),
  bio: optionalText(1000),
  education: z.array(educationEntry).max(MAX_EDUCATION_ENTRIES),
  experienceYears: z.number().int().min(0).max(80),
  specializations: uniqueStrings(z.enum(SPECIALIZATIONS), MAX_SPECIALIZATIONS),
  languages: uniqueStrings(z.enum(LANGUAGES), MAX_LANGUAGES),
  serviceLocation: z
    .strictObject({
      latitude: z.number().min(-90).max(90),
      longitude: z.number().min(-180).max(180),
    })
    .nullable(),
  serviceRadiusKm: z.number().int().min(1).max(100).nullable(),
  serviceAddressText: optionalText(300),
  panNumber: z
    .string()
    .trim()
    .transform((s) => s.toUpperCase())
    .pipe(z.string().regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, 'must be a valid PAN, e.g. ABCDE1234F')),
  aadhaarNumber: z
    .string()
    .trim()
    .regex(/^[0-9]{4}[\s-]?[0-9]{4}[\s-]?[0-9]{4}$/, 'must be a 12 digit Aadhaar number'),
};

/** Fields still editable after approval (everything else is locked). */
export const POST_APPROVAL_FIELDS = [
  'bio',
  'languages',
  'serviceLocation',
  'serviceRadiusKm',
  'serviceAddressText',
] as const;

export const patchApplicationSchema = z
  .strictObject(applicationFields)
  .partial()
  .refine(atLeastOneField, AT_LEAST_ONE)
  // The database requires the centre and the radius to be both set or both null.
  .refine(
    (v) =>
      (v.serviceLocation === undefined) === (v.serviceRadiusKm === undefined) &&
      (v.serviceLocation === null) === (v.serviceRadiusKm === null),
    {
      message: 'serviceLocation and serviceRadiusKm must be provided together',
      path: ['serviceLocation'],
    },
  );
export type PatchApplicationInput = z.output<typeof patchApplicationSchema>;

export const replaceDocumentQuerySchema = z.object({ replace: z.uuid().optional() });

export const saveBankSchema = z.strictObject({
  accountHolder: nonEmpty(100),
  accountNumber: z
    .string()
    .trim()
    .regex(/^[0-9]{9,18}$/, 'must be 9 to 18 digits'),
  ifsc: z
    .string()
    .trim()
    .transform((s) => s.toUpperCase())
    .pipe(z.string().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'must be a valid IFSC code')),
  bankName: optionalText(80).optional().default(null),
});
export type SaveBankInput = z.output<typeof saveBankSchema>;

// ------------------------------------------------------------ availability

export const timeOfDay = z
  .string()
  .regex(/^(?:[01]\d|2[0-3]):[03]0$|^24:00$/, 'must be HH:MM in 30 minute steps');
const toMinutes = (t: string): number => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** The weekly windows array on its own (also used by the public hiring form). */
export const weeklyWindowsSchema = z
  .array(
    z.strictObject({
      weekday: z.number().int().min(0).max(6),
      start: timeOfDay,
      end: timeOfDay,
    }),
  )
  .max(7 * MAX_WEEKLY_WINDOWS_PER_DAY)
  .superRefine((windows, ctx) => {
    const byDay = new Map<number, Array<{ s: number; e: number }>>();
    windows.forEach((w, i) => {
      const s = toMinutes(w.start);
      const e = toMinutes(w.end);
      if (e <= s) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'end'],
          message: 'end must be after start',
        });
        return;
      }
      const list = byDay.get(w.weekday) ?? [];
      list.push({ s, e });
      byDay.set(w.weekday, list);
    });
    for (const [day, list] of byDay) {
      if (list.length > MAX_WEEKLY_WINDOWS_PER_DAY) {
        ctx.addIssue({
          code: 'custom',
          path: [],
          message: `at most ${MAX_WEEKLY_WINDOWS_PER_DAY} windows per day (weekday ${day})`,
        });
      }
      const sorted = [...list].sort((a, b) => a.s - b.s);
      for (let i = 1; i < sorted.length; i++) {
        if (sorted[i]!.s < sorted[i - 1]!.e) {
          ctx.addIssue({
            code: 'custom',
            path: [],
            message: `windows overlap on weekday ${day}`,
          });
        }
      }
    }
  });

export const weeklySchema = z.strictObject({ windows: weeklyWindowsSchema });
export type WeeklyInput = z.output<typeof weeklySchema>;

export const blockedDatesSchema = z
  .strictObject({
    dates: z
      .array(
        z.strictObject({
          date: isoDay.refine((d) => d >= todayIst(), 'must be today or later'),
          reason: optionalText(120).optional().default(null),
        }),
      )
      .max(MAX_BLOCKED_DATES),
  })
  .refine((v) => new Set(v.dates.map((d) => d.date)).size === v.dates.length, {
    message: 'dates must be unique',
    path: ['dates'],
  });
export type BlockedDatesInput = z.output<typeof blockedDatesSchema>;

export const onlineSchema = z.strictObject({ online: z.boolean() });

// ---------------------------------------------------------------- training

export const quizSubmissionSchema = z.strictObject({
  answers: z
    .array(
      z.strictObject({
        questionId: z.string().min(1).max(40),
        optionIndex: z.number().int().min(0).max(20),
      }),
    )
    .max(100),
});
export type QuizSubmissionInput = z.output<typeof quizSubmissionSchema>;

// ------------------------------------------------------------------- admin

export const listPanditsQuerySchema = z.object({
  status: z.enum(PANDIT_STATUSES).optional(),
  q: z.string().trim().min(1).max(100).optional(),
  cursor: z.string().max(1024).optional(),
  limit: z.string().max(10).optional(),
});
export type ListPanditsQuery = z.output<typeof listPanditsQuerySchema>;

export const transitionSchema = z
  .strictObject({
    action: z.enum(ADMIN_ACTIONS),
    note: z.string().trim().min(1).max(1000).optional(),
    scheduledAt: z.iso.datetime().optional(),
    meetUrl: z
      .url()
      .max(500)
      .refine((u) => u.startsWith('https://'), 'must be an https URL')
      .optional(),
  })
  .refine((v) => v.action !== 'schedule_interview' || (v.scheduledAt && v.meetUrl), {
    message: 'scheduledAt and meetUrl are required to schedule an interview',
    path: ['scheduledAt'],
  });
export type TransitionInput = z.output<typeof transitionSchema>;

export const reviewDocumentSchema = z.strictObject({
  review: z.enum(['accepted', 'rejected']),
  note: z.string().trim().min(1).max(300).optional(),
});
export type ReviewDocumentInput = z.output<typeof reviewDocumentSchema>;

export const bankStatusSchema = z.strictObject({
  status: z.enum(['verified', 'failed']),
  note: z.string().trim().min(1).max(300).optional(),
});
export type BankStatusBody = z.output<typeof bankStatusSchema>;

export const adminDocParamsSchema = z.object({ id: z.uuid(), docId: z.uuid() });

// --------------------------------------------------------------- responses
// Documentation of the response shapes (the frontend generates its client from the OpenAPI spec).

export const iso = z.iso.datetime();

export const documentSummarySchema = z.object({
  id: z.uuid(),
  kind: z.enum(DOCUMENT_KINDS),
  mimeType: z.string(),
  sizeBytes: z.number().int(),
  review: z.enum(DOCUMENT_REVIEWS),
  reviewNote: z.string().nullable(),
  uploadedAt: iso,
});
export type DocumentSummary = z.infer<typeof documentSummarySchema>;

export const bankSummarySchema = z.object({
  accountHolder: z.string(),
  bankName: z.string().nullable(),
  ifsc: z.string(),
  last4: z.string(),
  status: z.enum(BANK_STATUSES),
  statusNote: z.string().nullable(),
  updatedAt: iso,
});
export type BankSummary = z.infer<typeof bankSummarySchema>;

export const panditApplicationSchema = z.object({
  id: z.uuid(),
  status: z.enum(PANDIT_STATUSES),
  fullName: z.string().nullable(),
  dateOfBirth: z.string().nullable(),
  gender: z.enum(GENDERS).nullable(),
  bio: z.string().nullable(),
  education: z.array(z.object({ degree: z.string(), institution: z.string(), year: z.number() })),
  experienceYears: z.number().int().nullable(),
  specializations: z.array(z.string()),
  languages: z.array(z.string()),
  serviceLocation: z.object({ latitude: z.number(), longitude: z.number() }).nullable(),
  serviceRadiusKm: z.number().int().nullable(),
  serviceAddressText: z.string().nullable(),
  panLast4: z.string().nullable(),
  aadhaarProvided: z.boolean(),
  isOnline: z.boolean(),
  reviewNote: z.string().nullable(),
  interview: z.object({ scheduledAt: iso, meetUrl: z.string() }).nullable(),
  documents: z.array(documentSummarySchema),
  bank: bankSummarySchema.nullable(),
  checklist: z.object({ complete: z.boolean(), missing: z.array(z.string()) }),
  submittedAt: iso.nullable(),
  approvedAt: iso.nullable(),
  createdAt: iso,
});
export type PanditApplication = z.infer<typeof panditApplicationSchema>;

export const weeklyWindowSchema = z.object({
  weekday: z.number().int(),
  start: z.string(),
  end: z.string(),
});
export const blockedDateSchema = z.object({ date: z.string(), reason: z.string().nullable() });
export const availabilitySchema = z.object({
  isOnline: z.boolean(),
  weekly: z.array(weeklyWindowSchema),
  blockedDates: z.array(blockedDateSchema),
});
export type AvailabilityView = z.infer<typeof availabilitySchema>;

export const trainingModuleViewSchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  videoUrl: z.string(),
  required: z.boolean(),
  position: z.number().int(),
  videoCompleted: z.boolean(),
  quiz: z
    .object({
      questionCount: z.number().int(),
      passPercent: z.number().int(),
      attempts: z.number().int(),
      passed: z.boolean(),
      bestScorePercent: z.number().int().nullable(),
    })
    .nullable(),
});
export type TrainingModuleView = z.infer<typeof trainingModuleViewSchema>;

export const policyViewSchema = z.object({
  id: z.uuid(),
  kind: z.enum(POLICY_KINDS),
  version: z.number().int(),
  title: z.string(),
  bodyMarkdown: z.string(),
  required: z.boolean(),
  acknowledgedAt: iso.nullable(),
});
export type PolicyView = z.infer<typeof policyViewSchema>;

export const trainingOverviewSchema = z.object({
  modules: z.array(trainingModuleViewSchema),
  policies: z.array(policyViewSchema),
  prerequisitesMet: z.boolean(),
});

export const quizQuestionsSchema = z.object({
  questions: z.array(z.object({ id: z.string(), text: z.string(), options: z.array(z.string()) })),
});
export const quizResultSchema = z.object({
  scorePercent: z.number().int(),
  passed: z.boolean(),
  attempts: z.number().int(),
});

export const adminPanditRowSchema = z.object({
  id: z.uuid(),
  userId: z.uuid(),
  fullName: z.string().nullable(),
  status: z.enum(PANDIT_STATUSES),
  serviceAddressText: z.string().nullable(),
  specializations: z.array(z.string()),
  languages: z.array(z.string()),
  submittedAt: iso.nullable(),
  createdAt: iso,
  documentsAccepted: z.number().int(),
  documentsTotal: z.number().int(),
});
export type AdminPanditRow = z.infer<typeof adminPanditRowSchema>;
export const adminPanditPageSchema = z.object({
  items: z.array(adminPanditRowSchema),
  nextCursor: z.string().nullable(),
});

export const statusEventSchema = z.object({
  id: z.uuid(),
  fromStatus: z.enum(PANDIT_STATUSES).nullable(),
  toStatus: z.enum(PANDIT_STATUSES),
  action: z.string(),
  note: z.string().nullable(),
  actorUserId: z.uuid().nullable(),
  createdAt: iso,
});
export const interviewSchema = z.object({
  id: z.uuid(),
  scheduledAt: iso,
  meetUrl: z.string(),
  outcome: z.enum(INTERVIEW_OUTCOMES),
  note: z.string().nullable(),
  createdAt: iso,
});

export const adminPanditDetailSchema = panditApplicationSchema.extend({
  user: z.object({
    id: z.uuid(),
    displayName: z.string().nullable(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
  }),
  /** Always null: a duplicate Aadhaar/PAN is rejected at submission (409 DUPLICATE_IDENTITY). */
  aadhaarDuplicateOf: z.null(),
  availableActions: z.array(z.enum(PANDIT_ACTIONS)),
  events: z.array(statusEventSchema),
  interviews: z.array(interviewSchema),
  training: z.object({
    modules: z.array(
      z.object({
        moduleId: z.uuid(),
        title: z.string(),
        required: z.boolean(),
        videoCompleted: z.boolean(),
        passed: z.boolean(),
        attempts: z.number().int(),
        bestScorePercent: z.number().int().nullable(),
      }),
    ),
  }),
  policies: z.array(
    z.object({
      policyId: z.uuid(),
      kind: z.enum(POLICY_KINDS),
      version: z.number().int(),
      required: z.boolean(),
      acknowledgedAt: iso.nullable(),
    }),
  ),
  prerequisites: z.object({ met: z.boolean(), missing: z.array(z.string()) }),
});
export type AdminPanditDetail = z.infer<typeof adminPanditDetailSchema>;

export const documentUrlSchema = z.object({ url: z.string(), expiresAt: iso });
export const panditCountsSchema = z.object({
  counts: z.record(z.enum(PANDIT_STATUSES), z.number().int()),
});
