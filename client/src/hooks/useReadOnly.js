import { useApi } from './useApi.js';

/** True when the server runs as a read-only demo and refuses changes. */
export function useReadOnly() {
  return useApi('/meta').data?.readOnly ?? false;
}
