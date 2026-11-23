import { randomUUID } from 'node:crypto';
import { PANDIT_STATUSES, type PanditStatus } from '../../../db/schema/pandit-enums.js';
import type { Role } from '../../../db/schema/enums.js';
import { redactPii } from '../../admin/pii-mask.js';
import type { InMemoryIdentityStore } from '../../users/testing/in-memory.js';
import {
  DuplicateIdentityError,
  type AdminListQuery,
  type AdminListRow,
  type BankStatusInput,
  type DocumentReviewInput,
  type PanditsRepository,
  type RemoveDocumentResult,
  type SaveBankInput,
  type SaveDocumentInput,
  type SaveDocumentResult,
  type TransitionInput,
  type TransitionResult,
} from '../repositories/pandits.repository.js';
import type {
  BankRecord,
  BlockedDateRecord,
  DocumentRecord,
  InterviewRecord,
  PanditProfilePatch,
  PanditRecord,
  PolicyRecord,
  StatusEventRecord,
  TrainingModuleRecord,
  TrainingProgressRecord,
  TxAudit,
  WeeklyWindowRecord,
} from '../repositories/records.js';
import type { QuizAttemptResult, TrainingRepository } from '../repositories/training.repository.js';

/** Shared state for the in-memory pandit repositories. Roles/users/audit live in the identity store. */
export class InMemoryPanditsStore {
  profiles: PanditRecord[] = [];
  documents: DocumentRecord[] = [];
  banks: BankRecord[] = [];
  interviews: InterviewRecord[] = [];
  events: StatusEventRecord[] = [];
  weekly = new Map<string, WeeklyWindowRecord[]>();
  blocked = new Map<string, BlockedDateRecord[]>();
  modules: TrainingModuleRecord[] = [];
  progress: Array<TrainingProgressRecord & { panditId: string }> = [];
  policies: PolicyRecord[] = [];
  acks: Array<{
    panditId: string;
    policyId: string;
    ackedAt: Date;
    ip: string | null;
    ua: string | null;
  }> = [];
  private tick = 0;
  now(): Date {
    this.tick += 1;
    return new Date(Date.UTC(2026, 5, 1) + this.tick * 1000);
  }
}

const clone = <T>(v: T): T => structuredClone(v);

export class InMemoryPanditsRepository implements PanditsRepository {
  constructor(
    private readonly store: InMemoryPanditsStore,
    private readonly identity: InMemoryIdentityStore,
  ) {}

  /** Test helper: a profile straight in a given state. */
  seed(userId: string, patch: Partial<PanditRecord> = {}): PanditRecord {
    const rec: PanditRecord = {
      ...this.blank(userId),
      ...patch,
    };
    this.store.profiles.push(rec);
    return clone(rec);
  }

  private blank(userId: string): PanditRecord {
    return {
      id: randomUUID(),
      userId,
      status: 'pending',
      fullName: null,
      dateOfBirth: null,
      gender: null,
      bio: null,
      education: [],
      experienceYears: null,
      specializations: [],
      languages: [],
      serviceLatitude: null,
      serviceLongitude: null,
      serviceRadiusKm: null,
      serviceAddressText: null,
      panEnc: null,
      panHash: null,
      panLast4: null,
      aadhaarHash: null,
      isOnline: false,
      reviewNote: null,
      submittedAt: null,
      approvedAt: null,
      createdAt: this.store.now(),
    };
  }

  private row(id: string): PanditRecord | undefined {
    return this.store.profiles.find((p) => p.id === id);
  }

  findById(id: string): Promise<PanditRecord | null> {
    const r = this.row(id);
    return Promise.resolve(r ? clone(r) : null);
  }

  findByUserId(userId: string): Promise<PanditRecord | null> {
    const r = this.store.profiles.find((p) => p.userId === userId);
    return Promise.resolve(r ? clone(r) : null);
  }

  create(userId: string): Promise<{ record: PanditRecord; created: boolean }> {
    const existing = this.store.profiles.find((p) => p.userId === userId);
    if (existing) return Promise.resolve({ record: clone(existing), created: false });
    const rec = this.blank(userId);
    this.store.profiles.push(rec);
    return Promise.resolve({ record: clone(rec), created: true });
  }

