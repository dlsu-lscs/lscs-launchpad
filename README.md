# LSCS Launchpad

Internal Developer Platform for the La Salle Computer Society (LSCS) Technology Division — a thin, governed Golden Path portal and API (*From idea to deployment*).

> **Pre-production status:** Verified locally against PostgreSQL 18, Better Auth `1.7.32`, Express `5.3.0`, and Next.js `16.5.3`. Live Google OAuth credentials, LSCS Core v3 integration, and Dokploy dispatch require explicit organizational provisioning and configuration.

## Monorepo Layout

| Path | Purpose |
|---|---|
| `packages/shared/` | Shared Zod schemas, intent SHA-256 hashing, and OWASP `sanitizeReturnPath`. |
| `apps/api/` | Node `24` LTS + Express `5` API, Drizzle ORM + PostgreSQL `18`, Better Auth `1.7.32`, Core v3 `IdentityPort`, preflight/dispatch/reconcile/readiness workflow. |
| `apps/web/` | Next.js `16.5.3` (`output: 'standalone'`), React `19.3.1`, Tailwind v4, Light/Dark/System UI, collapsible sidebar, `react-icons`. |
| `tests/e2e/` | Reproducible headless browser E2E suite (`governed-workflow.mjs`). |

## Local Development & Verification (Node.js 24 LTS)

### 1. Prerequisites
- **Node.js `24` LTS** (`>=24.16.0 <25`, see `.nvmrc`) and `npm`
- **Docker** (for local PostgreSQL 18 and optional container verification)
- **Chrome / Chromium / Edge** (for `npm run test:e2e`; override with `CHROME_PATH`)

### 2. Install & Start PostgreSQL 18
```powershell
npm ci --ignore-scripts
docker compose up -d --wait db
```
Local database binds strictly to `127.0.0.1:5436` (`launchpad_dev`, local-only nonproduction credentials in `compose.yaml`).

### 3. Migrate & Seed Synthetic Services
```powershell
$env:DATABASE_URL = 'postgresql://launchpad_app:local-only-not-prod@127.0.0.1:5436/launchpad_dev'
$env:IDENTITY_PROVIDER = 'fixture'
npm run db:migrate --workspace=@lscs-launchpad/api
node apps/api/src/db/seed.ts
```

### 4. Run Automated Checks
```powershell
npm run typecheck
$env:TEST_DATABASE_URL = 'postgresql://launchpad_app:local-only-not-prod@127.0.0.1:5436/launchpad_dev'
$env:DATABASE_URL = $env:TEST_DATABASE_URL
npm test
npm audit --omit=dev --audit-level=high
```

### 5. Run Local API + Standalone Web & E2E Suite
For **local nonproduction fixture sign-in** (disabled and dead-code-eliminated in production builds):
```powershell
# Terminal 1 — API (Better Auth + PostgreSQL 18)
$env:NODE_ENV = 'development'
$env:DATABASE_URL = 'postgresql://launchpad_app:local-only-not-prod@127.0.0.1:5436/launchpad_dev'
$env:ALLOWED_ORIGIN = 'http://127.0.0.1:3000'
$env:BETTER_AUTH_URL = 'http://127.0.0.1:4100'
$env:BETTER_AUTH_SECRET = '<generate-32+-random-chars>'
$env:IDENTITY_PROVIDER = 'fixture'
node apps/api/src/server.ts

# Terminal 2 — Web (nonproduction E2E build)
$env:NEXT_PUBLIC_ENABLE_FIXTURE_AUTH = 'true'
$env:NEXT_PUBLIC_API_URL = 'http://127.0.0.1:4100'
npm run build:web
Copy-Item -Recurse -Force apps\web\.next\static apps\web\.next\standalone\apps\web\.next\static
Copy-Item -Recurse -Force apps\web\public apps\web\.next\standalone\apps\web\public
$env:NODE_ENV = 'production'; $env:HOSTNAME = '127.0.0.1'; $env:PORT = '3000'
node apps/web/.next/standalone/apps/web/server.js

# Terminal 3 — E2E + WCAG 2.1 AA + responsive suite
npm run test:e2e
```
Omit `NEXT_PUBLIC_ENABLE_FIXTURE_AUTH` for production web builds (`apps/web/Dockerfile` omits it by default).

### 6. Build Production Containers
```powershell
docker build -f apps/api/Dockerfile -t lscs-launchpad-api:verify .
docker build --build-arg NEXT_PUBLIC_API_URL=https://<api-host> -f apps/web/Dockerfile -t lscs-launchpad-web:verify .
```
*(In production, set `NODE_ENV=production`, `IDENTITY_PROVIDER=core-v3`, `CORE_API_URL`, `CORE_API_KEY`, `DATABASE_URL`, `ALLOWED_ORIGIN`, `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_ID`, and `GOOGLE_CLIENT_SECRET` via your secret manager.)*

## Licenses

- Bundled font files in `apps/web/public/fonts/` retain their original **SIL Open Font License 1.1 (`OFL-1.1`)** notices.
- Repository root license selection is **pending explicit organizational approval** (*Apache-2.0* is recommended for consistency with related LSCS services).
