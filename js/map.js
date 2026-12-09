const EARTH_RADIUS_METERS = 6_371_000;
const CORRECTION_DURATION_MS = 650;
const MAX_DEAD_RECKONING_AGE_MS = 90_000;

let map = null;
let bboxLayer = null;
let bboxFitted = false;
const markers = new Map();
const prefersReducedMotion = () =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function createPlaneIcon(heading, onGround) {
  const angle = Number.isFinite(heading) ? Math.round(heading) : 0;
  const fill = onGround ? '#94a3b8' : '#38bdf8';
  const stroke = onGround ? '#1e293b' : '#082f49';

  return L.divIcon({
    className: 'plane-icon-wrapper',
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -14],
    html: `
      <svg class="plane-svg" width="28" height="28" viewBox="0 0 24 24"
           style="transform: rotate(${angle}deg);" aria-hidden="true">
        <path
          d="M12 2L14.3 9.2L21 12.5L21 14.3L14.2 12.6L13.8 18.2L16.5 20.1L16.5 21.6L12 20.3L7.5 21.6L7.5 20.1L10.2 18.2L9.8 12.6L3 14.3L3 12.5L9.7 9.2L12 2Z"
          fill="${fill}"
          stroke="${stroke}"
          stroke-width="1.1"
          stroke-linejoin="round"
        />
      </svg>
    `,
  });
}

function buildPopupHtml(plane) {
  const altText =
    plane.altitude !== null ? `${plane.altitude.toLocaleString()} m` : 'N/A';
  const speedText =
    plane.speedKmh !== null ? `${plane.speedKmh.toLocaleString()} km/h` : 'N/A';
  const trackText =
    plane.true_track !== null ? `${Math.round(plane.true_track)}°` : 'N/A';

  return `
    <div class="plane-popup">
      <div class="plane-popup-title">${escapeHtml(plane.callsign)}</div>
      <div class="plane-popup-row"><span>Country</span><strong>${escapeHtml(plane.origin_country)}</strong></div>
      <div class="plane-popup-row"><span>Altitude</span><strong>${escapeHtml(altText)}</strong></div>
      <div class="plane-popup-row"><span>Speed</span><strong>${escapeHtml(speedText)}</strong></div>
      <div class="plane-popup-row"><span>Heading</span><strong>${escapeHtml(trackText)}</strong></div>
    </div>
  `;
}

export function initMap() {
  map = L.map('flight-map', {
    center: [31.5, 74.0],
    zoom: 7,
    zoomControl: true,
  });

  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 18,
    attribution: '&copy; OpenStreetMap contributors',
  }).addTo(map);
}

function ensureBboxOverlay(bbox) {
  if (!map || !bbox) return;

  const bounds = [
    [bbox.lamin, bbox.lomin],
    [bbox.lamax, bbox.lomax],
  ];

  if (!bboxLayer) {
    bboxLayer = L.rectangle(bounds, {
      color: '#38bdf8',
      weight: 1.5,
      opacity: 0.45,
      dashArray: '6 6',
      fillOpacity: 0.03,
      interactive: false,
    }).addTo(map);
  }

  if (!bboxFitted) {
    map.fitBounds(bounds, { padding: [18, 18] });
    bboxFitted = true;
  }
}

