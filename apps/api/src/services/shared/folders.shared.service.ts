import { Injectable } from '@nestjs/common';
import { DbFolderDataRaw, IDbFolder } from '../../interfaces/IEditorImage';
import { IDataResponse, ItemType } from '../../interfaces/_types';
import * as admin from 'firebase-admin';
import { DbVideoData } from '../../interfaces/IEditorVideo';
import { getDataFromDB, parseCollectionToArray } from '../utils/helpers';
import { IWorkspaceFolder } from '../../module/workspace/Interfaces/Folders';
import { IFavoriteFolders, SingleFavFolder } from '../../interfaces/Folders';
import { dbEndpoints } from './shared.service';
import { sendError, sendResponse } from '../utils/sendResponse';
import { changeWorkspaceFolders } from '../../module/workspace/services/change-workspace-collection';

@Injectable()
export class FoldersSharedService {
  constructor() {}

  parseFoldersFromDb(folders: { [key: string]: DbFolderDataRaw }): IDbFolder[] {
    const entries = Object.entries(folders);
    const parsedFolders = entries.reduce(
      (
        acc: IDbFolder[],
        [id, folder]: [id: string, folder: DbFolderDataRaw],
      ) => {
        const item: IDbFolder = { ...folder, id };

        acc.push(item);
        return acc;
      },
      [],
    );

    return parsedFolders;
  }

  async populateFolderChildren(
    uid: string,
    folder: DbFolderDataRaw | IDbFolder,
    itemType: ItemType,
  ): Promise<DbFolderDataRaw> {
    const db = admin.database();
    const children = folder.children;
    const populatedChildren: IDbFolder[] = [];
    const folderString = itemType === 'image' ? 'folders' : 'videoFolders';

    if (children) {
      await Promise.allSettled(
        children.map(async (folderId) => {
          const folderRef = db.ref(`users/${uid}/${folderString}/${folderId}`);
          const folderSnap = await folderRef.get();
          const folderVal = folderSnap.val();

          populatedChildren.push({ ...folderVal, id: folderId });
        }),
      );
    }
    return { ...folder, children: populatedChildren };
  }

  async mapDbFoldersToTreeArray(
    uid: string,
    initial: boolean,
    itemType: ItemType,
    folders: IDbFolder[],
    nestLevel?: number,
  ): Promise<IDbFolder[]> {
    let foldersResult: IDbFolder[] = folders;
    const nestLevelToCut = nestLevel ? nestLevel : 0;

    if (folders && initial) {
      const reversedArray: any = folders.reverse();
      foldersResult = reversedArray.filter(
        (x) => x.nestLevel === nestLevelToCut,
      );
    }

    for (let i = 0; i < foldersResult?.length; i += 1) {
      if (foldersResult[i].nestLevel >= 2) {
        return foldersResult;
      }
      if (foldersResult[i].children && foldersResult[i].children.length > 0) {
        const populatedFolder = await this.populateFolderChildren(
          uid,
          foldersResult[i],
          itemType,
        );
        foldersResult[i].children = await this.mapDbFoldersToTreeArray(
          uid,
          false,
          itemType,
          populatedFolder.children as IDbFolder[],
        );
      }
    }

    return foldersResult;
  }

  /**
   * The id of the folder and of every folder under it, found from the stored `parentId` of each
   * folder. Not from the `children` of a populated tree: an earlier delete could store the
   * `children` of another folder as folder objects, and then the tree has no subfolders for it.
   */
  findFolderAndSubfolderIds(folders: IDbFolder[], folderId: string): string[] {
    const ids: string[] = [folderId];

    // Each pass adds the folders whose parent is already listed. A folder is listed only once, so
    // a loop of parents ends.
    for (let i = 0; i < ids.length; i += 1) {
      folders.forEach((folder) => {
        if (folder.parentId === ids[i] && !ids.includes(folder.id)) {
          ids.push(folder.id);
        }
      });
    }

    return ids;
  }

