import fs from 'fs';
import path from 'path';
import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { SWRConfig } from 'swr';
import { languages } from '../i18n/constants';

// The notice about new Terms: shown above the page to an account the API names, it blocks nothing, and every
// answer (on the screen, put off, accepted) goes to the API.

const mockUser: { current: any } = { current: { id: 'uid-1' } };
jest.mock('react-redux', () => ({
  useSelector: (pick: any) => pick({ auth: { user: mockUser.current } }),
}));
const mockLanguage = { current: 'en' };
/** The strings of one locale; without them the keys are shown. */
const mockStrings: { current: Record<string, string> | null } = {
  current: null,
};
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: { date: string }) => {
      const text = mockStrings.current?.[key.replace('page.termsNotice.', '')];
      if (text) return text.replace('{{date}}', values?.date ?? '');
      return [key, values?.date].filter(Boolean).join(' ');
    },
    i18n: { language: mockLanguage.current },
  }),
}));
jest.mock('app/services/api/auth', () => ({
  getTermsNoticeAPI: jest.fn(),
  markTermsNoticeShownAPI: jest.fn(),
  answerTermsNoticeAPI: jest.fn(),
}));
jest.mock(
  '../components/containers/dashboardLayout/Sidebar/Sidebar',
  () => () => null,
);
jest.mock('components/shell/ShellContext', () => ({
  useShell: () => ({
    drawerOpen: false,
    setDrawerOpen: jest.fn(),
    drawerTriggerRef: { current: null },
  }),
}));
jest.mock('hooks/useCreateWorkspaceHandler', () => ({
  useCreateWorkspace: () => ({
    Modal: null,
    setShowCreateWorkspaceModal: jest.fn(),
  }),
}));

import {
  answerTermsNoticeAPI,
  getTermsNoticeAPI,
  markTermsNoticeShownAPI,
} from 'app/services/api/auth';
import DashboardLayout from '../components/containers/dashboardLayout/DashboardLayout';
import TermsNotice from '../components/shared/TermsNotice';

// React 18.3 exports `act`; the pinned type definitions do not declare it yet.
const act: (callback: () => void | Promise<void>) => Promise<void> = (
  React as any
).act;

const getNotice = getTermsNoticeAPI as jest.Mock;
const markShown = markTermsNoticeShownAPI as jest.Mock;
const answer = answerTermsNoticeAPI as jest.Mock;

const notice = {
  version: '2.0.0',
  url: 'https://example.com/terms',
  firstShownAt: null,
  appliesFrom: '2030-03-02T00:00:00.000Z',
};

const loadStrings = (language: string): Record<string, string> =>
  JSON.parse(
    fs.readFileSync(
      path.join(__dirname, '..', 'i18n', 'locales', `${language}.json`),
      'utf8',
    ),
  ).page.termsNotice;

let container: HTMLDivElement;
let root: Root;
let reportRatio: (ratio: number) => Promise<void>;
let timers: jest.SpyInstance;

