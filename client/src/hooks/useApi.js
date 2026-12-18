import { useCallback, useEffect, useState } from 'react';
import { api, queryString } from '../api.js';

/**
 * Fetch JSON from the API and re-fetch whenever the path or parameters change.
 *
 * Pass `null` as the path to skip the request. While a new request is running
 * the previous data stays available, so charts do not flash empty. A request
 * that is no longer wanted is aborted, so a slow old response can never
 * overwrite a newer one.
 *
 * @returns {{data: any, error: Error|null, loading: boolean, reload: () => void}}
 */
export function useApi(path, params) {
  const url = path === null ? null : path + queryString(params);
  const [version, setVersion] = useState(0);
  const requestKey = `${url}#${version}`;
  const [result, setResult] = useState({ key: null, data: null, error: null });

  useEffect(() => {
    if (url === null) return undefined;
    const controller = new AbortController();
    api
      .get(url, controller.signal)
      .then((data) => setResult({ key: requestKey, data, error: null }))
      .catch((error) => {
        if (error.name !== 'AbortError') setResult({ key: requestKey, data: null, error });
      });
    return () => controller.abort();
  }, [url, requestKey]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const loading = url !== null && result.key !== requestKey;
  return { data: result.data, error: loading ? null : result.error, loading, reload };
}
