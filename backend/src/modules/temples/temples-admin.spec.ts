import { createChadawaKit, ADMIN_USER, META } from '../chadawa/testing/kit.js';

const code = async (p: Promise<unknown>): Promise<string | undefined> => {
  try {
    await p;
    return undefined;
  } catch (err) {
    return (err as { getResponse(): { code?: string } }).getResponse().code;
  }
};

const PDF = Buffer.from('%PDF-1.4 trust deed');
const ACCOUNT_NUMBER = '50100123456789';

const newTemple = {
  slug: 'shri-test-temple',
  name: 'Shri Test Temple',
  legalName: 'Shri Test Temple Trust',
  city: 'Varanasi',
  state: 'Uttar Pradesh',
  deitySlugs: ['shiva'],
  images: [],
  commissionBps: 0,
};

const linkedBody = {
  email: 'trust@example.org',
  phone: '9876543210',
  contactName: 'Ramesh Pandey',
  businessType: 'trust' as const,
  category: 'others',
  subcategory: 'religious',
  address: {
    street1: '1 Temple Road',
    city: 'Varanasi',
    state: 'UTTAR PRADESH',
    postalCode: '221001',
  },
  pan: 'AAATK1234F',
};

async function setup() {
  const k = createChadawaKit();
  const t = await k.templesAdmin.create(ADMIN_USER, { ...newTemple }, META);
  const id = t.id;
  const doc = () =>
    k.onboarding.uploadDocument(
      ADMIN_USER,
      id,
      { kind: 'trust_deed', registrationNo: 'REG/UP/2001/77' },
      PDF,
      META,
    );
  const bank = () =>
    k.onboarding.putBank(
      ADMIN_USER,
      id,
      { holderName: 'Shri Test Temple Trust', ifsc: 'HDFC0001234', accountNumber: ACCOUNT_NUMBER },
      META,
    );
  const video = () =>
    k.onboarding.putVideo(ADMIN_USER, id, { notes: 'Video call with the trustees on site.' }, META);
  return { k, id, doc, bank, video };
}

describe('temples admin: CRUD', () => {
  it('creates a draft temple with an empty onboarding, refuses a taken slug, edits and lists', async () => {
    const { k, id } = await setup();
    const t = await k.templesAdmin.get(id);
    expect(t).toMatchObject({ status: 'draft', slug: 'shri-test-temple', commissionBps: 0 });
    expect(t.onboarding.missing).toEqual([
      'registration_no',
      'trust_document',
      'bank_verified',
      'video_verified',
      'linked_account',
    ]);
    expect(t.onboarding.linkedAccount).toEqual({ status: 'not_started' });
    expect(await code(k.templesAdmin.create(ADMIN_USER, { ...newTemple }, META))).toBe(
      'TEMPLE_SLUG_TAKEN',
    );
    const edited = await k.templesAdmin.update(
      ADMIN_USER,
      id,
      { commissionBps: 250, city: 'Kashi' },
      META,
    );
    expect(edited).toMatchObject({ commissionBps: 250, city: 'Kashi' });
    const list = await k.templesAdmin.list({ limit: 20 });
    expect(list.items.map((x) => x.id)).toEqual([id]);
    expect(await code(k.templesAdmin.get('00000000-0000-4000-8000-000000000000'))).toBe(
      'TEMPLE_NOT_FOUND',
    );
    const audits = k.temples.audits.map((a) => a.action);
    expect(audits).toEqual(expect.arrayContaining(['temples.create', 'temples.update']));
  });
});