  update(
    id: string,
    patch: PanditProfilePatch,
    onlyStatuses: PanditStatus[],
  ): Promise<PanditRecord | null> {
    const r = this.row(id);
    if (!r || !onlyStatuses.includes(r.status)) return Promise.resolve(null);
    // Mirrors the partial unique indexes on pan_hash / aadhaar_hash.
    if (
      patch.panHash &&
      this.store.profiles.some((p) => p.id !== id && p.panHash === patch.panHash)
    ) {
      return Promise.reject(new DuplicateIdentityError('pan'));
    }
    if (
      patch.aadhaarHash &&
      this.store.profiles.some((p) => p.id !== id && p.aadhaarHash === patch.aadhaarHash)
    ) {
      return Promise.reject(new DuplicateIdentityError('aadhaar'));
    }
    const { serviceLocation, ...rest } = patch;
    for (const [k, v] of Object.entries(rest)) {
      if (v !== undefined) (r as unknown as Record<string, unknown>)[k] = clone(v);
    }
    if (serviceLocation !== undefined) {
      r.serviceLatitude = serviceLocation?.latitude ?? null;
      r.serviceLongitude = serviceLocation?.longitude ?? null;
    }
    return Promise.resolve(clone(r));
  }

  listDocuments(panditId: string): Promise<DocumentRecord[]> {
    return Promise.resolve(
      this.store.documents
        .filter((d) => d.panditId === panditId)
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .map(clone),
    );
  }

  findDocument(panditId: string, documentId: string): Promise<DocumentRecord | null> {
    const d = this.store.documents.find((x) => x.id === documentId && x.panditId === panditId);
    return Promise.resolve(d ? clone(d) : null);
  }

  saveDocument(input: SaveDocumentInput): Promise<SaveDocumentResult> {
    const profile = this.row(input.panditId);
    if (!profile) return Promise.resolve({ ok: false, reason: 'not_found' });
    if (!input.onlyStatuses.includes(profile.status)) {
      return Promise.resolve({ ok: false, reason: 'locked' });
    }
    const single = input.kind === 'photo' || input.kind === 'aadhaar' || input.kind === 'pan';
    const ofKind = this.store.documents.filter(
      (d) => d.panditId === input.panditId && d.kind === input.kind,
    );
    let replaced: DocumentRecord | null = null;
    if (single) {
      // Exactly one current document: the old one is replaced.
      replaced = ofKind[0] ?? null;
    } else if (input.replaceId) {
      replaced = ofKind.find((d) => d.id === input.replaceId) ?? null;
      if (!replaced) return Promise.resolve({ ok: false, reason: 'replace_not_found' });
    } else if (ofKind.length >= input.maxPerMultiKind) {
      return Promise.resolve({ ok: false, reason: 'limit' });
    }
    if (replaced) {
      const id = replaced.id;
      this.store.documents = this.store.documents.filter((d) => d.id !== id);
    }
    const doc: DocumentRecord = {
      id: randomUUID(),
      panditId: input.panditId,
      kind: input.kind,
      storagePath: input.storagePath,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      review: 'uploaded',
      reviewNote: null,
      createdAt: this.store.now(),
    };
    this.store.documents.push(doc);
    return Promise.resolve({
      ok: true,
      document: clone(doc),
      replaced: replaced ? clone(replaced) : null,
    });
  }

  removeDocument(
    panditId: string,
    documentId: string,
    onlyStatuses: PanditStatus[],
  ): Promise<RemoveDocumentResult> {
    const profile = this.row(panditId);
    const doc = this.store.documents.find((d) => d.id === documentId && d.panditId === panditId);
    if (!profile || !doc) return Promise.resolve({ ok: false, reason: 'not_found' });
    if (!onlyStatuses.includes(profile.status)) {
      return Promise.resolve({ ok: false, reason: 'locked' });
    }
    this.store.documents = this.store.documents.filter((d) => d.id !== documentId);
    return Promise.resolve({ ok: true, document: clone(doc) });
  }

