/** What an HTTP client adds to the errors it throws. */
interface HttpClientError {
  /** Slack: the error of the HTTP client below it. */
  original?: unknown;
  response?: unknown;
}

/**
 * Takes the HTTP request out of an error and returns the same error, so that it can be logged,
 * answered or thrown on.
 *
 * axios, gaxios (the Google APIs), Slack, Mux and Google Cloud Storage attach the request that
 * failed: its headers hold the access token, its body the password, the refresh token or the app's
 * secret. Whoever prints the error prints those too. The message, the code, the stack and the
 * server's answer stay.
 */
export function withoutRequest<T>(error: T): T {
  if (typeof error !== 'object' || error === null) return error;
  const { original, response } = error as HttpClientError;
  for (const holder of [error, response]) {
    if (typeof holder === 'object' && holder !== null) {
      Reflect.deleteProperty(holder, 'config');
      Reflect.deleteProperty(holder, 'request');
    }
  }
  withoutRequest(original);
  return error;
}

/** Waits for an HTTP request. If it fails, the error it rejects with no longer carries the request. */
export async function rejectWithoutRequest<T>(answer: Promise<T>): Promise<T> {
  try {
    return await answer;
  } catch (error) {
    throw withoutRequest(error);
  }
}
