import { randomUUID } from 'node:crypto';
import type { Role } from '../../../db/schema/enums.js';
import { HIRING_STATUSES, type HiringStatus } from '../../../db/schema/hiring-enums.js';
import { redactPii } from '../../admin/pii-mask.js';
import type { InMemoryPanditsStore } from '../../pandits/testing/in-memory.js';
import type { TxAudit } from '../../pandits/repositories/records.js';
import type { InMemoryIdentityStore } from '../../users/testing/in-memory.js';
import {
  DuplicateHiringIdentityError,
  ReferenceCodeTakenError,
  type CreateAccountInput,
  type CreateAccountResult,
  type HiringDocumentReviewInput,
  type HiringListQuery,
  type HiringListRow,
  type HiringRepository,
  type HiringTransitionInput,
  type HiringTransitionResult,
  type MarkPasswordIssuedInput,
  type RemoveHiringDocumentResult,
  type SaveHiringDocumentInput,
  type SaveHiringDocumentResult,
} from '../repositories/hiring.repository.js';
import type {
  HiringDocumentRecord,
  HiringEventRecord,
  HiringInterviewRecord,
  HiringPatch,
  HiringRecord,
} from '../repositories/records.js';

type StoredApplication = HiringRecord & { accessTokenHash: string; consentIp: string | null };

/** State of the in-memory hiring repository. Users/roles/audit live in the identity store. */
export class InMemoryHiringStore {
  applications: StoredApplication[] = [];
  documents: HiringDocumentRecord[] = [];
  events: HiringEventRecord[] = [];
  interviews: HiringInterviewRecord[] = [];
  /** Test hook: the next createAccount transaction fails with this error, after writing everything. */
  createAccountFault: Error | null = null;
  private tick = 0;
  now(): Date {
    this.tick += 1;
    return new Date(Date.UTC(2026, 8, 1) + this.tick * 1000);
  }
}

const clone = <T>(v: T): T => structuredClone(v);
const NOT_HOLDING: HiringStatus[] = ['draft', 'rejected'];
const strip = (a: StoredApplication): HiringRecord => {
  const { accessTokenHash: _t, consentIp: _i, ...rest } = a;
  void _t;
  void _i;
  return clone(rest);
};

export class InMemoryHiringRepository implements HiringRepository {
  constructor(
    private readonly store: InMemoryHiringStore,
    private readonly identity: InMemoryIdentityStore,
    private readonly pandits: InMemoryPanditsStore,
  ) {}

  /** Test helper: an application straight in a given state. */
  seed(patch: Partial<HiringRecord> = {}, accessTokenHash = randomUUID()): HiringRecord {
    const rec: StoredApplication = {
      ...this.blank(
        randomUUID(),
        `TP-${randomUUID()
          .slice(0, 6)
          .toUpperCase()
          .replace(/[01OIL]/g, 'A')}`,
      ),
      accessTokenHash,
      consentIp: null,
      ...patch,
    };
    this.store.applications.push(rec);
    return strip(rec);
  }

  private blank(id: string, referenceCode: string): HiringRecord {
    return {
      id,
      referenceCode,
      status: 'draft',
      fullName: null,
      phoneEnc: null,
      phoneHash: null,
      emailEnc: null,
      emailHash: null,
      city: null,
      state: null,
      dateOfBirth: null,
      gender: null,
      bio: null,
      education: [],
      experienceYears: null,
      specializations: [],
      languages: [],
      travelOutsideCity: null,
      travelOutsideIndia: null,
      travelRadiusKm: null,
      weeklyAvailability: [],
      panEnc: null,
      panHash: null,
      panLast4: null,
      aadhaarHash: null,
      consentAcceptedAt: null,
      reviewNote: null,
      submittedAt: null,
      userId: null,
      createdAt: this.store.now(),
    };
  }

  private row(id: string): StoredApplication | undefined {
    return this.store.applications.find((a) => a.id === id);
  }

  create(input: { referenceCode: string; accessTokenHash: string }): Promise<HiringRecord> {
    if (this.store.applications.some((a) => a.referenceCode === input.referenceCode)) {
      return Promise.reject(new ReferenceCodeTakenError());
    }
    const rec: StoredApplication = {
      ...this.blank(randomUUID(), input.referenceCode),
      accessTokenHash: input.accessTokenHash,
      consentIp: null,
    };
    this.store.applications.push(rec);
    return Promise.resolve(strip(rec));
  }

