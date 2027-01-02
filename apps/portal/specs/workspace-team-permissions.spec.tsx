import React, { useEffect, useReducer } from 'react';
import { createRoot, Root } from 'react-dom/client';

import useWorkspacePermissions from 'hooks/useWorkspacePermissions';
import { changeWorkspaceItemPermissionsAPI } from 'app/services/api/workspace';

// The permissions modal lists the teams of the workspace. Once a folder, image or video had
// permissions of its own, only the teams named there were listed, so the others could no longer
// be given access. A click could also send the permission from before the click.

let mockState: any;
let rerender: () => void;
const mockDispatch = jest.fn((panel: unknown) => {
  mockState = { ...mockState, panel };
  rerender();
});

jest.mock('react-redux', () => ({
  useSelector: (selector: (state: any) => unknown) => selector(mockState),
  useDispatch: () => mockDispatch,
}));
jest.mock('app/store/panel/actions/PanelAC', () => ({
  __esModule: true,
  default: { setActiveWorkspace: (payload: unknown) => payload },
}));
jest.mock('app/services/api/workspace', () => ({
  changeWorkspaceItemPermissionsAPI: jest.fn(),
}));
jest.mock('app/services/helpers/iDataResponseParser', () => ({
  iDataResponseParser: (response: { data: unknown }) => response.data,
}));

// React 18.3 exports `act`; the pinned type definitions do not declare it yet.
const act: (callback: () => void | Promise<void>) => Promise<void> = (
  React as any
).act;

const changePermissions = changeWorkspaceItemPermissionsAPI as jest.Mock;
const teamA = { id: 'team-a', name: 'Team A', members: [] };
const teamB = { id: 'team-b', name: 'Team B', members: [] };

let root: Root;
let hook: ReturnType<typeof useWorkspacePermissions>;

type Collection = 'folders' | 'screenshots' | 'videos';

const Modal = ({ item, type }: { item: any; type: Collection }) => {
  const isFolder = type === 'folders';
  const current = useWorkspacePermissions({
    folder: isFolder ? item : undefined,
    item: (isFolder ? undefined : item) as any,
    permissionItemType: type,
  });
  const [, update] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    hook = current;
    rerender = update;
  });
  return null;
};
const open = (
  item: any,
  teams: any,
  type: Collection = 'folders',
  members = ['owner', 'member-1'],
) => {
  mockState = {
    auth: { user: { id: 'owner' } },
    panel: {
      activeWorkspace: {
        id: 'workspace-1',
        members: members.map((id) => ({ id })),
        teams,
        [type]: [item],
      },
    },
  };
  return act(() => root.render(<Modal item={item} type={type} />));
};
const shownTeams = () =>
  hook.teams.map(({ name, read, write }) => ({ name, read, write }));

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  jest.clearAllMocks();
  root = createRoot(document.createElement('div'));
});
afterEach(() => act(() => root.unmount()));

