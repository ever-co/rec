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
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: { date: string }) =>
      values ? `${key} ${values.date}` : key,
    i18n: { language: mockLanguage.current },
  }),
}));
jest.mock('app/services/api/auth', () => ({
  getTermsNoticeAPI: jest.fn(),
  reportTermsNoticeAPI: jest.fn(),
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

import { getTermsNoticeAPI, reportTermsNoticeAPI } from 'app/services/api/auth';
import DashboardLayout from '../components/containers/dashboardLayout/DashboardLayout';
import TermsNotice from '../components/shared/TermsNotice';

// React 18.3 exports `act`; the pinned type definitions do not declare it yet.
const act: (callback: () => void | Promise<void>) => Promise<void> = (
  React as any
).act;

const getNotice = getTermsNoticeAPI as jest.Mock;
const report = reportTermsNoticeAPI as jest.Mock;

const notice = {
  version: '2.0.0',
  url: 'https://example.com/terms',
  firstShownAt: null,
  appliesFrom: '2030-03-02T23:30:00.000Z',
};

let container: HTMLDivElement;
let root: Root;
let reportRatio: (ratio: number) => Promise<void>;

const render = async (cache = new Map(), element = <TermsNotice />) => {
  await act(async () => {
    root.render(
      <SWRConfig value={{ provider: () => cache }}>{element}</SWRConfig>,
    );
  });
  await act(async () => undefined);
};
const byTestId = (id: string) =>
  container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const click = (id: string) => act(async () => byTestId(id)?.click());

beforeAll(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  jest.clearAllMocks();
  mockUser.current = { id: 'uid-1' };
  mockLanguage.current = 'en';
  getNotice.mockResolvedValue(notice);
  report.mockResolvedValue(undefined);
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
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('TermsNotice', () => {
  it('stands above the page, which stays there', async () => {
    const page = (
      <DashboardLayout>
        <main>My images</main>
      </DashboardLayout>
    );
    await render(new Map(), page);
    const main = container.querySelector('main');
    expect(main?.textContent).toBe('My images');
    expect(byTestId('terms-notice')?.nextElementSibling).toBe(main);
  });

  it('shows nothing when the API has no notice, or cannot be read', async () => {
    getNotice.mockResolvedValue(null);
    await render();
    expect(container.innerHTML).toBe('');

    getNotice.mockRejectedValue(new Error('404'));
    await render();
    expect(container.innerHTML).toBe('');
  });

  it('asks nothing for a visitor who is not signed in', async () => {
    mockUser.current = null;
    await render();
    expect(getNotice).not.toHaveBeenCalled();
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
    expect(report).not.toHaveBeenCalled();

    await reportRatio(1);
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith('shown', '2.0.0');
  });

  it('accepts the version on screen and goes away once that is stored', async () => {
    let stored: () => void = () => undefined;
    report.mockReturnValue(new Promise<void>((resolve) => (stored = resolve)));
    await render();

    await click('terms-notice-accept');
    await click('terms-notice-accept');
    expect(byTestId('terms-notice-accept')?.textContent).toBe(
      'page.termsNotice.accepting',
    );
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith('accept', '2.0.0');

    await act(async () => stored());
    expect(byTestId('terms-notice')).toBeNull();
  });

  it('stays, and says so, when the acceptance was not stored', async () => {
    report.mockRejectedValue(new Error('500'));
    await render();

    await click('terms-notice-accept');

    expect(container.querySelector('[role="status"]')?.textContent).toBe(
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
    expect(report).toHaveBeenCalledWith('later', '2.0.0');
  });

  it('keeps the notice, and the answer, from one page to the next', async () => {
    const cache = new Map();
    await render(cache);
    await reportRatio(1);
    await act(async () => root.unmount());
    root = createRoot(container);
    await render(cache);
    await reportRatio(1);
    expect(byTestId('terms-notice')).not.toBeNull();
    expect(report).toHaveBeenCalledTimes(1);

    await click('terms-notice-later');
    await act(async () => root.unmount());
    root = createRoot(container);
    await render(cache);
    expect(byTestId('terms-notice')).toBeNull();
    expect(getNotice).toHaveBeenCalledTimes(1);
  });
});

describe.each(languages.map(({ code }) => code))(
  'the notice in locale %s',
  (code) => {
    const load = (language: string) =>
      JSON.parse(
        fs.readFileSync(
          path.join(__dirname, '..', 'i18n', 'locales', `${language}.json`),
          'utf8',
        ),
      ).page.termsNotice;

    it('has every string, with the date in the sentence', () => {
      const strings = load(code);
      expect(Object.keys(strings)).toEqual(Object.keys(load('en')));
      for (const text of Object.values(strings) as string[]) {
        expect(text.trim()).not.toBe('');
      }
      expect(strings.inForce).toContain('{{date}}');
    });
  },
);
