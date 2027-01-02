import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import * as admin from 'firebase-admin';
import {
  compareVersions,
  sha256Hex,
  type AcceptanceRecord,
} from 'terms-acceptance';
import { FIREBASE_ADMIN } from '../firebase/firebase.constants';
import {
  SIGN_UP_METHOD,
  TermsAcceptanceService,
} from './terms-acceptance.service';
import { TERMS_OF_SERVICE_ID } from './terms-acceptance.corpus';
import {
  TERMS_NOTICE_DAYS,
  TERMS_NOTICE_LATER_DAYS,
  TermsNoticeConfig,
  announcedTerms,
  readTermsNoticeSettings,
} from './terms-notice.config';

/** The Firestore collection of the notices. No security rule names it, so only the API reads and writes it. */
export const TERMS_NOTICES_COLLECTION = 'termsNotices';

/** What is on file about one person and one version. Every date is the server's, as an ISO string. */
interface TermsNoticeRow {
  userId: string;
  version: string;
  url: string;
  /** Written once: the days until the new Terms apply run from here. */
  firstShownAt: string;
  acceptedAt: string | null;
  hiddenUntil: string | null;
}

/** The notice as the portal shows it. */
export interface TermsNotice {
  version: string;
  url: string;
  /** Null until the portal reports that the notice was on the screen. */
  firstShownAt: string | null;
  /** When the new Terms apply to this person if they do not accept them before. */
  appliesFrom: string;
}

const addDays = (moment: string, days: number): string => {
  const date = new Date(moment);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString();
};

/** From midnight UTC, so that the day the notice names is the moment the new Terms apply, in every product. */
const termsApplyFrom = (firstShownAt: string): string => {
  const startOfDay = new Date(firstShownAt);
  startOfDay.setUTCHours(0, 0, 0, 0);
  return addDays(startOfDay.toISOString(), TERMS_NOTICE_DAYS + 1);
};

/**
 * The notice that tells an existing account about new Terms of Service.
 *
 * It blocks nothing. The new Terms apply to a person once they accept them here, or once
 * {@link TERMS_NOTICE_DAYS} full days (UTC) have passed since the day they first saw it. Off unless the three
 * `TERMS_UPDATE_NOTICE_*` settings are valid: a self-hosted installation never shows its users the Terms of
 * somebody else's service.
 */
@Injectable()
export class TermsNoticeService {
  private readonly logger = new Logger(TermsNoticeService.name);

  constructor(
    @Inject(FIREBASE_ADMIN) private readonly app: admin.app.App,
    private readonly termsAcceptanceService: TermsAcceptanceService,
  ) {
    const { invalid } = readTermsNoticeSettings();
    if (invalid.length) {
      this.logger.warn(
        `The notice about new Terms is off: ${invalid.join(', ')} is missing or not valid.`,
      );
    }
  }

  /** The notice to show this person now, or null. Reading it records nothing. */
  async pending(uid: string): Promise<TermsNotice | null> {
    const terms = announcedTerms();
    if (!terms) return null;

    const row = await this.read(uid, terms);
    if (row && this.isSettled(row)) return null;

    // The blocking dialog is open then: it asks for the documents first, and the notice comes after it.
    const status = await this.termsAcceptanceService.status(uid);
    if (status.blocking.length) return null;
    if (await this.isUnderNewTerms(uid, terms)) return null;

    return this.toNotice(terms, row);
  }

  /** Record that the notice was on the person's screen. The first time counts. */
  async markShown(uid: string, version: string): Promise<TermsNotice> {
    const terms = this.termsInVersion(version);
    const row = await this.write(uid, terms, (current) => current);
    return this.toNotice(terms, row);
  }

  /** Hide the notice for {@link TERMS_NOTICE_LATER_DAYS} days, on every device of this person. */
  async hide(uid: string, version: string): Promise<{ hiddenUntil: string }> {
    const terms = this.termsInVersion(version);
    const hiddenUntil = addDays(
      new Date().toISOString(),
      TERMS_NOTICE_LATER_DAYS,
    );
    await this.write(uid, terms, (current) => ({ ...current, hiddenUntil }));
    return { hiddenUntil };
  }

