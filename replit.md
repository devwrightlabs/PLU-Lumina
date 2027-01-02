# PLU-Lumina

PLU-Lumina is DevWright Labs' non-custodial, read-only Pi safety toolkit. It checks links, contracts, and public wallet information, and tracks wallets and unlocks. It never holds user funds. Pricing is in Pi only. **Powered by PegPay.** Contact: devwrightlabs@gmail.com.

## Repository layout

- `artifacts/lumina/`: React and Vite web app.
- `cloudflare/worker/`: Cloudflare Worker `plu-lumina`, the production API, backed by Cloudflare D1.
- `artifacts/api-server/`: Express API server for local development and tests.
- `artifacts/lumina-mobile/`: Expo mobile app, currently **PARKED**.
- `artifacts/mockup-sandbox/`: UI prototyping sandbox.
- `lib/`: shared API, database, and Studio core packages.
- `scripts/`: repository and deployment checks.

## Run locally

From the repository root:

```sh
pnpm install --frozen-lockfile
PORT=4311 pnpm --filter @workspace/api-server run dev
```

In a second terminal, start the web app at http://localhost:4173:

```sh
PORT=4173 BASE_PATH=/ pnpm --filter @workspace/lumina run dev
```

Vite forwards `/api` to the local API on port 4311. The API uses in-process PGlite when `DATABASE_URL` is unset, or PostgreSQL when it is a PostgreSQL URL. Signing in requires `LUMINA_JWT_SECRET`. Keep secrets out of the repository.

Checks and production build:

```sh
pnpm run typecheck
node --experimental-strip-types --test artifacts/lumina/test/*.test.mjs
pnpm --filter @workspace/studio-core test
node scripts/check-no-unverified-auth.mjs
PORT=4173 BASE_PATH=/ NODE_ENV=production pnpm --filter @workspace/lumina run build
```

`pnpm run build` runs the typecheck and then builds all workspace packages.

## Deployment

Every change goes through the CTO Ship Gate before deployment. Run deployments one at a time from a clean checkout of the approved main commit, and record the previous deployment for rollback.

- **Web:** Cloudflare Pages project `plu-lumina-app`, deployed from `artifacts/lumina/dist/public`. The output includes `_worker.js` (API proxy, 404 handling, and security headers), `_routes.json` (paths that invoke the Pages worker), and `_headers` (security and content-type headers). Vite generates `_headers` from its own rules and the static rules in `public/_headers`.
  ```sh
  cd artifacts/lumina
  wrangler pages deploy dist/public --project-name plu-lumina-app --branch main --commit-hash COMMIT_SHA
  ```
- **API:** Cloudflare Worker `plu-lumina`, configured by `cloudflare/worker/wrangler.toml`. Its `PEGPAY` service binding connects to `pi-gateway`, and `DB` connects to D1. Pages calls this Worker through the `UPSTREAM` binding.

After deployment, run the post-deploy check from the repository root:

```sh
node scripts/postdeploy-check.mjs https://plu-lumina-app.pages.dev
```

## Pi authentication

Every signed-in session requires the client to call `Pi.authenticate`, then the server to verify the resulting access token with Pi's `/v2/me` through `POST /api/v1/auth/pi`. There are no username-only sign-ins. Guests can use the public read-only tools without signing in.

One exception remains in the Worker: while `LUMINA_SANDBOX` is `true` and deposits are disabled, `POST /api/v1/auth/sandbox-demo` creates separate demo sessions without Pi authentication. The web app does not call this endpoint.

CI runs `node scripts/check-no-unverified-auth.mjs` to detect unverified sign-in code.

The mobile app is **PARKED**. It must not ship until it uses the same verified Pi sign-in and passes the CTO Ship Gate.

## UI

Use only visual assets supplied by people. Wait for Brenden's reference materials before doing real UI design.