  // idk i havent written this to accept workspace folders too, probably had a reason.
  // TODO: maybe add worspace logic here too if similar
  async deleteImageVideoFolders(
    uid: string,
    folderId: string,
    itemType: ItemType,
    forceRemove?: boolean,
  ) {
    try {
      const foldersString = itemType === 'image' ? 'folders' : 'videoFolders';
      const filesString = itemType === 'image' ? 'screenshots' : 'videos';
      const db = admin.database();
      const foldersRef = db.ref(`users/${uid}/${foldersString}`);
      const foldersSnap = await foldersRef.get();
      const foldersVal = foldersSnap.val();
      const filesRef = db.ref(`users/${uid}/${filesString}`);
      const filesSnap = await filesRef.get();
      const filesVal: DbVideoData[] | null = filesSnap.val();

      if (foldersVal) {
        const folders = this.parseFoldersFromDb(foldersVal);
        const rawFolderData = folders.find((x) => x.id === folderId);
        // From the stored parent links, not from mapDbFoldersToTreeArray: it replaced the
        // `children` ids of the other folders on the same level with folder objects, and the
        // folders are written back below.
        const idsToDelete = this.findFolderAndSubfolderIds(
          folders,
          rawFolderData.id,
        );

        // The items of the deleted folders go to the Trash, with the fields the trash route
        // writes. Only those two fields of those items are written: the other items stay as
        // they are.
        const fileUpdates: Record<string, boolean> = {};
        if (filesVal) {
          Object.entries(filesVal).forEach(([itemId, file]) => {
            if (file?.parentId && idsToDelete.includes(file.parentId)) {
              fileUpdates[`${itemId}/parentId`] = false;
              fileUpdates[`${itemId}/trash`] = true;
            }
          });
        }

        // Write only the paths that change. Rewriting the whole collection
        // would undo item count changes committed on other folders meanwhile.
        const folderUpdates: Record<string, null | string[]> = {};
        idsToDelete.forEach((id) => {
          folderUpdates[id] = null;
        });
        folders.forEach((x) => {
          if (idsToDelete.includes(x.id) || !Array.isArray(x.children)) {
            return;
          }
          // An earlier delete could store folder objects here: keep ids only, so the deleted
          // folder is found and the other children stay readable.
          const stored = x.children as unknown[];
          const children = stored
            .map((y) =>
              typeof y === 'string' ? y : (y as { id?: string } | null)?.id,
            )
            .filter(
              (y): y is string =>
                typeof y === 'string' && y !== rawFolderData.id,
            );
          if (
            children.length !== stored.length ||
            children.some((y, i) => y !== stored[i])
          ) {
            folderUpdates[`${x.id}/children`] = children;
          }
        });

        await this.addRemoveFavoriteService(
          uid,
          folderId,
          itemType,
          undefined,
          forceRemove,
        );
        // The items first: if that write fails, the folders are still there and a new delete
        // moves the items. The folders are written for a user with no items too.
        if (Object.keys(fileUpdates).length > 0) {
          await filesRef.update(fileUpdates);
        }
        await foldersRef.update(folderUpdates);
      }
    } catch (e) {
      console.log(e);
      return sendError('Error while trying to delete folders');
    }
  }

  // TODO: A lot of almost repeating code. I believe this one can be optimized when needed
  async addRemoveFavoriteService(
    uid: string,
    folderId: string,
    itemType?: ItemType,
    workspaceId?: string,
    forceRemove?: boolean,
  ): Promise<IFavoriteFolders> {
    const db = admin.database();
    const favFoldersRef = db.ref(`users/${uid}/favoriteFolders`);
    const favFoldersSnap = await favFoldersRef.get();
    let favFolders: IFavoriteFolders = favFoldersSnap.val();
    favFolders = {
      images: [],
      videos: [],
      workspaces: {},
      ...favFolders,
    };

    if (workspaceId) {
      const { value: folder } = await getDataFromDB<IWorkspaceFolder | null>(
        `workspaces/${workspaceId}/folders/${folderId}`,
      );

      const parsedWorkspaceFavs: SingleFavFolder[] = parseCollectionToArray(
        favFolders?.workspaces[workspaceId],
      );
      const favFolderIndex = parsedWorkspaceFavs.findIndex(
        (x) => x.id === folderId,
      );

      const favoring = favFolderIndex === -1 && !forceRemove;
      if (favoring) {
        favFolders.workspaces[workspaceId] = {
          ...favFolders.workspaces[workspaceId],
          [folderId]: {
            name: folder.name,
            id: folderId,
          },
        };
      } else if (
        favFolders.workspaces[workspaceId] &&
        favFolders.workspaces[workspaceId][folderId]
      ) {
        delete favFolders.workspaces[workspaceId][folderId];
      }

      // Only `isFavoredBy` changes, in the transaction every writer of the folder list shares: a
      // write of the folder read above would undo its item count or its permissions changed
      // meanwhile. A folder deleted meanwhile is not written back.
      const result = await changeWorkspaceFolders(workspaceId, (folders) => {
        const index = folders.findIndex((x) => x.id === folderId);
        if (index === -1) {
          return {};
        }

        const stored = folders[index];
        const favoredBy = parseCollectionToArray<string>(stored.isFavoredBy);
        let isFavoredBy = stored.isFavoredBy;
        if (favoring) {
          if (!stored.isFavoredBy || favoredBy.some((x) => x !== uid)) {
            isFavoredBy = [...favoredBy, uid];
          }
        } else if (stored.isFavoredBy) {
          isFavoredBy = favoredBy.filter((x) => x !== uid);
        }
        if (isFavoredBy === stored.isFavoredBy) {
          return {};
        }
        folders[index] = { ...stored, isFavoredBy };

        return { items: folders };
      });

      if (result.ok === false) {
        throw 'Error while trying to operate favorite folder.';
      }
    } else {
      const folderCollection = dbEndpoints.foldersCollection[itemType];
      const folderRef = db.ref(`users/${uid}/${folderCollection}/${folderId}`);
      const folderSnap = await folderRef.get();
      const folder: IDbFolder = folderSnap.val();

      if (!folder && !forceRemove) {
        throw 'No such folder.';
      }

      if (itemType === 'image') {
        const parsedFavImages = parseCollectionToArray(favFolders.images);
        const favImagesIndex = parsedFavImages.findIndex(
          (x) => x.id === folderId,
        );

        favImagesIndex === -1 && !forceRemove
          ? (favFolders.images = {
              ...favFolders.images,
              [folderId]: {
                name: folder.name,
                id: folderId,
              },
            })
          : delete favFolders.images[folderId];
      } else {
        const parsedFavVideos = parseCollectionToArray(favFolders.videos);
        const favVideosIndex = parsedFavVideos.findIndex(
          (x) => x.id === folderId,
        );

        favVideosIndex === -1 && !forceRemove
          ? (favFolders.videos = {
              ...favFolders.videos,
              [folderId]: {
                name: folder.name,
                id: folderId,
              },
            })
          : delete favFolders.videos[folderId];
      }
    }

    await favFoldersRef.set(favFolders);

    return favFolders;
  }

