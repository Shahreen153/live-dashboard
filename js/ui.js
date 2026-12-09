const els = {
  liveBadge: document.getElementById('live-badge'),
  liveBadgeText: document.getElementById('live-badge-text'),
  bboxLabel: document.getElementById('bbox-label'),
  lastUpdate: document.getElementById('last-update'),
  nextCountdown: document.getElementById('next-countdown'),
  creditsRemaining: document.getElementById('credits-remaining'),
  statusBanner: document.getElementById('status-banner'),
  insightText: document.getElementById('insight-text'),
  kpiTotal: document.getElementById('kpi-total'),
  kpiTotalMeta: document.getElementById('kpi-total-meta'),
  kpiAvgAlt: document.getElementById('kpi-avg-alt'),
  kpiAvgSpeed: document.getElementById('kpi-avg-speed'),
  kpiFastest: document.getElementById('kpi-fastest'),
  kpiFastestMeta: document.getElementById('kpi-fastest-meta'),
  kpiHighest: document.getElementById('kpi-highest'),
  kpiHighestMeta: document.getElementById('kpi-highest-meta'),
  kpiAirGround: document.getElementById('kpi-air-ground'),
  mapCountChip: document.getElementById('map-count-chip'),
  mapEmptyState: document.getElementById('map-empty-state'),
  tableCountChip: document.getElementById('table-count-chip'),
  tableSkeleton: document.getElementById('table-skeleton'),
  tableEmptyState: document.getElementById('table-empty-state'),
  tableContainer: document.getElementById('table-container'),
  tableBody: document.getElementById('flight-table-body'),
};

const rowMap = new Map();
const prevNumericValues = new Map();

