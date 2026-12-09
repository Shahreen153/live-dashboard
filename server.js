import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildFlightsPayload,
  getConfig,
  pollOpenSkyOnce,
} from './lib/opensky.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const config = getConfig();

async function pollLoop() {
  const nextDelayMs = await pollOpenSkyOnce();
  setTimeout(pollLoop, nextDelayMs);
}

const app = express();

// Serve only public frontend assets (never expose .env, server.js, etc.)
app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});
app.use('/css', express.static(path.join(__dirname, 'css')));
app.use('/js', express.static(path.join(__dirname, 'js')));

app.get('/api/flights', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(buildFlightsPayload());
});

app.listen(config.port, () => {
  console.log(`Live Flight Dashboard listening on http://localhost:${config.port}`);
  console.log(
    `Polling OpenSky BBOX=${config.bbox.lamin},${config.bbox.lamax},${config.bbox.lomin},${config.bbox.lomax} every ${config.pollIntervalSeconds}s`
  );
  pollLoop();
});
