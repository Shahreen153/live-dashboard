import {
  buildFlightsPayload,
  ensureFreshForServerless,
} from '../lib/opensky.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  await ensureFreshForServerless();
  const payload = buildFlightsPayload();

  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json(payload);
}