describe('temples admin: onboarding steps', () => {
  it('stores the trust document privately under temples/<id>/ after checking its real type', async () => {
    const { k, id, doc } = await setup();
    const view = await doc();
    expect(view.steps.trust_document).toBe(true);
    expect(view.steps.registration_no).toBe(true); // set from the upload
    const keys = [...k.files.objects.keys()];
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(new RegExp(`^temples/${id}/trust_deed-\\d+\\.pdf$`));
    expect((await k.templesAdmin.get(id)).status).toBe('onboarding');
    // wrong bytes / empty / not a buffer
    for (const bad of [Buffer.from('just text'), Buffer.alloc(0), 'not a buffer', undefined]) {
      expect(
        await code(k.onboarding.uploadDocument(ADMIN_USER, id, { kind: 'trust_deed' }, bad, META)),
      ).toBe('UNSUPPORTED_FILE_TYPE');
    }
    // a new upload replaces the old object
    await k.advance(1000);
    await doc();
    expect(k.files.objects.size).toBe(1);
  });

  it('serves the document through a short-lived URL and audits the view', async () => {
    const { k, id, doc } = await setup();
    expect(await code(k.onboarding.documentUrl(ADMIN_USER, id, META))).toBe(
      'TEMPLE_DOCUMENT_NOT_FOUND',
    );
    await doc();
    const out = await k.onboarding.documentUrl(ADMIN_USER, id, META);
    expect(out.url).toContain('https://storage.test/sign/');
    expect(k.files.signed.at(-1)!.ttlSeconds).toBe(300);
    expect(k.temples.audits.map((a) => a.action)).toContain('temples.document.view');
  });

  it('encrypts the bank number: only last4, IFSC and holder are readable, in no view, no audit row', async () => {
    const { k, id, bank } = await setup();
    const view = await bank();
    expect(view.bank).toMatchObject({
      onFile: true,
      last4: '6789',
      ifsc: 'HDFC0001234',
      holderName: 'Shri Test Temple Trust',
      verifiedAt: null,
    });
    const stored = k.temples.onboarding.get(id)!;
    expect(stored.bankAccountEnc).toBeTruthy();
    expect(stored.bankAccountEnc).not.toContain(ACCOUNT_NUMBER);
    expect(k.crypto.decrypt('temple_onboarding.bank_account_number', stored.bankAccountEnc!)).toBe(
      ACCOUNT_NUMBER,
    );
    const everything = JSON.stringify([view, await k.templesAdmin.get(id), k.temples.audits]);
    expect(everything).not.toContain(ACCOUNT_NUMBER);
    expect(everything).not.toContain(stored.bankAccountEnc!);
  });

  it('bank verification needs a bank on file, records who and when, and any bank change resets it', async () => {
    const { k, id, bank } = await setup();
    expect(await code(k.onboarding.verifyBank(ADMIN_USER, id, META))).toBe('BANK_NOT_ON_FILE');
    await bank();
    const verified = await k.onboarding.verifyBank(ADMIN_USER, id, META);
    expect(verified.bank.verifiedAt).not.toBeNull();
    expect(verified.bank.verifiedBy).toBe(ADMIN_USER.id);
    expect(verified.steps.bank_verified).toBe(true);
    const changed = await k.onboarding.putBank(
      ADMIN_USER,
      id,
      { holderName: 'Shri Test Temple Trust', ifsc: 'SBIN0000123', accountNumber: '11112222333' },
      META,
    );
    expect(changed.steps.bank_verified).toBe(false);
    expect(changed.bank.last4).toBe('2333');
  });

  it('records the video verification with who and when', async () => {
    const { k, id, video } = await setup();
    const v = await video();
    expect(v.video).toMatchObject({ verifiedBy: ADMIN_USER.id });
    expect(v.video.notes).toContain('trustees');
    expect(v.steps.video_verified).toBe(true);
    expect(k.temples.audits.map((a) => a.action)).toContain('temples.video.verify');
    expect(id).toBeTruthy();
  });
});

