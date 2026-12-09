let historyChart = null;
let countriesChart = null;
let altitudeChart = null;

let lastHistoryKey = '';
let lastCountriesKey = '';
let lastAltitudeKey = '';

const FONT_FAMILY = "'Inter', system-ui, sans-serif";
const GRID_COLOR = 'rgba(148, 163, 184, 0.12)';
const TICK_COLOR = '#94a3b8';

function formatShortTime(ts) {
  return new Date(ts).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function initCharts() {
  Chart.defaults.color = TICK_COLOR;
  Chart.defaults.font.family = FONT_FAMILY;

  const historyCtx = document.getElementById('history-chart').getContext('2d');
  const gradient = historyCtx.createLinearGradient(0, 0, 0, 180);
  gradient.addColorStop(0, 'rgba(56, 189, 248, 0.35)');
  gradient.addColorStop(1, 'rgba(56, 189, 248, 0.0)');

  historyChart = new Chart(historyCtx, {
    type: 'line',
    data: {
      labels: [],
      datasets: [
        {
          label: 'Aircraft in area',
          data: [],
          borderColor: '#38bdf8',
          backgroundColor: gradient,
          borderWidth: 2,
          pointRadius: 2,
          pointHoverRadius: 5,
          fill: true,
          tension: 0.32,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 250 },
      plugins: {
        legend: { display: false },
      },
      scales: {
        x: {
          grid: { color: GRID_COLOR },
          ticks: { maxTicksLimit: 7, font: { size: 11 } },
        },
        y: {
          beginAtZero: true,
          grid: { color: GRID_COLOR },
          ticks: { precision: 0, font: { size: 11 } },
        },
      },
    },
  });

  const countriesCtx = document.getElementById('countries-chart').getContext('2d');
  countriesChart = new Chart(countriesCtx, {
    type: 'bar',
    data: {
      labels: [],
      datasets: [
        {
          label: 'Aircraft',
          data: [],
          backgroundColor: 'rgba(16, 185, 129, 0.72)',
          borderColor: '#10b981',
          borderWidth: 1,
          borderRadius: 6,
        },
      ],
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 250 },
      plugins: {
        legend: { display: false },
      },
      scales: {
        x: {
          beginAtZero: true,
          grid: { color: GRID_COLOR },
          ticks: { precision: 0, font: { size: 11 } },
        },
        y: {
          grid: { display: false },
          ticks: { font: { size: 11 } },
        },
      },
    },
  });

  const altitudeCtx = document.getElementById('altitude-chart').getContext('2d');
  altitudeChart = new Chart(altitudeCtx, {
    type: 'doughnut',
    data: {
      labels: ['On Ground', '< 3,000 m', '3,000–9,000 m', '> 9,000 m'],
      datasets: [
        {
          data: [0, 0, 0, 0],
          backgroundColor: ['#64748b', '#f59e0b', '#38bdf8', '#818cf8'],
          borderColor: '#0f172a',
          borderWidth: 2,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '62%',
      animation: { duration: 250 },
      plugins: {
        legend: {
          position: 'bottom',
          labels: {
            boxWidth: 10,
            padding: 10,
            font: { size: 11 },
          },
        },
      },
    },
  });
}

export function updateCharts(data) {
  if (!historyChart || !countriesChart || !altitudeChart) return;

  const history = Array.isArray(data.history) ? data.history : [];
  const historyKey = history.map((h) => `${h.timestamp}:${h.count}`).join('|');
  if (historyKey !== lastHistoryKey) {
    lastHistoryKey = historyKey;
    historyChart.data.labels = history.map((h) => formatShortTime(h.timestamp));
    historyChart.data.datasets[0].data = history.map((h) => h.count);
    historyChart.update();
  }

  const topCountries = data.stats?.topCountries || [];
  const countriesKey = topCountries.map((c) => `${c.country}:${c.count}`).join('|');
  if (countriesKey !== lastCountriesKey) {
    lastCountriesKey = countriesKey;
    countriesChart.data.labels = topCountries.map((c) => c.country);
    countriesChart.data.datasets[0].data = topCountries.map((c) => c.count);
    countriesChart.update();
  }

  const bands = data.stats?.altitudeBands || {
    ground: 0,
    below3000: 0,
    mid3000to9000: 0,
    above9000: 0,
  };
  const altitudeKey = `${bands.ground},${bands.below3000},${bands.mid3000to9000},${bands.above9000}`;
  if (altitudeKey !== lastAltitudeKey) {
    lastAltitudeKey = altitudeKey;
    altitudeChart.data.datasets[0].data = [
      bands.ground,
      bands.below3000,
      bands.mid3000to9000,
      bands.above9000,
    ];
    altitudeChart.update();
  }
}
