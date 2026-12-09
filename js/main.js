import { startFlightPolling } from './api.js';
import { initMap, updateMap, tickDeadReckoning } from './map.js';
import { initCharts, updateCharts } from './charts.js';
import {
  renderHeader,
  renderBackendError,
  renderInsight,
  renderKpis,
  renderTable,
  updateCountdownAndStale,
} from './ui.js';

let latestState = null;

function startOneSecondTicker() {
  function tick() {
    tickDeadReckoning(1);
    updateCountdownAndStale(latestState);
    window.setTimeout(tick, 1000);
  }
  window.setTimeout(tick, 1000);
}

function bootstrap() {
  initMap();
  initCharts();

  startFlightPolling({
    intervalMs: 3000,
    onData: ({ data, prevData, snapshotChanged }) => {
      latestState = data;
      renderHeader(data, prevData);

      if (data.initializing) return;

      if (snapshotChanged || !prevData || prevData.initializing) {
        renderInsight(data);
        renderKpis(data);
        renderTable(data);
        updateCharts(data);
        updateMap(
          data.aircraft || [],
          data.bbox,
          snapshotChanged,
          data.lastSuccessAt
        );
      }
    },
    onError: (err) => {
      renderBackendError(err);
    },
  });

  startOneSecondTicker();
}

bootstrap();
