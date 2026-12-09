# Live Flight Dashboard (OpenSky Network)

A read-only, auto-updating single-page live flight radar dashboard powered by the [OpenSky Network REST API](https://openskynetwork.github.io/opensky-api/rest.html). When you open the page, aircraft positions, telemetry KPIs, charts, and the flight table appear and update automatically—no clicking, searching, or refreshing required.

---

## Architecture Overview

- **Single Shared Backend Loop (`server.js`)**: Node.js + Express runs **one** background polling loop using `async/await` and self-scheduling `setTimeout` every `POLL_INTERVAL_SECONDS` (default `30`s). It caches the OAuth2 access token, tracks `X-Rate-Limit-Remaining`, handles `429` retry headers and `403`/`5xx` exponential backoff, and stores the latest snapshot plus up to 60 historical snapshots in memory.
- **Zero Extra Credits per Visitor**: Visitors only poll the local `/api/flights` endpoint every 3 seconds. Whether 1 or 100 people view the dashboard, OpenSky is only queried once per `POLL_INTERVAL_SECONDS`.
- **Smooth Dead Reckoning (`js/map.js`)**: Between 30-second OpenSky updates, airborne aircraft markers advance every second using ground speed (`velocity` in m/s) and heading (`true_track` in degrees), then gently interpolate to the exact reported position when fresh data arrives.
- **Secret Protection**: `OPENSKY_CLIENT_ID` and `OPENSKY_CLIENT_SECRET` stay strictly in `.env` on the server and are never sent to the browser.

---

## 1. How to Sign Up & Create an OAuth2 API Client

OpenSky removed basic username/password authentication in March 2026 and now requires the **OAuth2 Client Credentials** flow:

1. Create a free account (or log in) at [opensky-network.org](https://opensky-network.org/).
2. Open your **Account** page.
3. Under API clients, create a new **API client**.
4. Copy your generated `client_id` and `client_secret`.

The backend exchanges these credentials at:
`https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token`
and refreshes the Bearer token automatically before its 30-minute expiry.

---

## 2. Free Limits & Simple Credit Math

Per the OpenSky Network REST API documentation:

- **Anonymous users**: 400 credits/day
- **Registered users**: **4,000 credits/day** (8,000/day for active ADS-B feeders)
- **Cost per `/states/all` call** depends on bounding box area (`(lamax - lamin) × (lomax - lomin)`):
  - `≤ 25 sq°`: **1 credit**
  - `25 – 100 sq°`: **2 credits**
  - `100 – 400 sq°`: **3 credits**
  - `> 400 sq°` or global: **4 credits**

### Why the default box fits inside 4,000 credits/day

- Default box (`BBOX=29.5,33.5,72,76`, Lahore / Punjab):
  `4° × 4° = 16 sq°` → **1 credit per call**
- Polled every `30` seconds:
  `86,400 seconds/day ÷ 30 seconds = 2,880 calls/day`
- `2,880 calls × 1 credit = 2,880 credits/day` — comfortably below the 4,000 daily limit, leaving ~1,120 credits of headroom.

---

## 3. How to Run Locally

1. Ensure **Node.js** (v18+ recommended) is installed.
2. Copy `.env.example` to `.env` and fill in your OpenSky credentials:
   ```env
   OPENSKY_CLIENT_ID=your_client_id
   OPENSKY_CLIENT_SECRET=your_client_secret
   BBOX=29.5,33.5,72,76
   POLL_INTERVAL_SECONDS=30
   PORT=3000
   ```
3. Install dependencies and start the server:
   ```bash
   npm install
   npm start
   ```
4. Open [http://localhost:3000](http://localhost:3000) in your browser.

---

## 4. Switching to a Bigger Area (All of Pakistan)

To monitor all of Pakistan, update `.env`:

```env
BBOX=23.5,37,60.8,77.8
POLL_INTERVAL_SECONDS=90
```

**Why `90` seconds?**
- Area: `(37 - 23.5) × (77.8 - 60.8) = 13.5 × 17 = 229.5 sq°` → **3 credits per call**
- Polls per day: `86,400 ÷ 90 = 960 calls/day`
- Daily credits: `960 × 3 = 2,880 credits/day` (still safely under 4,000/day!)

Restart the server after editing `.env`.

---

## 5. Deployment (Vercel & 403 / Hyperscaler IP Blocks)

### Deploying to Vercel
This repo includes `api/flights.js`, `vercel.json`, and `.vercelignore` (which keeps `.env` and `id.env` out of deployments):

1. Push the project to a GitHub repository (or install the Vercel CLI with `npm i -g vercel`).
2. Import the repository on [vercel.com](https://vercel.com) (Framework Preset: **Other**, Root Directory: `./`).
3. In Vercel **Project Settings → Environment Variables**, add:
   - `OPENSKY_CLIENT_ID`
   - `OPENSKY_CLIENT_SECRET`
   - `BBOX` = `29.5,33.5,72,76`
   - `POLL_INTERVAL_SECONDS` = `30`
4. Deploy. Static files (`index.html`, `css/`, `js/`) are served by Vercel CDN and `/api/flights` runs via `api/flights.js`.

### Important 403 / Serverless Note
OpenSky actively blocks or rate-limits traffic from major cloud/hyperscaler IP ranges such as AWS and Vercel serverless functions (which often results in **HTTP 403** errors), and serverless functions do not keep a continuous in-memory 60-snapshot background loop across cold starts.

- **Test locally first** to verify your credentials and bounding box work cleanly.
- If your Vercel deployment receives **403** errors from OpenSky, deploy the persistent Node/Express backend (`node server.js`) to **Render**, **Railway**, or **Fly.io** instead, or run it locally.

---

## 6. Quick Notes (In Simple Words)

- **`fetch`**: A built-in function in JavaScript and Node.js used to make HTTP requests (like asking OpenSky for flight data or asking our own `/api/flights` endpoint for the latest snapshot). It returns a Promise that resolves once the server responds.
- **`async / await`**: Cleaner syntax for working with Promises. Marking a function `async` lets you write `await fetch(...)` so the code pauses at that line until the network response arrives—making asynchronous code read like normal top-to-bottom steps and letting `try / catch` handle network errors cleanly.
- **`setTimeout` vs `setInterval`**:
  - `setInterval(fn, 30000)` fires blindly every 30 seconds even if the previous network request is still hanging, which can cause overlapping requests to pile up.
  - Self-scheduling `setTimeout` waits for the current `async` request to finish (inside a `finally` block) *before* scheduling the next run. That guarantees only one request is in flight at a time and makes it easy to adjust the delay dynamically when backing off after a `429` or network error.
