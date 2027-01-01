import { useEffect, useState } from 'react';
import {
  IDbWorkspaceImageData,
  IDbWorkspaceVideoData,
  IWorkspace,
  IWorkspaceDbFolder,
  IWorkspaceImage,
  IWorkspaceVideo,
  PermissionAccessEnum,
} from 'app/interfaces/IWorkspace';
import { RootStateOrAny, useDispatch, useSelector } from 'react-redux';
import { changeWorkspaceItemPermissionsAPI } from 'app/services/api/workspace';
import { ItemType, PermissionsItemType } from 'app/interfaces/ItemType';
import PanelAC from 'app/store/panel/actions/PanelAC';
import { iDataResponseParser } from 'app/services/helpers/iDataResponseParser';
import { IWorkspaceUser } from 'app/interfaces/IWorkspace';
import { IWorkspaceTeam } from 'app/interfaces/IWorkspaceTeams';

type permissionsCollectionType = 'member' | 'team';
interface IProps {
  folder?: IWorkspaceDbFolder;
  item: IWorkspaceImage | IWorkspaceVideo;
  permissionItemType: PermissionsItemType;
}

interface IDisplayMember extends IWorkspaceUser {
  read: boolean;
  write: boolean;
}
interface IDisplayTeam extends IWorkspaceTeam {
  write: boolean;
  read: boolean;
}