  async addRemoveFavFolder(
    uid: string,
    folderId: string,
    itemType?: ItemType,
    workspaceId?: string,
    forceRemove?: boolean,
  ) {
    try {
      const favFolders = await this.addRemoveFavoriteService(
        uid,
        folderId,
        itemType,
        workspaceId,
        forceRemove,
      );
      return sendResponse<IFavoriteFolders>(favFolders);
    } catch (e) {
      console.log(e);
      // Answered, not dropped: a change that was not stored must not look like an empty success.
      return sendError(
        typeof e === 'string' && e
          ? e
          : 'Error while trying to operate favorite folder.',
      );
    }
  }

  /**
   * Runs a transaction, again when another write of this server cancels it. A rename or a new color
   * of the folder does: Firebase then drops the waiting transaction with the error 'set', without
   * applying it. Any other error is passed on, as the change may have been applied.
   */
  private async transactionAfterOtherWrites<T>(
    ref: admin.database.Reference,
    update: (current: T | null) => T | null,
  ) {
    const maxAttempts = 5;
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await ref.transaction(update);
      } catch (e) {
        const isCancelled = e instanceof Error && e.message === 'set';
        if (!isCancelled || attempt === maxAttempts) throw e;
      }
    }
  }

  /**
   * Adds `change` to a folder's item count in a transaction, so concurrent
   * changes can't overwrite each other and the folder's other fields are
   * never rewritten from a stale copy.
   */
  async changeFolderItems(
    uid: string,
    folderId: string,
    change: number,
    itemType: ItemType,
  ): Promise<IDataResponse<{ id: string; items: number } | null>> {
    if (!Number.isInteger(change)) {
      return sendError('Change must be an integer.');
    }

    try {
      const foldersString = itemType === 'image' ? 'folders' : 'videoFolders';
      const folderRef = admin
        .database()
        .ref(`users/${uid}/${foldersString}/${folderId}`);
      const updated = new Date().toISOString();

      // Returning the null value unchanged lets Firebase retry with the
      // server copy, instead of aborting before it has been loaded.
      const addChange = (folder: IDbFolder | null) => {
        if (folder) {
          // Number() guards against a count stored as a string by older writes
          folder.items = Math.max(0, (Number(folder.items) || 0) + change);
          folder.updated = updated;
        }
        return folder;
      };
      const { committed, snapshot } = await this.transactionAfterOtherWrites(
        folderRef,
        addChange,
      );

      if (!snapshot.exists()) {
        return sendError('Folder not found.');
      }

      // Firebase gives up after repeated conflicts; don't report that as success
      if (!committed) {
        return sendError('Folder is busy, please try again.');
      }

      return sendResponse({ id: folderId, items: snapshot.val().items });
    } catch (e) {
      console.log(e);
      return sendError('Error while trying to update folder items.');
    }
  }

  async getUserFavFolders(
    uid: string,
  ): Promise<IDataResponse<IFavoriteFolders | null>> {
    const db = admin.database();
    const favFoldersRef = db.ref(`users/${uid}/favoriteFolders`);
    const favFoldersSnap = await favFoldersRef.get();
    const favFolders: IFavoriteFolders = favFoldersSnap.val() || {
      images: {},
      videos: {},
      workspaces: {},
    };

    return sendResponse<IFavoriteFolders>(favFolders);
  }
}
