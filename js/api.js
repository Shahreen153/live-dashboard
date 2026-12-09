const API_ENDPOINT = '/api/flights';

/**
 * Starts polling the local backend using async/await + fetch + self-scheduling setTimeout.
 * Only one in-flight request runs at a time, preventing overlapping polls.
 */
export function startFlightPolling({ intervalMs = 3000, onData, onError }) {
  let stopped = false;
  let timerId = null;
  let prevData = null;

  async function tick() {
    if (stopped) return;

    try {
      const response = await fetch(API_ENDPOINT, {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });

      if (!response.ok) {
        throw new Error(`Backend responded with HTTP ${response.status}`);
      }

      const data = await response.json();
      const snapshotChanged =
        !prevData ||
        prevData.lastSuccessAt !== data.lastSuccessAt ||
        prevData.openskyTime !== data.openskyTime ||
        prevData.initializing !== data.initializing;

      onData({ data, prevData, snapshotChanged });
      prevData = data;
    } catch (err) {
      onError(err);
    } finally {
      if (!stopped) {
        timerId = window.setTimeout(tick, intervalMs);
      }
    }
  }

  tick();

  return () => {
    stopped = true;
    if (timerId !== null) {
      window.clearTimeout(timerId);
    }
  };
}
