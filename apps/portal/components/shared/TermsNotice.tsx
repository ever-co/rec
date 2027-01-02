import { FC, useCallback, useEffect, useRef, useState } from 'react';
import { RootStateOrAny, useSelector } from 'react-redux';
import { useTranslation } from 'react-i18next';
import useSWR from 'swr';
import { getTermsNoticeAPI, reportTermsNoticeAPI } from 'app/services/api/auth';
import { Button } from 'components/ui/button';
import { activeLanguage } from 'i18n/direction';

/** The share of the title that has to be on the screen for the notice to count as shown. */
const SHOWN_RATIO = 0.5;

/**
 * Tells an account about new Terms of Service, above the page, with a link and a button to accept them.
 *
 * It blocks nothing. The API decides whether there is a notice, and keeps when it was first shown, put off or
 * accepted. While it loads, and when it cannot be read, nothing is shown.
 */
const TermsNotice: FC = () => {
  const { t, i18n } = useTranslation();
  const userId: string | undefined = useSelector(
    (state: RootStateOrAny) => state.auth?.user?.id,
  );
  // Every page mounts its own layout: the cache keeps the notice in place from one page to the next.
  const { data: notice, mutate } = useSWR(
    userId ? ['terms-notice', userId] : null,
    () => getTermsNoticeAPI(),
    {
      revalidateIfStale: false,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      shouldRetryOnError: false,
    },
  );
  const [state, setState] = useState<'idle' | 'saving' | 'failed'>('idle');
  const title = useRef<HTMLHeadingElement>(null);
  const version = notice?.version;
  const isNew = notice?.firstShownAt === null;

  const markReported = useCallback(() => {
    const firstShownAt = new Date().toISOString();
    mutate((current) => current && { ...current, firstShownAt }, false);
  }, [mutate]);

  useEffect(() => {
    const element = title.current;
    if (!element || !version || !isNew) return;

    // The browser reports nothing for a tab in the background, so a notice nobody could see does not count.
    const observer = new IntersectionObserver(
      (entries) => {
        const isOnScreen = entries.some(
          (entry) => entry.intersectionRatio >= SHOWN_RATIO,
        );
        if (!isOnScreen) return;
        observer.disconnect();
        // If this is lost, the next page that shows the notice reports it again.
        reportTermsNoticeAPI('shown', version)
          .then(markReported)
          .catch(() => undefined);
      },
      { threshold: SHOWN_RATIO },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [version, isNew, markReported]);

  if (!notice) return null;

  const close = () => mutate(null, false);

  const accept = async () => {
    if (state === 'saving') return;
    setState('saving');
    try {
      await reportTermsNoticeAPI('accept', notice.version);
      setState('idle');
      close();
    } catch {
      setState('failed');
    }
  };

  const later = () => {
    close();
    reportTermsNoticeAPI('later', notice.version).catch(() => undefined);
  };

  const date = new Intl.DateTimeFormat(activeLanguage(i18n), {
    dateStyle: 'long',
    timeZone: 'UTC',
  }).format(new Date(notice.appliesFrom));
  const isSaving = state === 'saving';
  const acceptLabel = isSaving ? 'accepting' : 'accept';

  return (
    <section
      aria-labelledby="terms-notice-title"
      data-testid="terms-notice"
      className="tw-flex tw-shrink-0 tw-flex-col tw-gap-3 tw-border-0 tw-border-b tw-border-solid tw-border-border tw-bg-card tw-px-4 tw-py-3 md:tw-px-6 lg:tw-flex-row lg:tw-items-center lg:tw-justify-between lg:tw-gap-6"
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
            href={notice.url}
            target="_blank"
            rel="noopener noreferrer"
            className="tw-text-brand-text tw-underline tw-underline-offset-4"
          >
            {t('page.termsNotice.read')}
          </a>
        </p>
        {/* Always in the page, so that a screen reader hears the message when it appears. */}
        <p
          role="status"
          className="tw-m-0 tw-text-destructive-text empty:tw-hidden"
        >
          {state === 'failed' && t('page.termsNotice.failed')}
        </p>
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

export default TermsNotice;
