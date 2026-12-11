import { useEffect, useRef } from 'react';

const DEFAULT_REFRESH_INTERVAL = 5000;

export default function useAutoRefresh(refresh, interval = DEFAULT_REFRESH_INTERVAL) {
  const refreshRef = useRef(refresh);
  const refreshingRef = useRef(false);

  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

  useEffect(() => {
    let active = true;

    async function runRefresh() {
      if (!active || document.visibilityState !== 'visible' || !navigator.onLine || refreshingRef.current) return;
      refreshingRef.current = true;
      try {
        await refreshRef.current();
      } finally {
        refreshingRef.current = false;
      }
    }

    const timer = window.setInterval(runRefresh, interval);
    document.addEventListener('visibilitychange', runRefresh);
    window.addEventListener('focus', runRefresh);
    window.addEventListener('online', runRefresh);

    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', runRefresh);
      window.removeEventListener('focus', runRefresh);
      window.removeEventListener('online', runRefresh);
    };
  }, [interval]);
}
