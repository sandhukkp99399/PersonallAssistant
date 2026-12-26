import { QueryClient } from '@tanstack/react-query';
import { ApiError, createClient } from '@pa/api-client';
import { useSession } from '../stores/session';

export const api = createClient({ onSignedOut: () => endSession() });
export const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 15_000, retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status < 500) } },
});
/** Clears everything cached for the previous user. */
export function endSession() {
  queryClient.clear();
  useSession.getState().set(null);
}
export const messageOf = (e: unknown) =>
  e instanceof ApiError
    ? e.message
    : e instanceof TypeError
      ? 'Could not reach the server. Check your connection and try again.'
      : 'Something went wrong. Try again.';
