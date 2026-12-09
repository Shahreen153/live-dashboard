import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const OPENSKY_TOKEN_URL =
  'https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token';
const OPENSKY_STATES_URL = 'https://opensky-network.org/api/states/all';
const MAX_HISTORY = 60;
const TOKEN_REFRESH_MARGIN_MS = 60_000;
const REQUEST_TIMEOUT_MS = 25_000;
const MAX_BACKOFF_SECONDS = 120;

function parseBbox(rawBbox) {
  const fallback = { lamin: 29.5, lamax: 33.5, lomin: 72, lomax: 76 };
  if (!rawBbox) return fallback;

  const parts = rawBbox.split(',').map((part) => Number(part.trim()));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
    console.warn(`Invalid BBOX "${rawBbox}", falling back to default.`);
    return fallback;
  }

  const [lamin, lamax, lomin, lomax] = parts;
  if (lamin >= lamax || lomin >= lomax) {
    console.warn(`Invalid BBOX bounds "${rawBbox}", falling back to default.`);
    return fallback;
  }

  return { lamin, lamax, lomin, lomax };
}

const config = {
  port: Number(process.env.PORT) || 3000,
  clientId: (process.env.OPENSKY_CLIENT_ID || '').trim(),
  clientSecret: (process.env.OPENSKY_CLIENT_SECRET || '').trim(),
  bbox: parseBbox(process.env.BBOX),
  pollIntervalSeconds: Math.max(10, Number(process.env.POLL_INTERVAL_SECONDS) || 30),
};

// In-memory token cache
let cachedToken = null;
let tokenExpiresAt = 0;
let inFlightTokenPromise = null;

// In-memory flight state (shared across all visitors)
const state = {
  initializing: true,
  aircraft: [],
  stats: computeStats([]),
  history: [],
  openskyTime: null,
  lastSuccessAt: null,
  nextPollAt: null,
  creditsRemaining: null,
  lastError: null,
  consecutiveErrors: 0,
};