  /**
   * Record that the person accepted the new Terms. A repeated click answers the date already on file.
   *
   * When the published corpus holds this version, the acceptance also goes on file next to those of the sign-up,
   * with the digest of the text. That comes first, so a failure leaves the notice in place to try again.
   */
  async accept(
    uid: string,
    version: string,
    context: { ip?: string | null; userAgent?: string | null },
  ): Promise<{ acceptedAt: string }> {
    const terms = this.termsInVersion(version);
    await this.termsAcceptanceService.recordFromNotice(
      uid,
      terms.version,
      context,
    );

    const now = new Date().toISOString();
    const row = await this.write(uid, terms, (current) => ({
      ...current,
      acceptedAt: current.acceptedAt ?? now,
    }));
    return { acceptedAt: row.acceptedAt };
  }

  /** Accepted, put off for now, or already in force for this person. */
  private isSettled(row: TermsNoticeRow): boolean {
    const now = new Date().toISOString();
    const isHidden = row.hiddenUntil !== null && row.hiddenUntil > now;
    const isInForce = termsApplyFrom(row.firstShownAt) <= now;
    return row.acceptedAt !== null || isHidden || isInForce;
  }

  /**
   * Whether the new Terms apply to this account already: it accepted them, or a later version, or it signed up once
   * they were published. The record of a sign-up names the version of the package, which an operator who announces
   * other Terms does not publish, so for a sign-up the moment counts as well.
   */
  private async isUnderNewTerms(
    uid: string,
    { version, publishedAt }: TermsNoticeConfig,
  ): Promise<boolean> {
    const hasNewVersion = (record: AcceptanceRecord) =>
      compareVersions(record.version, version) >= 0;
    const isLaterSignUp = (record: AcceptanceRecord) =>
      record.method === SIGN_UP_METHOD &&
      new Date(record.acceptedAt) >= publishedAt;

    const records = await this.termsAcceptanceService.history(uid);
    return records
      .filter(({ documentId }) => documentId === TERMS_OF_SERVICE_ID)
      .some((record) => hasNewVersion(record) || isLaterSignUp(record));
  }

  /** The announced Terms, if they are the version the person was shown: a tab left open may hold an older one. */
  private termsInVersion(version: string): TermsNoticeConfig {
    const terms = announcedTerms();
    if (terms?.version !== version) {
      throw new BadRequestException(
        'There is no notice about this version of the Terms.',
      );
    }
    return terms;
  }

  private toNotice(
    { version, url }: TermsNoticeConfig,
    row: TermsNoticeRow | undefined,
  ): TermsNotice {
    const firstShownAt = row?.firstShownAt ?? null;
    const countsFrom = firstShownAt ?? new Date().toISOString();
    return {
      version,
      url,
      firstShownAt,
      appliesFrom: termsApplyFrom(countsFrom),
    };
  }

  private document(uid: string, { version }: TermsNoticeConfig) {
    const id = sha256Hex(`${uid} ${version}`).slice(0, 40);
    return this.app.firestore().collection(TERMS_NOTICES_COLLECTION).doc(id);
  }

  private async read(
    uid: string,
    terms: TermsNoticeConfig,
  ): Promise<TermsNoticeRow | undefined> {
    const snapshot = await this.document(uid, terms).get();
    return snapshot.data() as TermsNoticeRow | undefined;
  }

  /** In a transaction, so that two tabs cannot both be the first. */
  private write(
    uid: string,
    terms: TermsNoticeConfig,
    change: (current: TermsNoticeRow) => TermsNoticeRow,
  ): Promise<TermsNoticeRow> {
    const document = this.document(uid, terms);

    return this.app.firestore().runTransaction(async (transaction) => {
      const snapshot = await transaction.get(document);
      const stored = snapshot.data() as TermsNoticeRow | undefined;
      const current: TermsNoticeRow = stored ?? {
        userId: uid,
        version: terms.version,
        url: terms.url,
        firstShownAt: new Date().toISOString(),
        acceptedAt: null,
        hiddenUntil: null,
      };
      const next = change(current);
      if (next !== stored) transaction.set(document, next);
      return next;
    });
  }
}
