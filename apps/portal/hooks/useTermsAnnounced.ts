import { useCallback } from 'react';
import useSWR from 'swr';

/**
 * Whether new Terms are announced, as the status of the signed-in user said it. `TermsGate` asks for that status on
 * every page load, so the notice asks the API only when there can be something to tell.
 */
export const useTermsAnnounced = (userId: string | undefined) => {
  const key = userId ? `terms-announced:${userId}` : null;
  const { data, mutate } = useSWR<boolean>(key, null);
  const setAnnounced = useCallback(
    (isAnnounced: boolean) => {
      mutate(isAnnounced, false);
    },
    [mutate],
  );
  return { isAnnounced: data === true, setAnnounced };
};