  findById(id: string): Promise<HiringRecord | null> {
    const a = this.row(id);
    return Promise.resolve(a ? strip(a) : null);
  }

  findByTokenHash(hash: string): Promise<HiringRecord | null> {
    const a = this.store.applications.find((x) => x.accessTokenHash === hash);
    return Promise.resolve(a ? strip(a) : null);
  }

  findByReference(code: string): Promise<HiringRecord | null> {
    const a = this.store.applications.find((x) => x.referenceCode === code);
    return Promise.resolve(a ? strip(a) : null);
  }

  /** The real database: partial unique indexes + an explicit pre-check against open applications and pandits. */
  private holdsIdentity(
    id: string,
    field: 'panHash' | 'aadhaarHash',
    hash: string,
    includePandits: boolean,
  ): boolean {
    const otherApp = this.store.applications.some(
      (a) => a.id !== id && a[field] === hash && !NOT_HOLDING.includes(a.status),
    );
    const pandit = includePandits && this.pandits.profiles.some((p) => p[field] === hash);
    return otherApp || pandit;
  }

  update(
    id: string,
    patch: HiringPatch,
    onlyStatuses: HiringStatus[],
  ): Promise<HiringRecord | null> {
    const a = this.row(id);
    if (!a || !onlyStatuses.includes(a.status)) return Promise.resolve(null);
    if (patch.panHash && this.holdsIdentity(id, 'panHash', patch.panHash, true)) {
      return Promise.reject(new DuplicateHiringIdentityError('pan'));
    }
    if (patch.aadhaarHash && this.holdsIdentity(id, 'aadhaarHash', patch.aadhaarHash, true)) {
      return Promise.reject(new DuplicateHiringIdentityError('aadhaar'));
    }
    const { consentIp, ...rest } = patch;
    for (const [k, v] of Object.entries(rest)) {
      if (v !== undefined) (a as unknown as Record<string, unknown>)[k] = clone(v);
    }
    if (consentIp !== undefined) a.consentIp = consentIp;
    // Mirror the database check: a radius only exists for someone who travels outside their city.
    if (a.travelRadiusKm !== null && a.travelOutsideCity !== true) {
      return Promise.reject(new Error('hiring_applications_travel_consistency_check'));
    }
    return Promise.resolve(strip(a));
  }

  listDocuments(applicationId: string): Promise<HiringDocumentRecord[]> {
    return Promise.resolve(
      this.store.documents
        .filter((d) => d.applicationId === applicationId)
        .sort((x, y) => x.createdAt.getTime() - y.createdAt.getTime())
        .map(clone),
    );
  }

  findDocument(applicationId: string, documentId: string): Promise<HiringDocumentRecord | null> {
    const d = this.store.documents.find(
      (x) => x.id === documentId && x.applicationId === applicationId,
    );
    return Promise.resolve(d ? clone(d) : null);
  }

  saveDocument(input: SaveHiringDocumentInput): Promise<SaveHiringDocumentResult> {
    const a = this.row(input.applicationId);
    if (!a) return Promise.resolve({ ok: false, reason: 'not_found' });
    if (!input.onlyStatuses.includes(a.status))
      return Promise.resolve({ ok: false, reason: 'locked' });
    const ofKind = this.store.documents.filter(
      (d) => d.applicationId === input.applicationId && d.kind === input.kind,
    );
    const single = input.kind === 'photo' || input.kind === 'aadhaar' || input.kind === 'pan';
    let replaced: HiringDocumentRecord | null = null;
    if (single) replaced = ofKind[0] ?? null;
    else if (input.replaceId) {
      replaced = ofKind.find((d) => d.id === input.replaceId) ?? null;
      if (!replaced) return Promise.resolve({ ok: false, reason: 'replace_not_found' });
    } else if (ofKind.length >= input.maxPerMultiKind) {
      return Promise.resolve({ ok: false, reason: 'limit' });
    }
    if (replaced) this.store.documents = this.store.documents.filter((d) => d.id !== replaced.id);
    const document: HiringDocumentRecord = {
      id: randomUUID(),
      applicationId: input.applicationId,
      kind: input.kind,
      storagePath: input.storagePath,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      review: 'uploaded',
      reviewNote: null,
      createdAt: this.store.now(),
    };
    this.store.documents.push(document);
    return Promise.resolve({
      ok: true,
      document: clone(document),
      replaced: replaced ? clone(replaced) : null,
    });
  }