const useWorkspacePermissions = ({
  folder,
  item,
  permissionItemType,
}: IProps) => {
  const [members, setMembers] = useState<IDisplayMember[]>([]);
  const activeWorkspace: IWorkspace = useSelector(
    (state: RootStateOrAny) => state.panel.activeWorkspace,
  );
  const dispatch = useDispatch();
  const user = useSelector((state: RootStateOrAny) => state.auth.user);

  const [teams, setTeams] = useState<IDisplayTeam[]>([]);

  // `folder` and `item` are from when the modal was opened; the store has what was saved since.
  const savedItem = folder
    ? activeWorkspace?.folders?.find((x) => x.id === folder.id)
    : [
        ...(activeWorkspace?.screenshots ?? []),
        ...(activeWorkspace?.videos ?? []),
      ].find((x) => x.dbData && x.dbData.id === item?.dbData?.id)?.dbData;
  const accessItem = savedItem ?? folder ?? item?.dbData;

  useEffect(() => {
    const getDefaultMembers = () =>
      activeWorkspace?.members
        ?.filter((x) => x.id !== user?.id)
        .map((x) => ({
          ...x,
          read: true,
          write: true,
        }));
    const getDefaultTeams = () =>
      activeWorkspace?.teams?.map((team) => ({
        ...team,
        write: true,
        read: true,
      }));
    if (!accessItem?.access) {
      setMembers(getDefaultMembers());
      setTeams(getDefaultTeams());
    } else {
      const assignAccess = (access?: PermissionAccessEnum) => ({
        write: access === PermissionAccessEnum.WRITE,
        read:
          access === PermissionAccessEnum.WRITE ||
          access === PermissionAccessEnum.READ,
      });

      if (accessItem.access.members) {
        const accessMembers = accessItem.access.members.map((x) => {
          const userFromWorkspace = activeWorkspace.members.find(
            (y) => y.id === x.uid,
          );

          return {
            id: x.uid,
            ...userFromWorkspace,
            ...assignAccess(x.access),
          };
        });
        // In the order of the workspace: a row must not move when its permission is saved.
        setMembers([
          ...activeWorkspace.members
            .filter(
              (x) =>
                x.id !== user?.id || accessMembers.some((y) => y.id === x.id),
            )
            .map(
              (x) =>
                accessMembers.find((y) => y.id === x.id) ?? {
                  ...x,
                  read: true,
                  write: true,
                },
            ),
          ...accessMembers.filter((x) =>
            activeWorkspace.members.every((y) => y.id !== x.id),
          ),
        ]);
      } else {
        setMembers(getDefaultMembers());
      }
      if (accessItem.access.teams) {
        // The API gives no access to a team that the item does not list.
        const accessTeams = accessItem.access.teams;
        setTeams(
          (activeWorkspace?.teams ?? []).map((team) => ({
            ...team,
            ...assignAccess(
              accessTeams.find((x) => x.teamId === team.id)?.access,
            ),
          })),
        );
      } else {
        setTeams(getDefaultTeams());
      }
    }
  }, [accessItem]);

  const updateWorkspaceData = async (
    i: number,
    collection: IDisplayMember[] | IDisplayTeam[],
    permissionsType: permissionsCollectionType,
  ) => {
    const response = await changeWorkspaceItemPermissionsAPI(
      collection[i].id,
      activeWorkspace.id,
      (folder ? folder.id : item.dbData.id) || '',
      collection[i].write,
      collection[i].read,
      permissionsType,
      permissionItemType,
      !!folder,
    );

    const data = iDataResponseParser<typeof response.data>(response);

    const workspaceCopy = { ...activeWorkspace };
    if (data) {
      switch (data.permissionsItemType) {
        case 'folders': {
          const updatedFolder = data.item as IWorkspaceDbFolder;
          const folderIndex = workspaceCopy.folders.findIndex(
            (x) => x.id === data.item.id,
          );
          workspaceCopy.folders[folderIndex] = updatedFolder;
          break;
        }
        case 'screenshots': {
          const updatedScreenshot = data.item as IDbWorkspaceImageData;
          const imageIndex = workspaceCopy.screenshots.findIndex(
            (x) => x.dbData.id === data.item.id,
          );
          workspaceCopy.screenshots[imageIndex] = {
            ...workspaceCopy.screenshots[imageIndex],
            dbData: updatedScreenshot,
          };
          break;
        }
        case 'videos': {
          const updatedVideo = data.item as IDbWorkspaceVideoData;
          const videoIndex = workspaceCopy.videos.findIndex(
            (x) => x.dbData.id === data.item.id,
          );
          workspaceCopy.videos[videoIndex] = {
            ...workspaceCopy.videos[videoIndex],
            dbData: updatedVideo,
          };
          break;
        }
      }
    }
    dispatch(PanelAC.setActiveWorkspace({ activeWorkspace: workspaceCopy }));
  };

  const handleWriteChange = (
    i: number,
    collection: IDisplayMember[] | IDisplayTeam[],
    collectionType: permissionsCollectionType,
  ) => {
    // Not in a state updater: React may run one only after the request below is sent.
    const write = !collection[i].write;
    const collectionCopy = [...collection];
    collectionCopy[i] = {
      ...collection[i],
      write,
      read: write || collection[i].read,
    };

    collectionType === 'member'
      ? setMembers(collectionCopy)
      : setTeams(collectionCopy as IDisplayTeam[]);

    updateWorkspaceData(i, collectionCopy, collectionType);
  };

  const handleReadChange = (
    i: number,
    collection: IDisplayMember[] | IDisplayTeam[],
    collectionType: permissionsCollectionType,
  ) => {
    const read = !collection[i].read;
    const collectionCopy = [...collection];
    collectionCopy[i] = {
      ...collection[i],
      read,
      write: read && collection[i].write,
    };

    collectionType === 'member'
      ? setMembers(collectionCopy)
      : setTeams(collectionCopy as IDisplayTeam[]);

    updateWorkspaceData(i, collectionCopy, collectionType);
  };

  const handleMemberWriteChange = (i: number) => {
    handleWriteChange(i, members, 'member');
  };

  const handleMemberReadChange = (i: number) => {
    handleReadChange(i, members, 'member');
  };

  const handleTeamWriteChange = (i: number) => {
    handleWriteChange(i, teams, 'team');
  };

  const handleTeamReadChange = (i: number) => {
    handleReadChange(i, teams, 'team');
  };

  return {
    members,
    teams,
    handleMemberWriteChange,
    handleMemberReadChange,
    handleTeamWriteChange,
    handleTeamReadChange,
  };
};

export default useWorkspacePermissions;