function formatClock(timestamp) {
  if (!timestamp) return '--:--:--';
  return new Date(timestamp).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function flashChange(el, key, newNum) {
  const prevNum = prevNumericValues.get(key);
  if (Number.isFinite(newNum)) {
    prevNumericValues.set(key, newNum);
  }

  if (!Number.isFinite(prevNum) || !Number.isFinite(newNum) || prevNum === newNum) {
    return;
  }

  el.classList.remove('flash-up', 'flash-down');
  // Force reflow so rapid consecutive changes re-trigger CSS animation
  void el.offsetWidth;
  el.classList.add(newNum > prevNum ? 'flash-up' : 'flash-down');
}

function clearKpiSkeletons() {
  for (const el of [
    els.kpiTotal,
    els.kpiAvgAlt,
    els.kpiAvgSpeed,
    els.kpiFastest,
    els.kpiHighest,
    els.kpiAirGround,
  ]) {
    el.classList.remove('skeleton');
  }
}

export function updateCountdownAndStale(state) {
  if (!state) return;

  if (state.nextPollAt) {
    const remaining = Math.max(0, Math.ceil((state.nextPollAt - Date.now()) / 1000));
    els.nextCountdown.textContent = `${remaining}s`;
  }

  if (state.stale && state.lastSuccessAt) {
    const staleSec = Math.max(0, Math.round((Date.now() - state.lastSuccessAt) / 1000));
    els.liveBadge.className = 'live-pill stale';
    els.liveBadgeText.textContent = `STALE (${staleSec}s old)`;
  }
}

export function renderHeader(data, prevData) {
  if (data.bbox) {
    const { lamin, lamax, lomin, lomax } = data.bbox;
    const text = `OpenSky Network · Box ${lamin}–${lamax}°N, ${lomin}–${lomax}°E`;
    if (els.bboxLabel.textContent !== text) {
      els.bboxLabel.textContent = text;
    }
  }

  if (data.initializing) {
    els.liveBadge.className = 'live-pill';
    els.liveBadgeText.textContent = 'SYNCING';
  } else if (data.status === 'error') {
    els.liveBadge.className = 'live-pill error';
    els.liveBadgeText.textContent = 'OFFLINE';
  } else if (data.stale) {
    els.liveBadge.className = 'live-pill stale';
    els.liveBadgeText.textContent = `STALE (${data.staleSeconds}s old)`;
  } else {
    els.liveBadge.className = 'live-pill';
    els.liveBadgeText.textContent = 'LIVE';
  }

  const updateStr = formatClock(data.openskyTime || data.lastSuccessAt);
  if (els.lastUpdate.textContent !== updateStr) {
    els.lastUpdate.textContent = updateStr;
  }

  const creditsText =
    data.creditsRemaining !== null && data.creditsRemaining !== undefined
      ? data.creditsRemaining.toLocaleString()
      : '—';
  if (els.creditsRemaining.textContent !== creditsText) {
    els.creditsRemaining.textContent = creditsText;
    if (prevData && prevData.creditsRemaining !== data.creditsRemaining) {
      flashChange(els.creditsRemaining, 'credits', data.creditsRemaining);
    }
  }

  if (data.error) {
    els.statusBanner.textContent = data.stale
      ? `${data.error} Showing last good snapshot (${data.staleSeconds}s old).`
      : data.error;
    els.statusBanner.classList.remove('hidden', 'error');
    if (data.status === 'error') {
      els.statusBanner.classList.add('error');
    }
  } else {
    els.statusBanner.classList.add('hidden');
  }
}

export function renderBackendError(err) {
  els.liveBadge.className = 'live-pill error';
  els.liveBadgeText.textContent = 'DISCONNECTED';
  els.statusBanner.textContent = `Unable to reach local server (/api/flights): ${err.message}. Retrying…`;
  els.statusBanner.classList.remove('hidden');
  els.statusBanner.classList.add('error');
}

export function renderInsight(data) {
  if (data.initializing) return;

  const stats = data.stats || {};
  const total = stats.total || 0;

  if (total === 0) {
    els.insightText.textContent =
      'No aircraft are currently detected in this bounding box.';
    return;
  }

  const parts = [
    `${total} ${total === 1 ? 'aircraft is' : 'aircraft are'} in the area.`,
  ];

  const topCountry = stats.topCountries?.[0];
  if (topCountry) {
    parts.push(`Most are from ${topCountry.country} (${topCountry.count}).`);
  }

  if (stats.fastest) {
    const altPart =
      stats.fastest.altitude !== null
        ? ` at ${stats.fastest.altitude.toLocaleString()} m`
        : '';
    parts.push(
      `The fastest is ${stats.fastest.callsign} at ${stats.fastest.speedKmh.toLocaleString()} km/h${altPart}.`
    );
  }

  const insight = parts.join(' ');
  if (els.insightText.textContent !== insight) {
    els.insightText.textContent = insight;
  }
}

export function renderKpis(data) {
  if (data.initializing) return;
  clearKpiSkeletons();

  const stats = data.stats || {};
  const total = stats.total ?? 0;

  if (els.kpiTotal.textContent !== String(total)) {
    els.kpiTotal.textContent = String(total);
    flashChange(els.kpiTotal, 'kpi-total', total);
  }

  const avgAltText =
    stats.avgAltitude !== null && stats.avgAltitude !== undefined
      ? `${stats.avgAltitude.toLocaleString()} m`
      : '—';
  if (els.kpiAvgAlt.textContent !== avgAltText) {
    els.kpiAvgAlt.textContent = avgAltText;
    flashChange(els.kpiAvgAlt, 'kpi-avg-alt', stats.avgAltitude);
  }

  const avgSpeedText =
    stats.avgSpeedKmh !== null && stats.avgSpeedKmh !== undefined
      ? `${stats.avgSpeedKmh.toLocaleString()} km/h`
      : '—';
  if (els.kpiAvgSpeed.textContent !== avgSpeedText) {
    els.kpiAvgSpeed.textContent = avgSpeedText;
    flashChange(els.kpiAvgSpeed, 'kpi-avg-speed', stats.avgSpeedKmh);
  }

  if (stats.fastest) {
    const fastVal = stats.fastest.callsign;
    const fastMeta = `${stats.fastest.speedKmh.toLocaleString()} km/h · ${stats.fastest.origin_country}`;
    if (els.kpiFastest.textContent !== fastVal) {
      els.kpiFastest.textContent = fastVal;
    }
    if (els.kpiFastestMeta.textContent !== fastMeta) {
      els.kpiFastestMeta.textContent = fastMeta;
      flashChange(els.kpiFastest, 'kpi-fastest-speed', stats.fastest.speedKmh);
    }
  } else {
    els.kpiFastest.textContent = '—';
    els.kpiFastestMeta.textContent = 'No speed data';
  }

  if (stats.highest) {
    const highVal = stats.highest.callsign;
    const highMeta = `${stats.highest.altitude.toLocaleString()} m · ${stats.highest.origin_country}`;
    if (els.kpiHighest.textContent !== highVal) {
      els.kpiHighest.textContent = highVal;
    }
    if (els.kpiHighestMeta.textContent !== highMeta) {
      els.kpiHighestMeta.textContent = highMeta;
      flashChange(els.kpiHighest, 'kpi-highest-alt', stats.highest.altitude);
    }
  } else {
    els.kpiHighest.textContent = '—';
    els.kpiHighestMeta.textContent = 'No altitude data';
  }

  const airGroundText = `${stats.airborne ?? 0} / ${stats.onGround ?? 0}`;
  if (els.kpiAirGround.textContent !== airGroundText) {
    els.kpiAirGround.textContent = airGroundText;
    flashChange(els.kpiAirGround, 'kpi-airborne', stats.airborne);
  }

  els.mapCountChip.textContent = `${total} tracked`;
  els.mapEmptyState.classList.toggle('hidden', total > 0);
}

function getFlightStatus(plane) {
  if (plane.on_ground) return { label: 'On Ground', cls: 'ground' };
  if (plane.vertical_rate !== null && plane.vertical_rate > 1.5) {
    return { label: 'Climbing', cls: 'climbing' };
  }
  if (plane.vertical_rate !== null && plane.vertical_rate < -1.5) {
    return { label: 'Descending', cls: 'descending' };
  }
  return { label: 'Cruising', cls: 'airborne' };
}

function createRowCells(tr) {
  const cells = [];
  for (let i = 0; i < 7; i += 1) {
    const td = document.createElement('td');
    if (i === 0) td.className = 'callsign-cell mono';
    if (i >= 2 && i <= 5) td.className = 'num mono';
    tr.appendChild(td);
    cells.push(td);
  }
  const badge = document.createElement('span');
  badge.className = 'status-badge';
  cells[6].appendChild(badge);
  return { tr, cells, badge };
}

export function renderTable(data) {
  if (data.initializing) return;

  els.tableSkeleton.classList.add('hidden');
  const aircraft = Array.isArray(data.aircraft) ? data.aircraft : [];
  els.tableCountChip.textContent = `${aircraft.length} rows`;

  if (aircraft.length === 0) {
    els.tableContainer.classList.add('hidden');
    els.tableEmptyState.classList.remove('hidden');
    for (const entry of rowMap.values()) {
      entry.tr.remove();
    }
    rowMap.clear();
    return;
  }

  els.tableContainer.classList.remove('hidden');
  els.tableEmptyState.classList.add('hidden');

  const activeIds = new Set();

  for (const plane of aircraft) {
    activeIds.add(plane.icao24);
    let entry = rowMap.get(plane.icao24);

    if (!entry) {
      const tr = document.createElement('tr');
      entry = createRowCells(tr);
      rowMap.set(plane.icao24, entry);
    }

    const { cells, badge } = entry;
    const altText =
      plane.altitude !== null ? `${plane.altitude.toLocaleString()} m` : '—';
    const speedText =
      plane.speedKmh !== null ? `${plane.speedKmh.toLocaleString()} km/h` : '—';
    const headingText =
      plane.true_track !== null ? `${Math.round(plane.true_track)}°` : '—';
    const vrateText =
      plane.vertical_rate !== null
        ? `${plane.vertical_rate > 0 ? '+' : ''}${plane.vertical_rate.toFixed(1)} m/s`
        : '—';
    const status = getFlightStatus(plane);

    if (cells[0].textContent !== plane.callsign) cells[0].textContent = plane.callsign;
    if (cells[1].textContent !== plane.origin_country) {
      cells[1].textContent = plane.origin_country;
    }

    if (cells[2].textContent !== altText) {
      cells[2].textContent = altText;
      flashChange(cells[2], `row-${plane.icao24}-alt`, plane.altitude);
    }

    if (cells[3].textContent !== speedText) {
      cells[3].textContent = speedText;
      flashChange(cells[3], `row-${plane.icao24}-spd`, plane.speedKmh);
    }

    if (cells[4].textContent !== headingText) {
      cells[4].textContent = headingText;
    }

    if (cells[5].textContent !== vrateText) {
      cells[5].textContent = vrateText;
      flashChange(cells[5], `row-${plane.icao24}-vr`, plane.vertical_rate);
    }

    if (badge.textContent !== status.label) {
      badge.textContent = status.label;
      badge.className = `status-badge ${status.cls}`;
    }

    els.tableBody.appendChild(entry.tr);
  }

  for (const [icao24, entry] of rowMap.entries()) {
    if (!activeIds.has(icao24)) {
      entry.tr.remove();
      rowMap.delete(icao24);
      prevNumericValues.delete(`row-${icao24}-alt`);
      prevNumericValues.delete(`row-${icao24}-spd`);
      prevNumericValues.delete(`row-${icao24}-vr`);
    }
  }
}
