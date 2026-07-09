# XE Mass Payments — Prototype

React + Vite frontend with a real Express + SQLite (`node:sqlite`) backend, built for the XE Mass Payments product assessment. Upload validation, FX pricing, maker-checker approval, and the audit trail are all enforced server-side — nothing is mocked in the UI. See `Write-up.pdf` for the product write-up (assumptions, key decisions & trade-offs, what's next).

## Run it locally

```
npm install
npm run dev        # frontend, http://localhost:5173 (proxies /api to the backend)
npm run server      # backend, http://localhost:8787, in a second terminal
```

Or both at once: `npm run dev:all`.

## Build & run in production mode

```
npm run build   # builds the frontend into dist/
npm start        # serves dist/ AND the API from one process, http://localhost:8787
```

## Tests

```
npm test
```

## Deployment

Deployed as a single Node service (`render.yaml`) — the server serves the built frontend and the API from the same origin, since the frontend's `/api/...` calls are relative. The SQLite file is **not** on persistent storage on the free plan, so it resets on every deploy/restart — an accepted limitation for a demo, matching how this app already resets locally in development.
