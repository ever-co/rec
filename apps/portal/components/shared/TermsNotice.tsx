import { FC, useCallback, useEffect, useRef, useState } from 'react';
import { RootStateOrAny, useSelector } from 'react-redux';
import { useTranslation } from 'react-i18next';
import useSWR, { useSWRConfig } from 'swr';
import { ITermsNotice } from 'app/interfaces/ITermsAcceptance';
import {
  answerTermsNoticeAPI,
  getTermsNoticeAPI,
  markTermsNoticeShownAPI,
} from 'app/services/api/auth';
import { Button } from 'components/ui/button';
import { useTermsAnnounced } from 'hooks/useTermsAnnounced';
import { activeLanguage } from 'i18n/direction';

/** The share of the title that has to be on the screen for the notice to count as shown. */
const SHOWN_RATIO = 0.5;

const ONE_HOUR_MS = 60 * 60 * 1000;

interface ITermsNoticeBandProps {
  notice: ITermsNotice;
  onChange: (notice: ITermsNotice | null) => void;
}

const TermsNoticeBand: FC<ITermsNoticeBandProps> = ({ notice, onChange }) => {
  const { t, i18n } = useTranslation();
  const [state, setState] = useState<'idle' | 'saving' | 'failed'>('idle');
  const title = useRef<HTMLHeadingElement>(null);
  const { version, url, appliesFrom } = notice;
  const isNew = notice.firstShownAt === null;

  useEffect(() => {
    if (!title.current || !isNew) return;

    let isGone = false;
    // The browser reports nothing for a tab in the background, so a notice nobody could see does not count.
    const observer = new IntersectionObserver(
      (entries) => {
        const isOnScreen = entries.some(
          (entry) => entry.intersectionRatio >= SHOWN_RATIO,
        );
        if (!isOnScreen) return;
        observer.disconnect();
        // The 30 days start now, so the API answers the day that counts.
        // If this is lost, the next page that shows the notice reports it again.
        markTermsNoticeShownAPI(version)
          .then((shown) => {
            // A late answer must not bring back a notice that was put off or accepted.
            if (!isGone) onChange(shown);
          })
          .catch(() => undefined);
      },
      { threshold: SHOWN_RATIO },
    );
    observer.observe(title.current);
    return () => {
      isGone = true;
      observer.disconnect();
    };
  }, [isNew, version, onChange]);

  const accept = async () => {
    if (state === 'saving') return;
    setState('saving');
    try {
      await answerTermsNoticeAPI('accept', version);
      onChange(null);
    } catch {
      setState('failed');
    }
  };

  const later = () => {
    onChange(null);
    answerTermsNoticeAPI('later', version).catch(() => undefined);
  };

  // The new Terms apply from midnight UTC: in the reader's own time zone it could name the day before.
  const date = new Intl.DateTimeFormat(activeLanguage(i18n), {
    dateStyle: 'long',
    timeZone: 'UTC',
  }).format(new Date(appliesFrom));
  const isSaving = state === 'saving';
  let acceptLabel: 'accept' | 'accepting' = 'accept';
  if (isSaving) acceptLabel = 'accepting';

  return (
    <section
      aria-labelledby="terms-notice-title"
      data-testid="terms-notice"
      className="tw-flex tw-flex-col tw-gap-3 tw-border-0 tw-border-b tw-border-solid tw-border-border tw-bg-card tw-px-4 tw-py-3 md:tw-px-6 lg:tw-flex-row lg:tw-items-center lg:tw-justify-between lg:tw-gap-6"
    >
      <div className="tw-min-w-0 tw-text-sm tw-leading-5">
        <h2
          ref={title}
          id="terms-notice-title"
          className="tw-m-0 tw-text-sm tw-font-medium tw-leading-5 tw-text-foreground"
        >
          {t('page.termsNotice.title')}
        </h2>
        <p className="tw-m-0 tw-text-muted-foreground">
          {t('page.termsNotice.inForce', { date })}{' '}
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="tw-text-brand-text tw-underline tw-underline-offset-4"
          >
            {t('page.termsNotice.read')}
          </a>
        </p>
        {state === 'failed' && (
          <p
            data-testid="terms-notice-failed"
            className="tw-m-0 tw-text-destructive-text"
          >
            {t('page.termsNotice.failed')}
          </p>
        )}
      </div>
      <div className="tw-flex tw-shrink-0 tw-items-center tw-gap-2">
        <Button
          size="sm"
          data-testid="terms-notice-accept"
          aria-disabled={isSaving}
          onClick={accept}
        >
          {t(`page.termsNotice.${acceptLabel}`)}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          data-testid="terms-notice-later"
          onClick={later}
        >
          {t('page.termsNotice.later')}
        </Button>
      </div>
    </section>
  );
};

/**
 * The buttons of the notice go away with it, and the browser then starts again at the top of the page. This keeps the
 * focus where the notice was, right before the page, unless the person has moved on to something else.
 */
const keepFocusAt = (region: HTMLElement | null) => {
  const isElsewhere = document.activeElement !== document.body;
  if (isElsewhere) return;
  region?.focus({ preventScroll: true });
};

const noticeKey = (userId: string | undefined) => ['terms-notice', userId];

/**
 * Tells an account about new Terms of Service, above the page, with a link and a button to accept them.
 *
 * It blocks nothing. The API decides whether there is a notice, and keeps when it was first shown, put off or
 * accepted. While it loads, and when it cannot be read, nothing is shown.
 */
const TermsNotice: FC = () => {
  const userId: string | undefined = useSelector(
    (state: RootStateOrAny) => state.auth?.user?.id,
  );
  const region = useRef<HTMLDivElement>(null);
  const { isAnnounced } = useTermsAnnounced(userId);
  // Every page mounts its own layout: the cache keeps the notice in place from one page to the next. After an hour
  // the next page, or coming back to the tab, asks again: "Later" is over after a few days, and the person may have
  // answered on another device.
  const { data: notice } = useSWR(
    isAnnounced ? noticeKey(userId) : null,
    () => getTermsNoticeAPI(),
    { dedupingInterval: ONE_HOUR_MS, shouldRetryOnError: false },
  );
  const { mutate } = useSWRConfig();
  // An answer can come after somebody else signed in: it belongs to the person whose notice it was.
  const setNotice = useCallback(
    (next: ITermsNotice | null) => {
      mutate(noticeKey(userId), next, false);
    },
    [mutate, userId],
  );

  const shownTo = useRef<string>();
  useEffect(() => {
    const isGone = !notice && !!userId && shownTo.current === userId;
    shownTo.current = notice ? userId : undefined;
    if (isGone) keepFocusAt(region.current);
  }, [notice, userId]);

  // Always in the page, so that a screen reader hears the notice, or an error, when it appears.
  return (
    <div
      ref={region}
      tabIndex={-1}
      aria-live="polite"
      className="tw-shrink-0 tw-outline-none"
    >
      {notice && (
        <TermsNoticeBand key={userId} notice={notice} onChange={setNotice} />
      )}
    </div>
  );
};

export default TermsNotice;
