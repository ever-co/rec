/**
 * The notice about new Terms: who sees it, what is stored, and from when the new Terms apply.
 *
 * The acceptance records go to the package's in-memory adapter, as in terms-acceptance.reaccept.spec.ts. The
 * notices go to a small Firestore stand-in with the calls the service makes.
 */
jest.mock('terms-acceptance/firebase', () => {
  const { MemoryAcceptanceAdapter: Memory } =
    jest.requireActual('terms-acceptance');
  return {
    FirebaseAcceptanceAdapter: jest.fn().mockImplementation(() => new Memory()),
  };
});

import { BadRequestException, Logger } from '@nestjs/common';
import { buildRecord } from 'terms-acceptance';
import { FirebaseAcceptanceAdapter } from 'terms-acceptance/firebase';
import { TermsAcceptanceService } from './terms-acceptance.service';
import {
  TERMS_NOTICES_COLLECTION,
  TermsNoticeService,
} from './terms-notice.service';

const UID = 'uid-1';
const DAY = 24 * 60 * 60 * 1000;
const START = new Date('2030-01-31T09:00:00.000Z');
const BEFORE_THE_NEW_TERMS = new Date('2030-01-30T23:59:59.999Z');
const NEW_VERSION = '99.0.0';

class FakeFirestore {
  readonly rows = new Map<string, any>();

  collection(name: string) {
    return {
      doc: (id: string) => {
        const key = `${name}/${id}`;
        return { key, get: async () => ({ data: () => this.rows.get(key) }) };
      },
    };
  }

  /** Like Firestore: runs the work again when a document it read was written in the meantime. */
  async runTransaction(work: (transaction: any) => Promise<any>): Promise<any> {
    const read = new Map<string, any>();
    const written = new Map<string, any>();
    const result = await work({
      get: (document: any) => {
        read.set(document.key, this.rows.get(document.key));
        return document.get();
      },
      set: (document: any, row: any) => written.set(document.key, row),
    });

    const isStale = [...read].some(([key, row]) => this.rows.get(key) !== row);
    if (isStale) return this.runTransaction(work);
    written.forEach((row, key) => this.rows.set(key, row));
    return result;
  }
}

const settings = (overrides: Record<string, string> = {}) =>
  Object.assign(process.env, {
    TERMS_UPDATE_NOTICE_VERSION: NEW_VERSION,
    TERMS_UPDATE_NOTICE_DATE: '2030-01-31',
    TERMS_UPDATE_NOTICE_URL: 'https://example.com/terms',
    ...overrides,
  });

const newServices = () => {
  const firestore = new FakeFirestore();
  const app = { firestore: () => firestore } as any;
  const acceptance = new TermsAcceptanceService(app);
  const notice = new TermsNoticeService(app, acceptance);
  const { results } = (FirebaseAcceptanceAdapter as unknown as jest.Mock).mock;
  const adapter = results[results.length - 1].value;
  return { acceptance, adapter, firestore, notice };
};

type Services = ReturnType<typeof newServices>;

/** An account as sign-up leaves it: it accepted the documents that were required then. */
const signUp = async (
  { acceptance }: Services,
  { uid = UID, at = BEFORE_THE_NEW_TERMS } = {},
) => {
  const now = Date.now();
  jest.setSystemTime(at);
  const documents = acceptance.getRequiredDocuments('en');
  await acceptance.recordAtSignUp(uid, documents, {}, 'email');
  jest.setSystemTime(now);
};

const publishedTerms = ({ acceptance }: Services) =>
  acceptance
    .getRequiredDocuments('en')
    .find((doc) => doc.documentId === 'tos:ever-rec');

/** An account that accepted an older version of the Terms than the corpus publishes, and the other documents. */
const signUpWithOlderTerms = async (services: Services, version: string) => {
  for (const doc of services.acceptance.getRequiredDocuments('en')) {
    const isTerms = doc.documentId === 'tos:ever-rec';
    await services.adapter.put(
      buildRecord(
        {
          documentId: doc.documentId,
          version: isTerms ? version : doc.version,
          sha256: doc.sha256,
          locale: 'en',
          subjectId: UID,
          method: 'signup-checkbox',
        },
        { now: () => BEFORE_THE_NEW_TERMS },
      ),
    );
  }
};

const passDays = (days: number) => jest.setSystemTime(Date.now() + days * DAY);

