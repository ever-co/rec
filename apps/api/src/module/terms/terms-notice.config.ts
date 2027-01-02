import { parseVersion } from 'terms-acceptance';

/** How many days after a person first saw the notice the new Terms apply to them. */
export const TERMS_NOTICE_DAYS = 30;

/** How many days "Later" hides the notice. */
export const TERMS_NOTICE_LATER_DAYS = 3;

/** The new Terms of Service this installation announces to the accounts it already has. */
export interface TermsNoticeConfig {
  version: string;
  /** From this moment on the notice is shown. */
  publishedAt: Date;
  /** Where the new Terms can be read. */
  url: string;
}

const VERSION = 'TERMS_UPDATE_NOTICE_VERSION';
const DATE = 'TERMS_UPDATE_NOTICE_DATE';
const URL_SETTING = 'TERMS_UPDATE_NOTICE_URL';

type Environment = Record<string, string | undefined>;

/** A calendar day (midnight UTC), or a moment that states its time zone; null for anything else. */
function parseMoment(value: string): Date | null {
  const isDay = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const isMoment =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(
      value,
    );
  if (!isDay && !isMoment) return null;

  const moment = new Date(value);
  if (Number.isNaN(moment.getTime())) return null;
  // `2027-02-31` must not silently become 3 March.
  if (isDay && moment.toISOString().slice(0, 10) !== value) return null;
  return moment;
}

function isWebAddress(value: string): boolean {
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

/** The settings of the notice, and the names of those that keep it off although another one is set. */
export function readTermsNoticeSettings(env: Environment = process.env): {
  config: TermsNoticeConfig | null;
  invalid: string[];
} {
  const version = env[VERSION]?.trim() ?? '';
  const date = env[DATE]?.trim() ?? '';
  const url = env[URL_SETTING]?.trim() ?? '';

  if (!version && !date && !url) return { config: null, invalid: [] };

  const publishedAt = parseMoment(date);
  const invalid: string[] = [];
  if (!parseVersion(version)) invalid.push(VERSION);
  if (!publishedAt) invalid.push(DATE);
  if (!isWebAddress(url)) invalid.push(URL_SETTING);

  if (invalid.length) return { config: null, invalid };
  return { config: { version, publishedAt, url }, invalid: [] };
}

/** What is announced right now: null while the notice is off or its date has not come. */
export function announcedTerms(now = new Date()): TermsNoticeConfig | null {
  const { config } = readTermsNoticeSettings();
  if (!config || config.publishedAt > now) return null;
  return config;
}