  removeDocument(
    applicationId: string,
    documentId: string,
    onlyStatuses: HiringStatus[],
  ): Promise<RemoveHiringDocumentResult> {
    const a = this.row(applicationId);
    const d = this.store.documents.find(
      (x) => x.id === documentId && x.applicationId === applicationId,
    );
    if (!a || !d) return Promise.resolve({ ok: false, reason: 'not_found' });
    if (!onlyStatuses.includes(a.status)) return Promise.resolve({ ok: false, reason: 'locked' });
    this.store.documents = this.store.documents.filter((x) => x.id !== documentId);
    return Promise.resolve({ ok: true, document: clone(d) });
  }

  /** Mirrors a transaction: a failing audit insert leaves nothing behind. */
  private async atomically<T>(
    work: () => T,
    audit?: { actorId: string | null; entry: TxAudit | ((result: T) => TxAudit) },
  ): Promise<T> {
    const saved = {
      applications: clone(this.store.applications),
      documents: clone(this.store.documents),
      events: clone(this.store.events),
      interviews: clone(this.store.interviews),
      users: clone(this.identity.users),
      roles: clone(this.identity.roles),
      audit: this.identity.audit.length,
      profiles: clone(this.pandits.profiles),
      pDocs: clone(this.pandits.documents),
      pEvents: clone(this.pandits.events),
      weekly: clone(this.pandits.weekly),
    };
    try {
      const result = work();
      if (audit) {
        if (this.identity.auditFault) throw this.identity.auditFault;
        const entry = typeof audit.entry === 'function' ? audit.entry(result) : audit.entry;
        this.identity.audit.push({
          actorUserId: audit.actorId,
          action: entry.action,
          targetType: entry.targetType,
          targetId: entry.targetId,
          before: redactPii(entry.before),
          after: redactPii(entry.after),
          requestId: entry.requestId,
          ip: entry.ip,
        });
      }
      return await Promise.resolve(result);
    } catch (err) {
      this.store.applications = saved.applications;
      this.store.documents = saved.documents;
      this.store.events = saved.events;
      this.store.interviews = saved.interviews;
      this.identity.users = saved.users;
      this.identity.roles = saved.roles;
      this.identity.audit.length = saved.audit;
      this.pandits.profiles = saved.profiles;
      this.pandits.documents = saved.pDocs;
      this.pandits.events = saved.pEvents;
      this.pandits.weekly = saved.weekly;
      throw err;
    }
  }

  async reviewDocument(input: HiringDocumentReviewInput): Promise<HiringDocumentRecord | null> {
    const d = this.store.documents.find(
      (x) => x.id === input.documentId && x.applicationId === input.applicationId,
    );
    if (!d) return null;
    return this.atomically(
      () => {
        d.review = input.review;
        d.reviewNote = input.note;
        return clone(d);
      },
      { actorId: input.reviewerId, entry: input.audit },
    );
  }