export function updateMap(aircraft, bbox, snapshotChanged, lastSuccessAt) {
  if (!map) return;
  ensureBboxOverlay(bbox);

  const seen = new Set();
  const now = performance.now();
  const reducedMotion = prefersReducedMotion();

  for (const plane of aircraft) {
    if (
      !Number.isFinite(plane.latitude) ||
      !Number.isFinite(plane.longitude)
    ) {
      continue;
    }

    seen.add(plane.icao24);
    const heading = Number.isFinite(plane.true_track)
      ? Math.round(plane.true_track)
      : 0;
    const popupSig = `${plane.callsign}|${plane.origin_country}|${plane.altitude}|${plane.speedKmh}|${heading}`;
    const existing = markers.get(plane.icao24);

    if (!existing) {
      const marker = L.marker([plane.latitude, plane.longitude], {
        icon: createPlaneIcon(heading, plane.on_ground),
        title: `${plane.callsign} (${plane.origin_country})`,
      }).addTo(map);

      marker.bindPopup(buildPopupHtml(plane));

      markers.set(plane.icao24, {
        marker,
        curLat: plane.latitude,
        curLon: plane.longitude,
        velocity: plane.velocity,
        trueTrack: plane.true_track,
        onGround: plane.on_ground,
        heading,
        lastSuccessAt: lastSuccessAt || Date.now(),
        popupSig,
        anim: null,
      });
      continue;
    }

    existing.velocity = plane.velocity;
    existing.trueTrack = plane.true_track;
    existing.lastSuccessAt = lastSuccessAt || existing.lastSuccessAt;

    if (existing.heading !== heading || existing.onGround !== plane.on_ground) {
      existing.heading = heading;
      existing.onGround = plane.on_ground;
      existing.marker.setIcon(createPlaneIcon(heading, plane.on_ground));
    }

    if (existing.popupSig !== popupSig) {
      existing.popupSig = popupSig;
      existing.marker.setPopupContent(buildPopupHtml(plane));
    }

    if (snapshotChanged) {
      const distLat = Math.abs(existing.curLat - plane.latitude);
      const distLon = Math.abs(existing.curLon - plane.longitude);

      if (reducedMotion || (distLat < 0.00001 && distLon < 0.00001)) {
        if (existing.rafId) {
          window.cancelAnimationFrame(existing.rafId);
          existing.rafId = null;
        }
        existing.curLat = plane.latitude;
        existing.curLon = plane.longitude;
        existing.anim = null;
        existing.marker.setLatLng([plane.latitude, plane.longitude]);
      } else {
        if (existing.rafId) {
          window.cancelAnimationFrame(existing.rafId);
          existing.rafId = null;
        }
        existing.anim = {
          startLat: existing.curLat,
          startLon: existing.curLon,
          targetLat: plane.latitude,
          targetLon: plane.longitude,
          startTime: now,
          duration: CORRECTION_DURATION_MS,
        };
        runGentleCorrection(existing);
      }
    }
  }

  for (const [icao24, entry] of markers.entries()) {
    if (!seen.has(icao24)) {
      if (entry.rafId) window.cancelAnimationFrame(entry.rafId);
      entry.marker.remove();
      markers.delete(icao24);
    }
  }
}

function runGentleCorrection(entry) {
  const step = (frameNow) => {
    if (!entry.anim) return;
    const elapsed = frameNow - entry.anim.startTime;
    const t = Math.min(1, elapsed / entry.anim.duration);
    const eased = 1 - Math.pow(1 - t, 3);

    entry.curLat =
      entry.anim.startLat + (entry.anim.targetLat - entry.anim.startLat) * eased;
    entry.curLon =
      entry.anim.startLon + (entry.anim.targetLon - entry.anim.startLon) * eased;

    entry.marker.setLatLng([entry.curLat, entry.curLon]);

    if (t < 1) {
      entry.rafId = window.requestAnimationFrame(step);
    } else {
      entry.anim = null;
      entry.rafId = null;
    }
  };

  entry.rafId = window.requestAnimationFrame(step);
}

/**
 * Advances airborne aircraft positions smoothly every second via dead reckoning.
 */
export function tickDeadReckoning(dtSeconds = 1) {
  if (!map || markers.size === 0) return;
  const now = Date.now();

  for (const entry of markers.values()) {
    if (
      entry.anim ||
      entry.onGround ||
      !Number.isFinite(entry.velocity) ||
      entry.velocity <= 0 ||
      !Number.isFinite(entry.trueTrack)
    ) {
      continue;
    }

    if (entry.lastSuccessAt && now - entry.lastSuccessAt > MAX_DEAD_RECKONING_AGE_MS) {
      continue;
    }

    const distance = entry.velocity * dtSeconds;
    const trackRad = (entry.trueTrack * Math.PI) / 180;
    const latRad = (entry.curLat * Math.PI) / 180;

    const dLat = ((distance * Math.cos(trackRad)) / EARTH_RADIUS_METERS) * (180 / Math.PI);
    const cosLat = Math.max(0.1, Math.cos(latRad));
    const dLon =
      ((distance * Math.sin(trackRad)) / (EARTH_RADIUS_METERS * cosLat)) *
      (180 / Math.PI);

    entry.curLat += dLat;
    entry.curLon += dLon;
    entry.marker.setLatLng([entry.curLat, entry.curLon]);
  }
}