  reviewDocument(input: DocumentReviewInput): Promise<DocumentRecord | null> {
    const doc = this.store.documents.find(
      (d) => d.id === input.documentId && d.panditId === input.panditId,
    );
    if (!doc) return Promise.resolve(null);
    const snapshot = clone(doc);
    const auditLen = this.identity.audit.length;
    try {
      doc.review = input.review;
      doc.reviewNote = input.note;
      this.pushAudit(input.reviewerId, input.audit);
      return Promise.resolve(clone(doc));
    } catch (err) {
      Object.assign(doc, snapshot);
      this.identity.audit.length = auditLen;
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  }

  private pushAudit(actorId: string | null, a: TxAudit): void {
    if (this.identity.auditFault) throw this.identity.auditFault;
    this.identity.audit.push(
      structuredClone({
        actorUserId: actorId,
        action: a.action,
        targetType: a.targetType,
        targetId: a.targetId,
        before: redactPii(a.before),
        after: redactPii(a.after),
        requestId: a.requestId,
        ip: a.ip,
      }),
    );
  }

  findBank(panditId: string): Promise<BankRecord | null> {
    const b = this.store.banks.find((x) => x.panditId === panditId);
    return Promise.resolve(b ? clone(b) : null);
  }

  saveBank(
    panditId: string,
    data: SaveBankInput,
    onlyStatuses: PanditStatus[],
  ): Promise<BankRecord | null> {
    const profile = this.row(panditId);
    if (!profile || !onlyStatuses.includes(profile.status)) return Promise.resolve(null);
    let bank = this.store.banks.find((b) => b.panditId === panditId);
    if (bank) Object.assign(bank, data, { updatedAt: this.store.now() });
    else {
      bank = { id: randomUUID(), panditId, ...data, updatedAt: this.store.now() };
      this.store.banks.push(bank);
    }
    return Promise.resolve(clone(bank));
  }

  setBankStatus(input: BankStatusInput): Promise<BankRecord | null> {
    const bank = this.store.banks.find((b) => b.panditId === input.panditId);
    if (!bank) return Promise.resolve(null);
    const snapshot = clone(bank);
    const auditLen = this.identity.audit.length;
    try {
      bank.status = input.status;
      bank.statusNote = input.note;
      bank.updatedAt = this.store.now();
      this.pushAudit(input.actorId, input.audit);
      return Promise.resolve(clone(bank));
    } catch (err) {
      Object.assign(bank, snapshot);
      this.identity.audit.length = auditLen;
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  }

  listEvents(panditId: string): Promise<StatusEventRecord[]> {
    return Promise.resolve(
      this.store.events
        .filter((e) => e.panditId === panditId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .map(clone),
    );
  }

  listInterviews(panditId: string): Promise<InterviewRecord[]> {
    return Promise.resolve(
      this.store.interviews
        .filter((i) => i.panditId === panditId)
        .sort((a, b) => b.scheduledAt.getTime() - a.scheduledAt.getTime())
        .map(clone),
    );
  }

  getAvailability(
    panditId: string,
  ): Promise<{ weekly: WeeklyWindowRecord[]; blocked: BlockedDateRecord[] }> {
    return Promise.resolve({
      weekly: clone(this.store.weekly.get(panditId) ?? []),
      blocked: clone(this.store.blocked.get(panditId) ?? []),
    });
  }

  replaceWeekly(panditId: string, windows: WeeklyWindowRecord[]): Promise<void> {
    this.store.weekly.set(panditId, clone(windows));
    return Promise.resolve();
  }

  replaceBlocked(panditId: string, dates: BlockedDateRecord[]): Promise<void> {
    this.store.blocked.set(panditId, clone(dates));
    return Promise.resolve();
  }

  setOnline(panditId: string, online: boolean): Promise<PanditRecord | null> {
    const r = this.row(panditId);
    if (!r || r.status !== 'approved') return Promise.resolve(null);
    r.isOnline = online;
    return Promise.resolve(clone(r));
  }

  transition(input: TransitionInput): Promise<TransitionResult> {
    const r = this.row(input.panditId);
    if (!r) return Promise.resolve({ ok: false, reason: 'not_found' });
    if (r.status !== input.from) return Promise.resolve({ ok: false, reason: 'state_changed' });
    const user = this.identity.users.find((u) => u.id === r.userId);
    if (!user) return Promise.resolve({ ok: false, reason: 'not_found' });

    const saved = {
      profile: clone(r),
      events: this.store.events.length,
      interviews: clone(this.store.interviews),
      roles: this.identity.roles.map((x) => ({ ...x })),
      audit: this.identity.audit.length,
    };
    try {
      const now = this.store.now();
      r.status = input.to;
      if (input.effects.forceOffline) r.isOnline = false;
      if (input.effects.setApprovedAt) r.approvedAt = now;
      if (input.effects.setSubmittedAt) r.submittedAt = now;
      if (input.reviewNote !== undefined) r.reviewNote = input.reviewNote;
      this.store.events.push({
        id: randomUUID(),
        panditId: r.id,
        fromStatus: input.from,
        toStatus: input.to,
        action: input.action,
        note: input.note,
        actorUserId: input.actorUserId,
        createdAt: now,
      });
      const iv = input.interview;
      if (iv?.kind === 'schedule') {
        const open = this.store.interviews.find(
          (i) => i.panditId === r.id && i.outcome === 'scheduled',
        );
        if (open) {
          open.scheduledAt = iv.scheduledAt;
          open.meetUrl = iv.meetUrl;
          open.note = iv.note;
        } else {
          this.store.interviews.push({
            id: randomUUID(),
            panditId: r.id,
            scheduledAt: iv.scheduledAt,
            meetUrl: iv.meetUrl,
            outcome: 'scheduled',
            note: iv.note,
            createdAt: now,
          });
        }
      } else if (iv?.kind === 'close') {
        const open = this.store.interviews.find(
          (i) => i.panditId === r.id && i.outcome === 'scheduled',
        );
        if (open) {
          open.outcome = iv.outcome;
          open.note = iv.note;
        }
      }
      let roles: Role[] | null = null;
      if (input.effects.grantPanditRole || input.effects.revokePanditRole) {
        const has = this.identity.roles.some((x) => x.userId === user.id && x.role === 'pandit');
        if (input.effects.grantPanditRole && !has) {
          this.identity.roles.push({
            userId: user.id,
            role: 'pandit',
            grantedBy: input.actorUserId,
          });
        }
        if (input.effects.revokePanditRole) {
          this.identity.roles = this.identity.roles.filter(
            (x) => !(x.userId === user.id && x.role === 'pandit'),
          );
        }
        roles = this.identity.roles.filter((x) => x.userId === user.id).map((x) => x.role);
      }
      if (input.audit) this.pushAudit(input.actorUserId, input.audit);
      return Promise.resolve({ ok: true, profile: clone(r), roles, firebaseUid: user.firebaseUid });
    } catch (err) {
      Object.assign(r, saved.profile);
      this.store.events.length = saved.events;
      this.store.interviews = saved.interviews;
      this.identity.roles = saved.roles;
      this.identity.audit.length = saved.audit;
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  }

  adminList(query: AdminListQuery): Promise<AdminListRow[]> {
    const key = (p: PanditRecord): string =>
      (query.order === 'submitted' ? (p.submittedAt ?? p.createdAt) : p.createdAt).toISOString();
    const q = query.q?.toLowerCase();
    const rows = this.store.profiles
      .filter((p) => (query.status ? p.status === query.status : true))
      .filter((p) => (q ? (p.fullName ?? '').toLowerCase().startsWith(q) : true))
      .map((p) => ({ p, ts: key(p) }))
      .sort((a, b) => {
        const cmp = a.ts === b.ts ? a.p.id.localeCompare(b.p.id) : a.ts.localeCompare(b.ts);
        return query.order === 'submitted' ? cmp : -cmp;
      })
      .filter(({ p, ts }) => {
        if (!query.after) return true;
        const cmp =
          ts === query.after.ts
            ? p.id.localeCompare(query.after.id)
            : ts.localeCompare(query.after.ts);
        return query.order === 'submitted' ? cmp > 0 : cmp < 0;
      })
      .slice(0, query.limit)
      .map(({ p, ts }): AdminListRow => {
        const docs = this.store.documents.filter((d) => d.panditId === p.id);
        return {
          record: clone(p),
          documentsAccepted: docs.filter((d) => d.review === 'accepted').length,
          documentsTotal: docs.length,
          cursorTs: ts,
        };
      });
    return Promise.resolve(rows);
  }

  counts(): Promise<Record<PanditStatus, number>> {
    const out = Object.fromEntries(PANDIT_STATUSES.map((s) => [s, 0])) as Record<
      PanditStatus,
      number
    >;
    for (const p of this.store.profiles) out[p.status] += 1;
    return Promise.resolve(out);
  }
}

export class InMemoryTrainingRepository implements TrainingRepository {
  constructor(private readonly store: InMemoryPanditsStore) {}

  seedModule(m: Partial<TrainingModuleRecord> & { slug: string }): TrainingModuleRecord {
    const rec: TrainingModuleRecord = {
      id: randomUUID(),
      titleEn: m.slug,
      titleHi: null,
      descriptionEn: null,
      descriptionHi: null,
      videoUrl: 'https://videos.example.com/x.mp4',
      required: true,
      position: this.store.modules.length,
      quiz: null,
      passPercent: 70,
      ...m,
    };
    this.store.modules.push(rec);
    return clone(rec);
  }

  seedPolicy(p: Partial<PolicyRecord> & { kind: PolicyRecord['kind'] }): PolicyRecord {
    const rec: PolicyRecord = {
      id: randomUUID(),
      version: 1,
      titleEn: p.kind,
      titleHi: null,
      bodyEn: 'Body',
      bodyHi: null,
      required: true,
      ...p,
    };
    this.store.policies.push(rec);
    return clone(rec);
  }

  listModules(): Promise<TrainingModuleRecord[]> {
    return Promise.resolve(
      [...this.store.modules].sort((a, b) => a.position - b.position).map(clone),
    );
  }

  findModule(id: string): Promise<TrainingModuleRecord | null> {
    const m = this.store.modules.find((x) => x.id === id);
    return Promise.resolve(m ? clone(m) : null);
  }

  progressFor(panditId: string): Promise<TrainingProgressRecord[]> {
    return Promise.resolve(
      this.store.progress.filter((p) => p.panditId === panditId).map((p) => clone(p)),
    );
  }

  private ensure(panditId: string, moduleId: string) {
    let row = this.store.progress.find((p) => p.panditId === panditId && p.moduleId === moduleId);
    if (!row) {
      row = {
        panditId,
        moduleId,
        videoCompletedAt: null,
        attempts: 0,
        bestScorePercent: null,
        passedAt: null,
      };
      this.store.progress.push(row);
    }
    return row;
  }

  markVideoComplete(panditId: string, moduleId: string): Promise<TrainingProgressRecord> {
    const row = this.ensure(panditId, moduleId);
    row.videoCompletedAt ??= this.store.now();
    return Promise.resolve(clone(row));
  }

  recordQuizAttempt(
    panditId: string,
    moduleId: string,
    scorePercent: number,
    passPercent: number,
    maxAttempts: number,
  ): Promise<QuizAttemptResult> {
    const row = this.ensure(panditId, moduleId);
    if (row.attempts >= maxAttempts) return Promise.resolve({ ok: false, reason: 'exhausted' });
    row.attempts += 1;
    row.bestScorePercent = Math.max(row.bestScorePercent ?? 0, scorePercent);
    if (scorePercent >= passPercent) row.passedAt ??= this.store.now();
    return Promise.resolve({ ok: true, progress: clone(row) });
  }

  listLatestPolicies(): Promise<PolicyRecord[]> {
    const latest = new Map<string, PolicyRecord>();
    for (const p of this.store.policies) {
      const cur = latest.get(p.kind);
      if (!cur || p.version > cur.version) latest.set(p.kind, p);
    }
    return Promise.resolve([...latest.values()].map(clone));
  }

  findPolicy(id: string): Promise<PolicyRecord | null> {
    const p = this.store.policies.find((x) => x.id === id);
    return Promise.resolve(p ? clone(p) : null);
  }

  acks(panditId: string): Promise<Map<string, Date>> {
    return Promise.resolve(
      new Map(
        this.store.acks.filter((a) => a.panditId === panditId).map((a) => [a.policyId, a.ackedAt]),
      ),
    );
  }

  acknowledge(
    panditId: string,
    policyId: string,
    ip: string | null,
    userAgent: string | null,
  ): Promise<Date> {
    const existing = this.store.acks.find(
      (a) => a.panditId === panditId && a.policyId === policyId,
    );
    if (existing) return Promise.resolve(existing.ackedAt);
    const ackedAt = this.store.now();
    this.store.acks.push({ panditId, policyId, ackedAt, ip, ua: userAgent });
    return Promise.resolve(ackedAt);
  }
}

export function createInMemoryPandits(identity: InMemoryIdentityStore) {
  const store = new InMemoryPanditsStore();
  return {
    store,
    pandits: new InMemoryPanditsRepository(store, identity),
    training: new InMemoryTrainingRepository(store),
  };
}