  transition(input: HiringTransitionInput): Promise<HiringTransitionResult> {
    const a = this.row(input.applicationId);
    if (!a) return Promise.resolve({ ok: false, reason: 'not_found' });
    if (a.status !== input.from) return Promise.resolve({ ok: false, reason: 'state_changed' });
    // The partial unique indexes: moving into a holding status needs a free identity.
    if (!NOT_HOLDING.includes(input.to)) {
      if (a.panHash && this.holdsIdentity(a.id, 'panHash', a.panHash, false)) {
        return Promise.reject(new DuplicateHiringIdentityError('pan'));
      }
      if (a.aadhaarHash && this.holdsIdentity(a.id, 'aadhaarHash', a.aadhaarHash, false)) {
        return Promise.reject(new DuplicateHiringIdentityError('aadhaar'));
      }
    }
    return this.atomically(
      () => {
        a.status = input.to;
        if (input.effects.setSubmittedAt) a.submittedAt = this.store.now();
        if (input.reviewNote !== undefined) a.reviewNote = input.reviewNote;
        this.store.events.push({
          id: randomUUID(),
          applicationId: a.id,
          fromStatus: input.from,
          toStatus: input.to,
          action: input.action,
          note: input.note,
          actorUserId: input.actorUserId,
          createdAt: this.store.now(),
        });
        const iv = input.interview;
        const open = this.store.interviews.find(
          (i) => i.applicationId === a.id && i.outcome === 'scheduled',
        );
        if (iv?.kind === 'schedule') {
          if (open) {
            open.scheduledAt = iv.scheduledAt;
            open.meetUrl = iv.meetUrl;
            open.note = iv.note;
          } else {
            this.store.interviews.push({
              id: randomUUID(),
              applicationId: a.id,
              scheduledAt: iv.scheduledAt,
              meetUrl: iv.meetUrl,
              outcome: 'scheduled',
              note: iv.note,
              createdAt: this.store.now(),
            });
          }
        } else if (iv?.kind === 'close' && open) {
          open.outcome = iv.outcome;
          open.note = iv.note;
        }
        return { ok: true, record: strip(a) } as const;
      },
      input.audit ? { actorId: input.actorUserId, entry: input.audit } : undefined,
    );
  }