describe('temples admin: Razorpay Route linked account', () => {
  it('needs the document and a VERIFIED bank first (409 TEMPLE_NOT_READY lists what is missing)', async () => {
    const { k, id, doc, bank } = await setup();
    try {
      await k.linked.create(ADMIN_USER, id, linkedBody, META);
      expect.unreachable();
    } catch (err) {
      const r = (
        err as { getResponse(): { code: string; details: { missing: string[] } } }
      ).getResponse();
      expect(r.code).toBe('TEMPLE_NOT_READY');
      expect(r.details.missing).toEqual(['trust_document', 'bank_verified']);
    }
    await doc();
    await bank();
    expect(await code(k.linked.create(ADMIN_USER, id, linkedBody, META))).toBe('TEMPLE_NOT_READY');
    expect(k.route.calls).toEqual([]);
  });

  it('walks account -> stakeholder -> product -> settlement, hands the plain account number ONLY to the provider, never stores or returns it', async () => {
    const { k, id, doc, bank } = await setup();
    await doc();
    await bank();
    await k.onboarding.verifyBank(ADMIN_USER, id, META);
    const seen: { accountNumber: string; ifsc: string; beneficiaryName: string }[] = [];
    const orig = k.route.updateSettlement.bind(k.route);
    k.route.updateSettlement = (a, p, input) => {
      seen.push(input);
      return orig(a, p, input);
    };
    const out = await k.linked.create(
      ADMIN_USER,
      id,
      { ...linkedBody, stakeholder: { name: 'Ramesh Pandey', email: 'r@example.org' } },
      META,
    );
    expect(k.route.calls).toEqual([
      'createLinkedAccount',
      'addStakeholder',
      'requestRouteProduct',
      'updateSettlement',
    ]);
    expect(seen).toEqual([
      {
        accountNumber: ACCOUNT_NUMBER,
        ifsc: 'HDFC0001234',
        beneficiaryName: 'Shri Test Temple Trust',
      },
    ]);
    expect(out).toMatchObject({ status: 'activated', settlementSubmitted: true });
    expect(out).toMatchObject({ providerAccountId: expect.stringMatching(/^acc_fake_/) });
    const account = [...k.route.accounts.values()][0]!;
    expect(account.input.legalBusinessName).toBe('Shri Test Temple Trust');
    expect(account.input.referenceId).toBe(id);
    expect(account.settlementLast4).toBe('6789'); // even the fake keeps no full number
    expect(JSON.stringify([out, k.temples.audits, k.temples.linked.get(id)])).not.toContain(
      ACCOUNT_NUMBER,
    );
    expect(k.temples.audits.map((a) => a.action)).toEqual(
      expect.arrayContaining([
        'temples.linked_account.create',
        'temples.linked_account.product',
        'temples.linked_account.settlement',
      ]),
    );
  });

  it('a failure half way keeps the account id; calling again RESUMES and never creates a second account', async () => {
    const { k, id, doc, bank } = await setup();
    await doc();
    await bank();
    await k.onboarding.verifyBank(ADMIN_USER, id, META);
    const orig = k.route.requestRouteProduct.bind(k.route);
    let fail = true;
    k.route.requestRouteProduct = (a) => {
      if (fail) {
        fail = false;
        return Promise.reject(
          Object.assign(new Error('boom'), {
            getResponse: () => ({ code: 'LINKED_ACCOUNT_ERROR' }),
          }),
        );
      }
      return orig(a);
    };
    await expect(k.linked.create(ADMIN_USER, id, linkedBody, META)).rejects.toThrow('boom');
    const partial = k.temples.linked.get(id)!;
    expect(partial).toMatchObject({
      status: 'created',
      providerProductId: null,
      settlementSubmittedAt: null,
    });
    await k.linked.create(ADMIN_USER, id, linkedBody, META);
    expect(k.route.accounts.size).toBe(1);
    expect(k.route.calls.filter((c) => c === 'createLinkedAccount')).toHaveLength(1);
    expect(k.temples.linked.get(id)).toMatchObject({
      status: 'activated',
      providerAccountId: partial.providerAccountId,
    });
    // and a third call is a pure no-op
    const before = k.route.calls.length;
    await k.linked.create(ADMIN_USER, id, linkedBody, META);
    expect(k.route.calls.length).toBe(before);
  });

  it('a changed bank account is re-sent to the provider on the next call (settlement marked not submitted)', async () => {
    const { k, id, doc, bank } = await setup();
    await doc();
    await bank();
    await k.onboarding.verifyBank(ADMIN_USER, id, META);
    await k.linked.create(ADMIN_USER, id, linkedBody, META);
    await k.onboarding.putBank(
      ADMIN_USER,
      id,
      { holderName: 'Shri Test Temple Trust', ifsc: 'SBIN0000123', accountNumber: '99998888777' },
      META,
    );
    expect(k.temples.linked.get(id)!.settlementSubmittedAt).toBeNull();
    expect(await code(k.linked.create(ADMIN_USER, id, linkedBody, META))).toBe('TEMPLE_NOT_READY'); // verify again first
    await k.onboarding.verifyBank(ADMIN_USER, id, META);
    await k.linked.create(ADMIN_USER, id, linkedBody, META);
    expect([...k.route.accounts.values()][0]!.settlementLast4).toBe('8777');
    expect(k.route.calls.filter((c) => c === 'updateSettlement')).toHaveLength(2);
  });

  it('mirrors the provider status on Refresh and from product.route.* / account.* webhooks', async () => {
    const { k, id, doc, bank } = await setup();
    await doc();
    await bank();
    await k.onboarding.verifyBank(ADMIN_USER, id, META);
    k.route.activationAfterSettlement = 'under_review';
    await k.linked.create(ADMIN_USER, id, linkedBody, META);
    expect(k.temples.linked.get(id)!.status).toBe('under_review');
    const acc = k.temples.linked.get(id)!;

    k.route.setActivation(acc.providerAccountId, 'activated');
    await k.deliver('product.route.activated', {
      merchant_product: {
        entity: {
          id: acc.providerProductId,
          merchant_id: acc.providerAccountId,
          activation_status: 'activated',
        },
      },
    });
    expect(k.temples.linked.get(id)!.status).toBe('activated');

    k.route.setActivation(acc.providerAccountId, 'needs_clarification');
    // the webhook only says "something changed": the account id may come without its acc_ prefix
    await k.deliver('product.route.needs_clarification', {
      merchant_product: {
        entity: { id: 'unknown_product', merchant_id: acc.providerAccountId.replace(/^acc_/, '') },
      },
    });
    expect(k.temples.linked.get(id)!.status).toBe('needs_clarification');

    k.route.setActivation(acc.providerAccountId, 'activated', 'suspended');
    const refreshed = await k.linked.refresh(ADMIN_USER, id, META);
    expect(refreshed.status).toBe('suspended');
    expect(k.temples.audits.map((a) => a.action)).toContain('temples.linked_account.refresh');

    // an event for an account that is not ours is acknowledged, not retried
    const { eventId } = await k.deliver('account.activated', {
      account: { entity: { id: 'acc_NOT_OURS', status: 'activated' } },
    });
    expect(k.repo.webhookEvents.get(eventId)!.processedAt).not.toBeNull();
    expect(
      await code(k.linked.refresh(ADMIN_USER, '00000000-0000-4000-8000-000000000000', META)),
    ).toBe('TEMPLE_NOT_FOUND');
  });
});

