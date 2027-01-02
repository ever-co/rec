/** The full days a person has to read the new Terms. The day they first saw the notice comes on top. */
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

/** In full, as the published documents write it: the two are compared as they are. */
const VERSION_FORMAT = /^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){2}$/;

type Environment = Record<string, string | undefined>;

/** A calendar day (midnight UTC), or a moment that states its time zone; null for anything else. */
function parseMoment(value: string): Date | null {
  const isDay = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const isMoment =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(
      value,
    );
  if (!isDay && !isMoment) return null;

  // `2027-02-31` must not silently become 3 March.
  const day = value.slice(0, 10);
  const midnight = new Date(day);
  if (Number.isNaN(midnight.getTime())) return null;
  if (midnight.toISOString().slice(0, 10) !== day) return null;

  const moment = new Date(value);
  if (Number.isNaN(moment.getTime())) return null;
  return moment;
}

function isWebAddress(value: string): boolean {
  // `https:example.com` parses too, but a browser reads it as a path of the portal.
  return /^https?:\/\//i.test(value) && URL.canParse(value);
}

const read = (env: Environment, name: string): string =>
  env[name]?.trim() ?? '';

/** The settings of the notice, and the names of those that keep it off although another one is set. */
export function readTermsNoticeSettings(env: Environment = process.env): {
  config: TermsNoticeConfig | null;
  invalid: string[];
} {
  const version = read(env, VERSION);
  const date = read(env, DATE);
  const url = read(env, URL_SETTING);

  if (!version && !date && !url) return { config: null, invalid: [] };

  const publishedAt = parseMoment(date);
  const invalid: string[] = [];
  if (!VERSION_FORMAT.test(version)) invalid.push(VERSION);
  if (!publishedAt) invalid.push(DATE);
  if (!isWebAddress(url)) invalid.push(URL_SETTING);

  if (invalid.length) return { config: null, invalid };
  return { config: { version, publishedAt, url }, invalid: [] };
}

/**
 * The version the operator names, whatever the other two settings say: a date that has not come, or is mistyped, must
 * not cost people their 30 days. Null when no valid version is set.
 */
export function namedTermsVersion(
  env: Environment = process.env,
): string | null {
  const version = read(env, VERSION);
  return VERSION_FORMAT.test(version) ? version : null;
}

/** What is announced right now: null while the notice is off or its date has not come. */
export function announcedTerms(now = new Date()): TermsNoticeConfig | null {
  const { config } = readTermsNoticeSettings();
  if (!config || config.publishedAt > now) return null;
  return config;
}
