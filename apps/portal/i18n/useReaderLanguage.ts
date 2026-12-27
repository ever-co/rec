import { useState } from 'react';
import { showReaderLanguage } from './config';
import { useIsomorphicLayoutEffect } from './direction';

/**
 * For the root of the app: hydrates in English, as the server rendered, then shows the reader's
 * language before the browser paints again.
 *
 * It takes a second pass because `useTranslation()` subscribes to language changes in an effect, and
 * React runs the pending effects of the whole tree before it renders again.
 */
export function useReaderLanguage() {
  const [hydrated, setHydrated] = useState(false);

  useIsomorphicLayoutEffect(() => {
    if (hydrated) showReaderLanguage();
    else setHydrated(true);
  }, [hydrated]);
}