describe('temples admin: activation and suspension', () => {
  async function fullyOnboarded() {
    const s = await setup();
    await s.doc();
    await s.bank();
    await s.k.onboarding.verifyBank(ADMIN_USER, s.id, META);
    return s;
  }

  it('activates only when EVERY step is done; the temple then becomes bookable, and suspension undoes it at once', async () => {
    const { k, id, video } = await fullyOnboarded();
    expect(await code(k.templesAdmin.activate(ADMIN_USER, id, META))).toBe('TEMPLE_NOT_READY');
    await k.linked.create(ADMIN_USER, id, linkedBody, META);
    try {
      await k.templesAdmin.activate(ADMIN_USER, id, META);
      expect.unreachable();
    } catch (err) {
      const r = (err as { getResponse(): { details: { missing: string[] } } }).getResponse();
      expect(r.details.missing).toEqual(['video_verified']);
    }
    await video();
    expect(await k.templesPublic.list({ limit: 20 })).toMatchObject({ items: [] });

    const active = await k.templesAdmin.activate(ADMIN_USER, id, META);
    expect(active.status).toBe('active');
    expect(active.onboarding.activatedBy).toBe(ADMIN_USER.id);
    expect((await k.templesPublic.list({ limit: 20 })).items.map((t) => t.slug)).toEqual([
      'shri-test-temple',
    ]);

    const suspended = await k.templesAdmin.suspend(
      ADMIN_USER,
      id,
      { reason: 'under review' },
      META,
    );
    expect(suspended.status).toBe('suspended');
    expect((await k.templesPublic.list({ limit: 20 })).items).toEqual([]);
    expect(k.temples.audits.map((a) => a.action)).toEqual(
      expect.arrayContaining(['temples.activate', 'temples.suspend']),
    );
    // the provider suspending the linked account removes it from the directory even while the temple stays active
    await k.templesAdmin.activate(ADMIN_USER, id, META);
    expect((await k.templesPublic.list({ limit: 20 })).items).toHaveLength(1);
    k.temples.linked.get(id)!.status = 'suspended';
    expect((await k.templesPublic.list({ limit: 20 })).items).toEqual([]);
  });

  it('every admin write is audited with the acting admin, and no audit row holds a secret', async () => {
    const { k, video } = await fullyOnboarded();
    await video();
    expect(k.temples.audits.length).toBeGreaterThanOrEqual(5);
    expect(
      k.temples.audits.every(
        (a) => a.actorId === ADMIN_USER.id && a.requestId === META.requestId && a.ip === META.ip,
      ),
    ).toBe(true);
  });
});
