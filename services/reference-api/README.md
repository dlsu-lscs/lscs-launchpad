# LSCS Launchpad Reference API (Pilot Target)

Minimal, zero-dependency Node.js 24 service used as the disposable Golden Path target (`reference-api-dev`) for Launchpad readiness, identity, revision, and rollback verification.

## Endpoints

All responses return `application/json; charset=utf-8` with `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`.

- `GET /healthz` (alias `/health/live`) — liveness probe (`{ ok: true, service, environment, revision, [digest] }`).
- `GET /readyz` (alias `/health/ready`) — Launchpad readiness verifier contract (`{ ready: true, service, environment, revision, [digest] }`); switches to HTTP `503` (`ready: false`) on `SIGTERM`/`SIGINT`.
- `GET /` — metadata and endpoint list.

## Immutable Identity

- `BUILD_REVISION` must be a full 40-character lowercase Git commit SHA passed at build time and baked read-only into `/app/build-info.json` (`0444`, owned by `root:root`). Runtime environment variables cannot override it.
- `ARTIFACT_DIGEST` is optional at runtime (an OCI image cannot embed its own manifest digest without a hash cycle). When set to a valid `sha256:<64 hex>` value matching the deployed digest, `/readyz` echoes it.
- `APP_ENV` (default `development`), `PORT` (default `8080`), and `SERVICE_ID` (default `reference-api-dev`) match Launchpad's `requiredConfigKeys` contract.

## Local Test

```bash
node --test services/reference-api/server.test.mjs
```
