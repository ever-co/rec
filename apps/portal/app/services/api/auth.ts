import { IDataResponse } from 'app/interfaces/IApiResponse';
import { IUser } from 'app/interfaces/IUserData';
import {
  ITermsAcceptanceClaim,
  ITermsAcceptanceDocument,
  ITermsNotice,
  ITermsStatus,
} from 'app/interfaces/ITermsAcceptance';
import api from './api';

const signInWithEmailAndPasswordAPI = (
  email: string,
  password: string,
): Promise<IDataResponse> => {
  return api.post(`/api/v1/auth/login`, {
    email,
    password,
  });
};

const signInWithGoogleAPI = (credentials: string): Promise<IDataResponse> => {
  return api.post(`/api/v1/auth/login-google`, { credentials });
};

/**
 * The legal documents a new account must accept, as currently published.
 *
 * Fetched rather than hard-coded so the version and digest the user is shown are
 * the ones the server will accept — and so the object that gates the submit
 * button is the object that gets posted back on submit.
 */
const getRequiredTermsAPI = (
  locale?: string,
): Promise<ITermsAcceptanceDocument[]> => {
  return api
    .get('/api/v1/terms/required', { params: locale ? { locale } : undefined })
    .then((response: any) => response as unknown as ITermsAcceptanceDocument[]);
};

/** What the signed-in user still has to accept (none when `satisfied`). */
const getTermsStatusAPI = (locale?: string): Promise<ITermsStatus> => {
  return api
    .get('/api/v1/terms/status', { params: locale ? { locale } : undefined })
    .then((response: any) => response as unknown as ITermsStatus);
};

/** Record the documents the re-acceptance dialog showed; answers the new status. */
const acceptTermsAPI = (
  documents: ITermsAcceptanceClaim[],
): Promise<ITermsStatus> => {
  return api
    .post('/api/v1/terms/accept', { documents })
    .then((response: any) => response as unknown as ITermsStatus);
};

/** The notice about new Terms for the signed-in user; null when there is nothing to show. */
const getTermsNoticeAPI = async (): Promise<ITermsNotice | null> => {
  const response: any = await api.get('/api/v1/terms/notice');
  return response?.notice ?? null;
};

/** Records that the notice was on the screen. The answer is the notice with the day that counts from then on. */
const markTermsNoticeShownAPI = (version: string): Promise<ITermsNotice> =>
  api.post('/api/v1/terms/notice/shown', { version });

/** Records what the person did with the notice: they put it off, or they accepted the new Terms. */
const answerTermsNoticeAPI = async (
  answer: 'later' | 'accept',
  version: string,
): Promise<void> => {
  await api.post(`/api/v1/terms/notice/${answer}`, { version });
};

const registerUserEmailPassAPI = (
  email: string,
  password: string,
  username: string,
  /**
   * What the user ticked the box for.
   *
   * `submitHandler` used to call `register(email, password, username)` with the
   * TOS value unreferenced, so this argument — and the request field behind it —
   * simply did not exist. The tick enabled a button and vanished.
   */
  terms?: ITermsAcceptanceClaim[],
): Promise<IDataResponse> => {
  return api.post('/api/v1/auth/register', {
    email,
    password,
    username,
    terms,
  });
};

const updateUserDataAPI = (
  displayName?: string,
  photoURL?: string,
): Promise<IDataResponse<IUser>> => {
  return api.put(`/api/v1/auth/user-data`, { displayName, photoURL });
};

const getUserDataAPI = (): Promise<IDataResponse> => {
  return api.get(`/api/v1/auth/user-data`);
};

const changeUserEmailAPI = (email: string): Promise<IDataResponse> => {
  return api.put(`/api/v1/auth/email`, { email });
};

const changeUserPasswordAPI = (
  email: string,
  oldPassword: string,
  password: string,
): Promise<IDataResponse> => {
  return api.put(`/api/v1/auth/password`, {
    email,
    oldPassword,
    password,
  });
};

const uploadAvatarAPI = (file: File): Promise<any> => {
  const formData = new FormData();

  formData.append('file', file);

  return api.post(`/api/v1/auth/upload-avatar`, formData);
};

const deleteUserAPI = (): Promise<any> => {
  return api.delete(`/api/v1/auth/user`);
};

const logout = (): Promise<void> => {
  //Not used
  return api.delete('/api/v1/auth/logout');
};

/**
 * A one-time nonce for connecting Google Drive. The API also sets a cookie that ties it to this
 * browser, so the request is made with credentials.
 */
const getDriveOAuthState = async (): Promise<string> => {
  // The response interceptor of `api` returns the body: here the nonce itself.
  return await api.get<string, string>(`/api/v1/drive/oauth-state`, {
    withCredentials: true,
  });
};

/** Exchanges the code Google sent back, with the nonce from `getDriveOAuthState` and its cookie. */
const completeOAuth = async (code: string, nonce?: string): Promise<any> => {
  const state = nonce ? `&state=${encodeURIComponent(nonce)}` : '';
  return await api.get(
    `/api/v1/drive/complete-oauth?code=${encodeURIComponent(code)}${state}`,
    { withCredentials: true },
  );
};

const getUserServerSideProps = async (
  refreshToken: string,
  idToken: string,
  baseURL: string,
): Promise<IUser | null> => {
  const response: Response = await fetch(`${baseURL}/api/v1/auth/user-data`, {
    headers: {
      refreshToken,
      idToken,
    },
  });

  const userResponseAPI: any = await response.json();

  if (userResponseAPI.status == 'success') {
    const user: IUser = {
      ...userResponseAPI.data,
    };
    return user;
  } else {
    return null;
  }
};

export {
  signInWithEmailAndPasswordAPI,
  getRequiredTermsAPI,
  getTermsStatusAPI,
  acceptTermsAPI,
  getTermsNoticeAPI,
  markTermsNoticeShownAPI,
  answerTermsNoticeAPI,
  registerUserEmailPassAPI,
  updateUserDataAPI,
  uploadAvatarAPI,
  changeUserEmailAPI,
  changeUserPasswordAPI,
  deleteUserAPI,
  getUserDataAPI,
  signInWithGoogleAPI,
  completeOAuth,
  getDriveOAuthState,
  logout,
  getUserServerSideProps,
};