async function fetchAccessToken() {
  if (!config.clientId || !config.clientSecret) {
    throw new Error('Missing OPENSKY_CLIENT_ID or OPENSKY_CLIENT_SECRET in .env');
  }

  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: config.clientId,
    client_secret: config.clientSecret,
  });

  const response = await fetch(OPENSKY_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Token request failed (HTTP ${response.status})${detail ? `: ${detail.slice(0, 120)}` : ''}`);
  }

  const data = await response.json();
  if (!data.access_token) {
    throw new Error('Token response did not include access_token');
  }

  const expiresInSec = Number(data.expires_in) || 1800;
  cachedToken = data.access_token;
  tokenExpiresAt = Date.now() + Math.max(10, expiresInSec) * 1000 - TOKEN_REFRESH_MARGIN_MS;
  return cachedToken;
}

async function getValidToken(forceRefresh = false) {
  if (!forceRefresh && cachedToken && Date.now() < tokenExpiresAt) {
    return cachedToken;
  }

  if (!inFlightTokenPromise) {
    inFlightTokenPromise = fetchAccessToken().finally(() => {
      inFlightTokenPromise = null;
    });
  }

  return inFlightTokenPromise;
}

/**
 * Maps an OpenSky state vector array (per official REST API docs) to an object.
 * Indices: 0 icao24, 1 callsign, 2 origin_country, 3 time_position, 4 last_contact,
 * 5 longitude, 6 latitude, 7 baro_altitude, 8 on_ground, 9 velocity, 10 true_track,
 * 11 vertical_rate, 12 sensors, 13 geo_altitude, 14 squawk
 */
function parseStateVector(row) {
  const baroAlt = typeof row[7] === 'number' ? row[7] : null;
  const geoAlt = typeof row[13] === 'number' ? row[13] : null;
  const onGround = Boolean(row[8]);
  const altitude = baroAlt ?? geoAlt ?? (onGround ? 0 : null);
  const velocity = typeof row[9] === 'number' ? row[9] : null;
  const callsignRaw = typeof row[1] === 'string' ? row[1].trim() : '';

  return {
    icao24: row[0],
    callsign: callsignRaw || String(row[0] || '').toUpperCase(),
    hasCallsign: Boolean(callsignRaw),
    origin_country: row[2] || 'Unknown',
    time_position: typeof row[3] === 'number' ? row[3] : null,
    last_contact: typeof row[4] === 'number' ? row[4] : null,
    longitude: typeof row[5] === 'number' ? row[5] : null,
    latitude: typeof row[6] === 'number' ? row[6] : null,
    baro_altitude: baroAlt,
    on_ground: onGround,
    velocity,
    speedKmh: velocity !== null ? Math.round(velocity * 3.6) : null,
    true_track: typeof row[10] === 'number' ? row[10] : null,
    vertical_rate: typeof row[11] === 'number' ? row[11] : null,
    geo_altitude: geoAlt,
    altitude: altitude !== null ? Math.round(altitude) : null,
    squawk: typeof row[14] === 'string' ? row[14] : null,
  };
}

function computeStats(aircraft) {
  const total = aircraft.length;
  let airborne = 0;
  let onGround = 0;
  let altSum = 0;
  let altCount = 0;
  let speedSum = 0;
  let speedCount = 0;
  let fastest = null;
  let highest = null;

  const countryCounts = new Map();
  const altitudeBands = {
    ground: 0,
    below3000: 0,
    mid3000to9000: 0,
    above9000: 0,
  };

  for (const plane of aircraft) {
    if (plane.on_ground) {
      onGround += 1;
      altitudeBands.ground += 1;
    } else {
      airborne += 1;
      if (plane.altitude !== null) {
        if (plane.altitude < 3000) altitudeBands.below3000 += 1;
        else if (plane.altitude <= 9000) altitudeBands.mid3000to9000 += 1;
        else altitudeBands.above9000 += 1;
      }
    }

    if (!plane.on_ground && plane.altitude !== null) {
      altSum += plane.altitude;
      altCount += 1;
    }

    if (plane.speedKmh !== null && !plane.on_ground) {
      speedSum += plane.speedKmh;
      speedCount += 1;
    }

    if (
      plane.speedKmh !== null &&
      (!fastest || plane.speedKmh > fastest.speedKmh)
    ) {
      fastest = {
        icao24: plane.icao24,
        callsign: plane.callsign,
        speedKmh: plane.speedKmh,
        altitude: plane.altitude,
        origin_country: plane.origin_country,
      };
    }

    if (
      plane.altitude !== null &&
      (!highest || plane.altitude > highest.altitude)
    ) {
      highest = {
        icao24: plane.icao24,
        callsign: plane.callsign,
        altitude: plane.altitude,
        speedKmh: plane.speedKmh,
        origin_country: plane.origin_country,
      };
    }

    const country = plane.origin_country || 'Unknown';
    countryCounts.set(country, (countryCounts.get(country) || 0) + 1);
  }

  const topCountries = Array.from(countryCounts.entries())
    .map(([country, count]) => ({ country, count }))
    .sort((a, b) => b.count - a.count || a.country.localeCompare(b.country))
    .slice(0, 8);

  return {
    total,
    airborne,
    onGround,
    avgAltitude: altCount > 0 ? Math.round(altSum / altCount) : null,
    avgSpeedKmh: speedCount > 0 ? Math.round(speedSum / speedCount) : null,
    fastest,
    highest,
    topCountries,
    altitudeBands,
  };
}

async function requestStatesWithAuth(retried = false) {
  const token = await getValidToken(retried);
  const url = new URL(OPENSKY_STATES_URL);
  url.searchParams.set('lamin', String(config.bbox.lamin));
  url.searchParams.set('lamax', String(config.bbox.lamax));
  url.searchParams.set('lomin', String(config.bbox.lomin));
  url.searchParams.set('lomax', String(config.bbox.lomax));

  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (response.status === 401 && !retried) {
    cachedToken = null;
    tokenExpiresAt = 0;
    return requestStatesWithAuth(true);
  }

  return response;
}

async function pollOpenSky() {
  let nextDelayMs = config.pollIntervalSeconds * 1000;

  try {
    const response = await requestStatesWithAuth(false);

    const remainingHeader = response.headers.get('x-rate-limit-remaining');
    if (remainingHeader !== null) {
      const parsedRemaining = Number(remainingHeader);
      if (Number.isFinite(parsedRemaining)) {
        state.creditsRemaining = parsedRemaining;
      }
    }

    if (response.status === 429) {
      const retryHeader = Number(response.headers.get('x-rate-limit-retry-after-seconds'));
      const retrySec =
        Number.isFinite(retryHeader) && retryHeader > 0
          ? retryHeader
          : Math.max(config.pollIntervalSeconds * 2, 60);
      nextDelayMs = retrySec * 1000;
      state.consecutiveErrors += 1;
      state.lastError = `OpenSky rate limit reached (HTTP 429). Retrying in ${retrySec}s.`;
      console.warn(state.lastError);
    } else if (!response.ok) {
      state.consecutiveErrors += 1;
      const backoffSec = Math.min(
        config.pollIntervalSeconds * Math.pow(2, state.consecutiveErrors),
        MAX_BACKOFF_SECONDS
      );
      nextDelayMs = backoffSec * 1000;
      state.lastError = `OpenSky returned HTTP ${response.status}. Backing off for ${backoffSec}s.`;
      console.warn(state.lastError);
    } else {
      const data = await response.json();
      const rawStates = Array.isArray(data.states) ? data.states : [];
      const aircraft = rawStates
        .map(parseStateVector)
        .sort((a, b) => {
          if (a.on_ground !== b.on_ground) return a.on_ground ? 1 : -1;
          return (b.altitude ?? -1) - (a.altitude ?? -1);
        });

      const now = Date.now();
      const stats = computeStats(aircraft);

      state.aircraft = aircraft;
      state.stats = stats;
      state.openskyTime = typeof data.time === 'number' ? data.time * 1000 : now;
      state.lastSuccessAt = now;
      state.lastError = null;
      state.consecutiveErrors = 0;

      state.history.push({
        timestamp: now,
        count: stats.total,
        airborne: stats.airborne,
        onGround: stats.onGround,
      });
      if (state.history.length > MAX_HISTORY) {
        state.history = state.history.slice(-MAX_HISTORY);
      }
    }
  } catch (err) {
    state.consecutiveErrors += 1;
    const backoffSec = Math.min(
      config.pollIntervalSeconds * Math.pow(2, state.consecutiveErrors),
      MAX_BACKOFF_SECONDS
    );
    nextDelayMs = backoffSec * 1000;
    state.lastError = `${err.message || 'Network error contacting OpenSky'}. Retrying in ${backoffSec}s.`;
    console.warn(`OpenSky poll error: ${state.lastError}`);
  } finally {
    state.initializing = false;
    state.nextPollAt = Date.now() + nextDelayMs;
    setTimeout(pollOpenSky, nextDelayMs);
  }
}

const app = express();

// Serve only public frontend assets (never expose .env, server.js, etc.)
app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});
app.use('/css', express.static(path.join(__dirname, 'css')));
app.use('/js', express.static(path.join(__dirname, 'js')));

app.get('/api/flights', (_req, res) => {
  const now = Date.now();
  const staleSeconds = state.lastSuccessAt
    ? Math.max(0, Math.round((now - state.lastSuccessAt) / 1000))
    : 0;
  const isAgedOut =
    state.lastSuccessAt !== null &&
    staleSeconds > config.pollIntervalSeconds * 2 + 15;
  const stale = !state.initializing && (state.lastError !== null || isAgedOut);

  let status = 'ok';
  if (state.initializing) status = 'initializing';
  else if (state.lastError && state.lastSuccessAt === null) status = 'error';
  else if (stale) status = 'stale';

  res.setHeader('Cache-Control', 'no-store');
  res.json({
    status,
    initializing: state.initializing,
    stale,
    staleSeconds,
    error: state.lastError,
    openskyTime: state.openskyTime,
    lastSuccessAt: state.lastSuccessAt,
    nextPollAt: state.nextPollAt,
    pollIntervalSeconds: config.pollIntervalSeconds,
    creditsRemaining: state.creditsRemaining,
    bbox: config.bbox,
    aircraft: state.aircraft,
    stats: state.stats,
    history: state.history,
  });
});

app.listen(config.port, () => {
  console.log(`Live Flight Dashboard listening on http://localhost:${config.port}`);
  console.log(
    `Polling OpenSky BBOX=${config.bbox.lamin},${config.bbox.lamax},${config.bbox.lomin},${config.bbox.lomax} every ${config.pollIntervalSeconds}s`
  );
  pollOpenSky();
});
