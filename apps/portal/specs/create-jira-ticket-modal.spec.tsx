import React from 'react';
import { createRoot, Root } from 'react-dom/client';

// With several Jira sites connected, the link copied after creating a ticket must point to the site
// the ticket was created in, and the sites kept in the store must stay as they were loaded.

let mockState: any;

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('react-redux', () => ({
  useSelector: (selector: (state: any) => unknown) => selector(mockState),
}));
jest.mock('antd', () => {
  const Select = ({ value, onChange, children }: any) => (
    <select value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
      <option value="" />
      {children}
    </select>
  );
  Select.Option = function Option({ value, children }: any) {
    return <option value={value}>{children}</option>;
  };
  return {
    Modal: ({ footer, children }: any) => (
      <div>
        {children}
        {footer}
      </div>
    ),
    Select,
  };
});
jest.mock('components/controls/AppButton', () => ({
  __esModule: true,
  default: ({ onClick, children }: any) => (
    <button onClick={onClick}>{children}</button>
  ),
}));
jest.mock('components/controls/AppInput', () => ({
  __esModule: true,
  default: ({ onChange }: any) => (
    <button onClick={() => onChange({ value: 'Broken page' })}>title</button>
  ),
}));
jest.mock('components/controls/AppTextArea', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('components/containers/appSpinner/AppSpinner', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('components/containers/appSpinnerLocal/AppSpinnerLocal', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('app/services/general', () => ({
  jiraIssueWithAttachment: jest.fn(),
  jiraProjectsData: jest.fn(),
}));
jest.mock('app/services/helpers/toastMessages', () => ({
  errorMessage: jest.fn(),
  infoMessage: jest.fn(),
  successMessage: jest.fn(),
}));

import { jiraIssueWithAttachment } from 'app/services/general';
import CreateJiraTicketModal from '../components/shared/CreateJiraTicketModal';

// React 18.3 exports `act`; the pinned type definitions do not declare it yet.
const act: (callback: () => void | Promise<void>) => Promise<void> = (
  React as any
).act;

const createIssue = jiraIssueWithAttachment as jest.Mock;
const onCancel = jest.fn();
const writeText = jest.fn();

const site = (id: string) => ({
  id,
  name: `Site ${id}`,
  url: `https://${id}.atlassian.net`,
  projects: [
    {
      id: `${id}-project`,
      name: `Project ${id}`,
      issueTypes: [{ id: `${id}-bug`, name: 'Bug', subtask: false }],
    },
  ],
});

let container: HTMLDivElement;
let root: Root;

const openModal = async () => {
  await act(() => root.render(null));
  await act(() =>
    root.render(
      <CreateJiraTicketModal
        selectedItem={{ item: { dbData: { id: 'image-1' } } }}
        onCancel={onCancel}
        user={null}
      />,
    ),
  );
};
const selects = () => Array.from(container.querySelectorAll('select'));
const options = (index: number) =>
  Array.from(selects()[index].options)
    .map((option) => option.value)
    .filter(Boolean);
const choose = (index: number, value: string) =>
  act(() => {
    selects()[index].value = value;
    selects()[index].dispatchEvent(new Event('change', { bubbles: true }));
  });
const click = (text: string) =>
  act(async () => {
    Array.from(container.querySelectorAll('button'))
      .find((button) => button.textContent === text)
      ?.click();
  });
const createTicket = async (siteId: string) => {
  await choose(0, siteId);
  await choose(1, `${siteId}-project`);
  await choose(2, `${siteId}-bug`);
  await click('title');
  await click('common.create');
};

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  jest.clearAllMocks();
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });
  createIssue.mockResolvedValue({
    status: 'success',
    message: 'created',
    data: { key: 'WEB-1' },
  });
  mockState = { panel: { jiraData: [site('first'), site('second')] } };
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});
afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
});

describe('create Jira ticket modal', () => {
  it.each(['first', 'second'])(
    'copies the link of the site the ticket was created in (%s)',
    async (siteId) => {
      await openModal();
      await createTicket(siteId);

      expect(createIssue).toHaveBeenCalledWith(
        expect.objectContaining({ resourceId: siteId }),
      );
      expect(writeText.mock.calls).toEqual([
        [`https://${siteId}.atlassian.net/browse/WEB-1`],
      ]);
      expect(onCancel).toHaveBeenCalledTimes(1);
    },
  );

  it('still offers every site after a ticket was created', async () => {
    await openModal();
    await createTicket('second');
    await openModal();

    expect(options(0)).toEqual(['first', 'second']);
    await choose(0, 'first');
    expect(options(1)).toEqual(['first-project']);
  });
});