/** With an answer in its cache, SWR decides in the next frame whether to ask again. */
const nextFrame = () =>
  act(async () => {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
/** What the status of each user said, before the notice is on the page. */
let announced: Record<string, boolean>;
const render = async (element = <TermsNotice />) => {
  const swr = { provider: () => new Map(), fallback: announced };
  await act(async () => {
    root.render(<SWRConfig value={swr}>{element}</SWRConfig>);
  });
  await nextFrame();
};
/** Every page mounts its own layout, and the notice with it. */
const openPage = (name: string) => render(<TermsNotice key={name} />);
const byTestId = (id: string) =>
  container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const click = (id: string) => act(async () => byTestId(id)?.click());

/** An answer counts for an hour: this ends the hour of the first one. */
const endHour = () => {
  const hour = timers.mock.calls.find(([, delay]) => delay === 3_600_000);
  (hour?.[0] as () => void)();
};
/** SWR looks at the focus at most every five seconds. */
const comeBackToTab = async (secondsLater: number) => {
  const time = Date.now() + secondsLater * 1000;
  const clock = jest.spyOn(Date, 'now').mockReturnValue(time);
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  clock.mockRestore();
};
/** The API takes its time to answer that the notice was shown. Returns the function that answers. */
const holdShownAnswer = () => {
  let answerShown: () => void = () => undefined;
  markShown.mockReturnValue(
    new Promise((resolve) => (answerShown = () => resolve(notice))),
  );
  return () => act(async () => answerShown());
};

beforeAll(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  jest.clearAllMocks();
  mockUser.current = { id: 'uid-1' };
  mockLanguage.current = 'en';
  mockStrings.current = null;
  announced = { 'terms-announced:uid-1': true, 'terms-announced:uid-2': true };
  getNotice.mockResolvedValue(notice);
  // First on the screen the day after it was read: the API answers the later day.
  markShown.mockResolvedValue({
    ...notice,
    firstShownAt: '2030-02-01T08:00:00.000Z',
    appliesFrom: '2030-03-03T00:00:00.000Z',
  });
  answer.mockResolvedValue(undefined);
  (globalThis as any).IntersectionObserver = class {
    constructor(callback: (entries: { intersectionRatio: number }[]) => void) {
      reportRatio = (intersectionRatio) =>
        act(async () => callback([{ intersectionRatio }]));
    }
    observe() {}
    disconnect() {
      reportRatio = async () => undefined;
    }
  };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  timers = jest.spyOn(globalThis, 'setTimeout');
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  timers.mockRestore();
});

describe('TermsNotice', () => {
  it('stands above the page, which stays there', async () => {
    const page = (
      <DashboardLayout>
        <main>My images</main>
      </DashboardLayout>
    );
    await render(page);
    const main = container.querySelector('main');
    expect(main?.textContent).toBe('My images');
    expect(byTestId('terms-notice')?.parentElement?.nextElementSibling).toBe(
      main,
    );
  });

  it('shows nothing when the API has no notice', async () => {
    getNotice.mockResolvedValue(null);
    await render();
    expect(getNotice).toHaveBeenCalledTimes(1);
    expect(container.textContent).toBe('');
  });

  it('shows nothing when the API cannot be read', async () => {
    getNotice.mockRejectedValue(new Error('404'));
    await render();
    expect(getNotice).toHaveBeenCalledTimes(1);
    expect(container.textContent).toBe('');
  });

  it('asks nothing for a visitor who is not signed in', async () => {
    mockUser.current = null;
    await render();
    expect(getNotice).not.toHaveBeenCalled();
  });

  it.each([
    ['nothing is announced', { 'terms-announced:uid-1': false }],
    ['the status is not known', {}],
  ])('asks nothing while %s', async (_case, status) => {
    announced = status;
    await render();
    expect(getNotice).not.toHaveBeenCalled();
    expect(container.textContent).toBe('');
  });

  it('names the day the new Terms apply, and links to them', async () => {
    await render();

    expect(byTestId('terms-notice')?.textContent).toContain(
      'page.termsNotice.inForce March 2, 2030',
    );
    const link = container.querySelector('a');
    expect(link?.getAttribute('href')).toBe('https://example.com/terms');
    expect(link?.textContent).toBe('page.termsNotice.read');
  });

  it('writes the day in the language on screen', async () => {
    mockLanguage.current = 'de';
    await render();
    expect(byTestId('terms-notice')?.textContent).toContain('2. März 2030');
  });

  it('reports the notice once it is on the screen, not before', async () => {
    await render();
    await reportRatio(0.1);
    expect(markShown).not.toHaveBeenCalled();

    await reportRatio(1);
    expect(markShown).toHaveBeenCalledTimes(1);
    expect(markShown).toHaveBeenCalledWith('2.0.0');
  });

  it('then names the day that counts from the first showing', async () => {
    await render();
    await reportRatio(1);
    expect(byTestId('terms-notice')?.textContent).toContain('March 3, 2030');
  });

  it('is read out when it appears', async () => {
    await render();
    const region = byTestId('terms-notice')?.parentElement;
    expect(region?.getAttribute('aria-live')).toBe('polite');
    await click('terms-notice-later');
    expect(container.contains(region as Node)).toBe(true);
  });

  it('accepts the version on screen and goes away once that is stored', async () => {
    let stored: () => void = () => undefined;
    answer.mockReturnValue(new Promise<void>((resolve) => (stored = resolve)));
    await render();

    await click('terms-notice-accept');
    await click('terms-notice-accept');
    expect(byTestId('terms-notice-accept')?.textContent).toBe(
      'page.termsNotice.accepting',
    );
    expect(answer).toHaveBeenCalledTimes(1);
    expect(answer).toHaveBeenCalledWith('accept', '2.0.0');

    await act(async () => stored());
    expect(byTestId('terms-notice')).toBeNull();
  });

  it('stays, and says so, when the acceptance was not stored', async () => {
    answer.mockRejectedValue(new Error('500'));
    await render();

    await click('terms-notice-accept');

    expect(byTestId('terms-notice-failed')?.textContent).toBe(
      'page.termsNotice.failed',
    );
    expect(byTestId('terms-notice-accept')?.textContent).toBe(
      'page.termsNotice.accept',
    );
  });

  it('goes away on "Later" and tells the API', async () => {
    await render();

    await click('terms-notice-later');

    expect(byTestId('terms-notice')).toBeNull();
    expect(answer).toHaveBeenCalledWith('later', '2.0.0');
  });

  it.each(['terms-notice-accept', 'terms-notice-later'])(
    'keeps the focus right before the page after %s',
    async (button) => {
      await render();
      const region = byTestId('terms-notice')?.parentElement;
      byTestId(button)?.focus();

      await click(button);

      expect(byTestId('terms-notice')).toBeNull();
      expect(document.activeElement).toBe(region);
    },
  );

  it('leaves the focus alone when the person moved on while it was saved', async () => {
    let stored: () => void = () => undefined;
    answer.mockReturnValue(new Promise<void>((resolve) => (stored = resolve)));
    const page = (
      <>
        <TermsNotice />
        <input data-testid="search" />
      </>
    );
    await render(page);
    await click('terms-notice-accept');
    byTestId('search')?.focus();

    await act(async () => stored());

    expect(byTestId('terms-notice')).toBeNull();
    expect(document.activeElement).toBe(byTestId('search'));
  });

  it('keeps the focus right before the page when it was answered on another device', async () => {
    await render();
    const region = byTestId('terms-notice')?.parentElement;
    byTestId('terms-notice-accept')?.focus();

    getNotice.mockResolvedValue(null);
    endHour();
    await comeBackToTab(10);

    expect(byTestId('terms-notice')).toBeNull();
    expect(document.activeElement).toBe(region);
  });

  it('stays away when the first showing is answered after "Later"', async () => {
    const answerShown = holdShownAnswer();
    await render();
    await reportRatio(1);

    await click('terms-notice-later');
    await answerShown();

    expect(byTestId('terms-notice')).toBeNull();
  });

  it('does not show one user the answer meant for another', async () => {
    const answerShown = holdShownAnswer();
    await render();
    await reportRatio(1);

    getNotice.mockResolvedValue(null);
    mockUser.current = { id: 'uid-2' };
    await render();
    await answerShown();

    expect(getNotice).toHaveBeenCalledTimes(2);
    expect(byTestId('terms-notice')).toBeNull();
  });

  it('leaves the notice of one user alone when another one accepted late', async () => {
    let stored: () => void = () => undefined;
    answer.mockReturnValue(new Promise<void>((resolve) => (stored = resolve)));
    await render();
    await click('terms-notice-accept');

    mockUser.current = { id: 'uid-2' };
    await render();
    byTestId('terms-notice-later')?.focus();
    await act(async () => stored());

    expect(byTestId('terms-notice')).not.toBeNull();
    expect(document.activeElement).toBe(byTestId('terms-notice-later'));
  });

  it('does not go back to an older version with a late answer', async () => {
    const answerShown = holdShownAnswer();
    await render();
    await reportRatio(1);

    const url = 'https://example.com/terms/3';
    getNotice.mockResolvedValue({ ...notice, version: '3.0.0', url });
    endHour();
    await comeBackToTab(10);
    await answerShown();

    expect(container.querySelector('a')?.href).toBe(url);
  });

  it('keeps the notice, and the answer, from one page to the next', async () => {
    await openPage('images');
    await reportRatio(1);
    await openPage('videos');
    await reportRatio(1);
    expect(byTestId('terms-notice')).not.toBeNull();
    expect(markShown).toHaveBeenCalledTimes(1);

    await click('terms-notice-later');
    await openPage('images');
    expect(byTestId('terms-notice')).toBeNull();
    expect(getNotice).toHaveBeenCalledTimes(1);
  });

  it('asks again on the next page once an hour has passed', async () => {
    await openPage('images');
    await click('terms-notice-later');
    endHour();

    await openPage('videos');
    expect(getNotice).toHaveBeenCalledTimes(2);
    expect(byTestId('terms-notice')).not.toBeNull();
  });

  it('asks again in an open tab that is used again after an hour', async () => {
    await render();
    await click('terms-notice-later');
    await comeBackToTab(10);
    expect(getNotice).toHaveBeenCalledTimes(1);

    endHour();
    await comeBackToTab(20);
    expect(getNotice).toHaveBeenCalledTimes(2);
    expect(byTestId('terms-notice')).not.toBeNull();
  });
});

describe.each(languages.map(({ code }) => code))(
  'the notice in locale %s',
  (code) => {
    it('has every string on the screen, with the date in the sentence', async () => {
      const { title, inForce, read, accept, accepting, later, failed } =
        loadStrings(code);
      mockLanguage.current = code;
      mockStrings.current = loadStrings(code);
      const date = new Intl.DateTimeFormat(code, {
        dateStyle: 'long',
        timeZone: 'UTC',
      }).format(new Date(notice.appliesFrom));
      let fail: () => void = () => undefined;
      answer.mockReturnValue(
        new Promise<void>((_, reject) => (fail = () => reject(new Error()))),
      );

      await render();
      const shown = [title, inForce.replace('{{date}}', date), read, accept];
      for (const text of [...shown, later]) {
        expect(text).toBeTruthy();
        expect(container.textContent).toContain(text);
      }
      expect(inForce).toContain('{{date}}');

      await click('terms-notice-accept');
      expect(byTestId('terms-notice-accept')?.textContent).toBe(accepting);
      await act(async () => fail());
      expect(byTestId('terms-notice-failed')?.textContent).toBe(failed);
      expect(failed).toBeTruthy();
    });
  },
);