  listEvents(applicationId: string): Promise<HiringEventRecord[]> {
    return Promise.resolve(
      this.store.events
        .filter((e) => e.applicationId === applicationId)
        .sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime())
        .map(clone),
    );
  }

  listInterviews(applicationId: string): Promise<HiringInterviewRecord[]> {
    return Promise.resolve(
      this.store.interviews
        .filter((i) => i.applicationId === applicationId)
        .sort((x, y) => y.scheduledAt.getTime() - x.scheduledAt.getTime())
        .map(clone),
    );
  }

  adminList(query: HiringListQuery): Promise<HiringListRow[]> {
    const key = (a: StoredApplication) =>
      query.order === 'submitted' ? (a.submittedAt ?? a.createdAt) : a.createdAt;
    let rows = this.store.applications.filter((a) =>
      query.status ? a.status === query.status : a.status !== 'draft',
    );
    if (query.q) {
      const q = query.q.toLowerCase();
      rows = rows.filter(
        (a) =>
          a.referenceCode.toLowerCase() === q || (a.fullName ?? '').toLowerCase().startsWith(q),
      );
    }
    rows = [...rows].sort((a, b) => {
      const d = key(a).getTime() - key(b).getTime();
      const byTime = query.order === 'submitted' ? d : -d;
      return byTime !== 0
        ? byTime
        : query.order === 'submitted'
          ? a.id.localeCompare(b.id)
          : b.id.localeCompare(a.id);
    });
    if (query.after) {
      const after = query.after;
      const idx = rows.findIndex((a) => a.id === after.id);
      rows = idx >= 0 ? rows.slice(idx + 1) : rows.filter((a) => key(a).toISOString() !== after.ts);
    }
    return Promise.resolve(
      rows.slice(0, query.limit).map((a) => {
        const docs = this.store.documents.filter((d) => d.applicationId === a.id);
        return {
          record: strip(a),
          cursorTs: key(a).toISOString(),
          documentsTotal: docs.length,
          documentsAccepted: docs.filter((d) => d.review === 'accepted').length,
        };
      }),
    );
  }

  counts(): Promise<Record<HiringStatus, number>> {
    const out = Object.fromEntries(HIRING_STATUSES.map((s) => [s, 0])) as Record<
      HiringStatus,
      number
    >;
    for (const a of this.store.applications) out[a.status] += 1;
    return Promise.resolve(out);
  }

  createAccount(input: CreateAccountInput): Promise<CreateAccountResult> {
    const app = this.row(input.applicationId);
    if (!app) return Promise.resolve({ ok: false, reason: 'not_found' });
    if (app.status !== 'passed') return Promise.resolve({ ok: false, reason: 'state_changed' });
    if (
      this.identity.users.some(
        (u) => u.emailHash === input.loginEmailHash || u.firebaseUid === input.firebaseUid,
      )
    ) {
      return Promise.resolve({ ok: false, reason: 'email_in_use' });
    }
    if (
      this.pandits.profiles.some(
        (p) =>
          (app.panHash && p.panHash === app.panHash) ||
          (app.aadhaarHash && p.aadhaarHash === app.aadhaarHash),
      )
    ) {
      return Promise.resolve({ ok: false, reason: 'duplicate_identity' });
    }
    return this.atomically<CreateAccountResult>(
      () => {
        const userId = randomUUID();
        this.identity.users.push({
          id: userId,
          firebaseUid: input.firebaseUid,
          displayName: input.displayName,
          emailEnc: input.loginEmailEnc,
          emailHash: input.loginEmailHash,
          phoneEnc: app.phoneEnc,
          phoneHash: app.phoneHash,
          photoUrl: null,
          locale: 'en',
          phoneVerifiedAt: null,
          mustChangePassword: true,
          passwordBaselineAt: input.passwordBaselineAt,
          createdAt: this.identity.now(),
        });
        const roles: Role[] = ['customer', 'pandit'];
        for (const role of roles) {
          this.identity.roles.push({ userId, role, grantedBy: input.actorUserId });
        }
        const panditId = randomUUID();
        this.pandits.profiles.push({
          id: panditId,
          userId,
          status: 'trial_puja',
          fullName: app.fullName,
          dateOfBirth: app.dateOfBirth,
          gender: app.gender,
          bio: app.bio,
          education: clone(app.education),
          experienceYears: app.experienceYears,
          specializations: [...app.specializations],
          languages: [...app.languages],
          serviceLatitude: null,
          serviceLongitude: null,
          serviceRadiusKm: null,
          serviceAddressText: [app.city, app.state].filter(Boolean).join(', ') || null,
          travelOutsideCity: app.travelOutsideCity,
          travelOutsideIndia: app.travelOutsideIndia,
          travelRadiusKm: app.travelRadiusKm,
          panEnc: app.panEnc,
          panHash: app.panHash,
          panLast4: app.panLast4,
          aadhaarHash: app.aadhaarHash,
          isOnline: false,
          reviewNote: null,
          submittedAt: app.submittedAt,
          approvedAt: null,
          createdAt: this.pandits.now(),
        });
        for (const d of this.store.documents.filter((x) => x.applicationId === app.id)) {
          this.pandits.documents.push({
            id: randomUUID(),
            panditId,
            kind: d.kind,
            storagePath: d.storagePath,
            mimeType: d.mimeType,
            sizeBytes: d.sizeBytes,
            review: d.review,
            reviewNote: d.reviewNote,
            createdAt: this.pandits.now(),
          });
        }
        this.pandits.weekly.set(
          panditId,
          app.weeklyAvailability.map((w) => ({ weekday: w.weekday, start: w.start, end: w.end })),
        );
        this.pandits.events.push({
          id: randomUUID(),
          panditId,
          fromStatus: null,
          toStatus: 'trial_puja',
          action: 'account_created',
          note: null,
          actorUserId: input.actorUserId,
          createdAt: this.pandits.now(),
        });
        this.store.events.push({
          id: randomUUID(),
          applicationId: app.id,
          fromStatus: 'passed',
          toStatus: 'account_created',
          action: 'create_account',
          note: null,
          actorUserId: input.actorUserId,
          createdAt: this.store.now(),
        });
        app.status = 'account_created';
        app.userId = userId;
        if (this.store.createAccountFault) throw this.store.createAccountFault;
        return { ok: true, userId, panditId, roles } as const;
      },
      {
        actorId: input.actorUserId,
        entry: (r) => ({
          ...input.audit,
          after: {
            ...(input.audit.after as Record<string, unknown>),
            ...(r.ok ? { userId: r.userId, panditId: r.panditId } : {}),
          },
        }),
      },
    );
  }

  markPasswordIssued(input: MarkPasswordIssuedInput): Promise<boolean> {
    const user = this.identity.users.find((u) => u.id === input.userId);
    if (!user) return Promise.resolve(false);
    return this.atomically(
      () => {
        user.mustChangePassword = true;
        user.passwordBaselineAt = input.baselineAt;
        return true;
      },
      { actorId: input.actorUserId, entry: input.audit },
    );
  }
}

/** Test helper: the in-memory hiring repository wired to the identity and pandit stores. */
export function createInMemoryHiring(
  identity: InMemoryIdentityStore,
  pandits: InMemoryPanditsStore,
) {
  const store = new InMemoryHiringStore();
  return { store, hiring: new InMemoryHiringRepository(store, identity, pandits) };
}