describe('TermsNoticeService', () => {
  const environment = { ...process.env };

  beforeEach(() => {
    jest.useFakeTimers({ now: START, doNotFake: ['nextTick', 'setImmediate'] });
    settings();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    process.env = { ...environment };
  });

  it('shows nothing and reads nothing when the settings are not set', async () => {
    settings({
      TERMS_UPDATE_NOTICE_VERSION: '',
      TERMS_UPDATE_NOTICE_DATE: '',
      TERMS_UPDATE_NOTICE_URL: '',
    });
    const services = newServices();
    const read = jest.spyOn(services.firestore, 'collection');
    await signUp(services);

    expect(await services.notice.pending(UID)).toBeNull();
    expect(read).not.toHaveBeenCalled();
    await expect(
      services.notice.markShown(UID, NEW_VERSION),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(services.firestore.rows.size).toBe(0);
  });

  it('warns about the setting that keeps the notice off', () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    settings({ TERMS_UPDATE_NOTICE_URL: 'example.com' });

    newServices();

    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('TERMS_UPDATE_NOTICE_URL'),
    );
  });

  it('shows nothing before the new Terms are published', async () => {
    settings({ TERMS_UPDATE_NOTICE_DATE: '2030-02-01' });
    const services = newServices();
    await signUp(services);

    expect(await services.notice.pending(UID)).toBeNull();

    passDays(1);
    expect(await services.notice.pending(UID)).not.toBeNull();
  });

  it('shows the notice to an account with earlier Terms, and reading it starts nothing', async () => {
    const services = newServices();
    await signUp(services);

    expect(await services.notice.pending(UID)).toEqual({
      version: NEW_VERSION,
      url: 'https://example.com/terms',
      firstShownAt: null,
      appliesFrom: '2030-03-03T00:00:00.000Z',
    });
    expect(services.firestore.rows.size).toBe(0);
  });

  it('counts from the first time the notice was on the screen', async () => {
    const services = newServices();
    await signUp(services);

    passDays(10);
    const first = await services.notice.markShown(UID, NEW_VERSION);
    passDays(5);
    const second = await services.notice.markShown(UID, NEW_VERSION);

    expect(first).toMatchObject({
      firstShownAt: '2030-02-10T09:00:00.000Z',
      appliesFrom: '2030-03-13T00:00:00.000Z',
    });
    expect(second).toEqual(first);
    expect(await services.notice.pending(UID)).toEqual(first);
  });

  it('hides the notice for three days on "Later", and keeps the first date', async () => {
    const services = newServices();
    await signUp(services);
    await services.notice.markShown(UID, NEW_VERSION);

    expect(await services.notice.hide(UID, NEW_VERSION)).toEqual({
      hiddenUntil: '2030-02-03T09:00:00.000Z',
    });
    expect(await services.notice.pending(UID)).toBeNull();

    passDays(3);
    expect(await services.notice.pending(UID)).toMatchObject({
      firstShownAt: START.toISOString(),
      appliesFrom: '2030-03-03T00:00:00.000Z',
    });
  });

  it.each([
    '2030-01-31T00:00:00.000Z',
    '2030-01-31T20:00:00.000Z',
    '2030-01-31T23:59:59.999Z',
  ])('leaves 30 full days to a person who saw it at %s', async (firstShown) => {
    const services = newServices();
    await signUp(services);
    jest.setSystemTime(new Date(firstShown));
    await services.notice.markShown(UID, NEW_VERSION);

    jest.setSystemTime(new Date('2030-03-02T23:59:59.999Z'));
    expect(await services.notice.pending(UID)).toMatchObject({
      appliesFrom: '2030-03-03T00:00:00.000Z',
    });
    jest.setSystemTime(new Date('2030-03-03T00:00:00.000Z'));
    expect(await services.notice.pending(UID)).toBeNull();
  });

  it('stores who accepted which version and when, once', async () => {
    const services = newServices();
    await signUp(services);
    await services.notice.markShown(UID, NEW_VERSION);

    passDays(2);
    const first = await services.notice.accept(UID, NEW_VERSION, {});
    passDays(1);
    const second = await services.notice.accept(UID, NEW_VERSION, {});

    expect(first).toEqual({ acceptedAt: '2030-02-02T09:00:00.000Z' });
    expect(second).toEqual(first);
    expect([...services.firestore.rows.entries()]).toEqual([
      [
        expect.stringMatching(
          new RegExp(`^${TERMS_NOTICES_COLLECTION}/[0-9a-f]{40}$`),
        ),
        {
          userId: UID,
          version: NEW_VERSION,
          url: 'https://example.com/terms',
          firstShownAt: START.toISOString(),
          acceptedAt: '2030-02-02T09:00:00.000Z',
          hiddenUntil: null,
        },
      ],
    ]);
    expect(await services.notice.pending(UID)).toBeNull();
  });

  it('loses nothing when two devices answer at the same moment', async () => {
    const services = newServices();
    await signUp(services);

    await Promise.all([
      services.notice.markShown(UID, NEW_VERSION),
      services.notice.hide(UID, NEW_VERSION),
      services.notice.accept(UID, NEW_VERSION, {}),
    ]);

    expect([...services.firestore.rows.values()]).toEqual([
      expect.objectContaining({
        firstShownAt: START.toISOString(),
        acceptedAt: START.toISOString(),
        hiddenUntil: '2030-02-03T09:00:00.000Z',
      }),
    ]);
  });

  it('keeps one person apart from another', async () => {
    const services = newServices();
    await signUp(services);
    await signUp(services, { uid: 'uid-2' });
    await services.notice.accept(UID, NEW_VERSION, {});

    expect(await services.notice.pending('uid-2')).not.toBeNull();
  });

  it('refuses a version that is not the announced one', async () => {
    const services = newServices();

    await expect(
      services.notice.accept(UID, '98.0.0', {}),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(services.firestore.rows.size).toBe(0);
  });

  it('shows nothing to an account that signed up with the new Terms', async () => {
    const services = newServices();
    settings({ TERMS_UPDATE_NOTICE_VERSION: publishedTerms(services).version });
    await signUp(services);

    expect(await services.notice.pending(UID)).toBeNull();
  });

  it('shows nothing to an account that signed up once the new Terms were published', async () => {
    const services = newServices();
    await signUp(services, { at: new Date('2030-01-31T00:00:00.000Z') });
    passDays(14);

    expect(await services.notice.pending(UID)).toBeNull();
  });

  it('shows the notice to an older account that accepted the earlier Terms only now', async () => {
    const services = newServices();
    await services.acceptance.reaccept(
      UID,
      services.acceptance.getRequiredDocuments('en'),
      {},
    );

    expect(await services.notice.pending(UID)).not.toBeNull();
  });

  it('waits while the blocking dialog asks for documents', async () => {
    const services = newServices();

    expect(await services.notice.pending(UID)).toBeNull();
  });

  it('is named in the status of the account only while it is announced', async () => {
    const services = newServices();
    await signUp(services);

    expect(await services.acceptance.status(UID)).toMatchObject({
      announced: true,
    });
    settings({ TERMS_UPDATE_NOTICE_DATE: '2030-02-01' });
    expect(await services.acceptance.status(UID)).not.toHaveProperty(
      'announced',
    );
  });

  describe('when the published corpus holds the new version', () => {
    const METHOD = 'terms-notice';

    it('puts the acceptance next to those of the sign-up, with the digest of the text', async () => {
      const services = newServices();
      const terms = publishedTerms(services);
      settings({ TERMS_UPDATE_NOTICE_VERSION: terms.version });
      await signUpWithOlderTerms(services, '0.9.0');

      await services.notice.accept(UID, terms.version, { userAgent: 'jest' });
      await services.notice.accept(UID, terms.version, { userAgent: 'jest' });

      const accepted = (await services.acceptance.history(UID)).filter(
        ({ method }) => method === METHOD,
      );
      expect(accepted).toHaveLength(1);
      expect(accepted[0]).toMatchObject({
        documentId: 'tos:ever-rec',
        version: terms.version,
        sha256: terms.sha256,
        userAgent: 'jest',
      });
    });

    it('keeps the notice when that record cannot be written', async () => {
      const services = newServices();
      const terms = publishedTerms(services);
      settings({ TERMS_UPDATE_NOTICE_VERSION: terms.version });
      await signUpWithOlderTerms(services, '0.9.0');
      jest
        .spyOn(services.acceptance, 'record')
        .mockRejectedValueOnce(new Error('unavailable'));

      await expect(
        services.notice.accept(UID, terms.version, {}),
      ).rejects.toThrow('unavailable');
      expect(await services.notice.pending(UID)).not.toBeNull();
    });

    it('does not block the app for a material version while the notice announces it', async () => {
      const services = newServices();
      const terms = publishedTerms(services);
      await signUpWithOlderTerms(services, '0.9.0');

      const unannounced = await services.acceptance.status(UID);
      expect(unannounced.blocking.map(({ reason }) => reason)).toEqual([
        'material-change',
      ]);

      settings({ TERMS_UPDATE_NOTICE_VERSION: terms.version });
      const announced = await services.acceptance.status(UID);
      expect(announced.satisfied).toBe(true);
      expect(announced.blocking).toEqual([]);
      expect(announced.notices).toMatchObject([
        { documentId: 'tos:ever-rec', blocking: false },
      ]);
    });

    it.each([
      ['has not reached its date', { TERMS_UPDATE_NOTICE_DATE: '2030-02-04' }],
      ['has a mistyped date', { TERMS_UPDATE_NOTICE_DATE: '2030-1-31' }],
      ['has no address', { TERMS_UPDATE_NOTICE_URL: '' }],
    ])('does not block the app while the notice %s', async (_case, setting) => {
      const services = newServices();
      await signUpWithOlderTerms(services, '0.9.0');
      settings({
        TERMS_UPDATE_NOTICE_VERSION: publishedTerms(services).version,
        ...setting,
      });

      const status = await services.acceptance.status(UID);

      expect(status.satisfied).toBe(true);
      expect(status.blocking).toEqual([]);
      expect(await services.notice.pending(UID)).toBeNull();
    });

    it('still blocks an account without any acceptance on file', async () => {
      const services = newServices();
      settings({
        TERMS_UPDATE_NOTICE_VERSION: publishedTerms(services).version,
      });

      const status = await services.acceptance.status(UID);

      expect(status.satisfied).toBe(false);
      expect(status.blocking.map(({ documentId }) => documentId)).toContain(
        'tos:ever-rec',
      );
    });
  });
});