describe('permissions modal', () => {
  it('keeps the other teams after the permission of one is changed', async () => {
    const teams = [teamA, teamB];
    await open({ id: 'folder-1' }, teams);
    expect(shownTeams()).toEqual([
      { name: 'Team A', read: true, write: true },
      { name: 'Team B', read: true, write: true },
    ]);

    // The API answers with the folder, which now lists the changed team only.
    const folder = {
      id: 'folder-1',
      access: { teams: [{ teamId: 'team-a', access: 'READ' }], members: [] },
    };
    changePermissions.mockResolvedValue({
      data: { item: folder, permissionsItemType: 'folders' },
    });
    await act(() => hook.handleTeamWriteChange(0));
    expect(changePermissions).toHaveBeenLastCalledWith(
      'team-a',
      'workspace-1',
      'folder-1',
      false,
      true,
      'team',
      'folders',
      true,
    );
    await open(folder, teams);

    expect(shownTeams()).toEqual([
      { name: 'Team A', read: true, write: false },
      { name: 'Team B', read: false, write: false },
    ]);

    await act(() => hook.handleTeamReadChange(1));
    expect(changePermissions).toHaveBeenLastCalledWith(
      'team-b',
      'workspace-1',
      'folder-1',
      false,
      true,
      'team',
      'folders',
      true,
    );
  });

  it.each<Collection>(['folders', 'screenshots', 'videos'])(
    'shows the saved permissions while it stays open (%s)',
    async (type) => {
      const data = { id: 'item-1' };
      await open(
        type === 'folders' ? data : { dbData: data },
        [teamA, teamB],
        type,
      );

      const access = { teams: [{ teamId: 'team-a', access: 'READ' }] };
      changePermissions.mockResolvedValue({
        data: { item: { ...data, access }, permissionsItemType: type },
      });
      await act(() => hook.handleTeamWriteChange(0));

      expect(shownTeams()).toEqual([
        { name: 'Team A', read: true, write: false },
        { name: 'Team B', read: false, write: false },
      ]);

      await act(() => hook.handleTeamReadChange(1));
      expect(changePermissions).toHaveBeenLastCalledWith(
        'team-b',
        'workspace-1',
        'item-1',
        false,
        true,
        'team',
        type,
        type === 'folders',
      );
    },
  );

  it('lists the teams when the item names none of them', async () => {
    await open({ id: 'folder-1', access: { teams: [], members: [] } }, [teamA]);

    expect(shownTeams()).toEqual([
      { name: 'Team A', read: false, write: false },
    ]);
  });

  it('leaves out a team that was deleted from the workspace', async () => {
    const access = {
      teams: [
        { teamId: 'deleted', access: 'WRITE' },
        { teamId: 'team-a', access: 'WRITE' },
      ],
    };
    await open({ id: 'folder-1', access }, [teamA]);

    expect(shownTeams()).toEqual([{ name: 'Team A', read: true, write: true }]);
  });

  it('opens when every team of the workspace was deleted', async () => {
    const access = { teams: [{ teamId: 'deleted', access: 'WRITE' }] };
    await open({ id: 'folder-1', access }, undefined);

    expect(hook.teams).toEqual([]);
  });

  it('keeps a member in the same row after its permission is saved', async () => {
    const members = ['owner', 'ana', 'ben', 'cai'];
    await open({ id: 'folder-1' }, [teamA], 'folders', members);

    const access = { teams: [], members: [{ uid: 'cai', access: 'READ' }] };
    changePermissions.mockResolvedValue({
      data: {
        item: { id: 'folder-1', access },
        permissionsItemType: 'folders',
      },
    });
    await act(() => hook.handleMemberWriteChange(2));
    expect(hook.members).toMatchObject([
      { id: 'ana', read: true, write: true },
      { id: 'ben', read: true, write: true },
      { id: 'cai', read: true, write: false },
    ]);

    await act(() => hook.handleMemberReadChange(2));
    expect(changePermissions.mock.calls.map(([id]) => id)).toEqual([
      'cai',
      'cai',
    ]);
  });

  it('still lists everyone the item names', async () => {
    const access = {
      members: [
        { uid: 'left', access: 'READ' },
        { uid: 'owner', access: 'WRITE' },
      ],
    };
    await open({ id: 'folder-1', access }, [teamA]);

    expect(hook.members).toMatchObject([
      { id: 'owner', read: true, write: true },
      { id: 'member-1', read: true, write: true },
      { id: 'left', read: true, write: false },
    ]);
  });

  it('sends the new permission of a member', async () => {
    await open({ id: 'folder-1' }, [teamA]);
    changePermissions.mockResolvedValue({ data: null });

    await act(() => hook.handleMemberReadChange(0));

    expect(hook.members[0]).toMatchObject({ read: false, write: false });
    expect(changePermissions).toHaveBeenLastCalledWith(
      'member-1',
      'workspace-1',
      'folder-1',
      false,
      false,
      'member',
      'folders',
      true,
    );
  });
});
