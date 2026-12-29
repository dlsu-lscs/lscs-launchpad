# Immutable Artifact Publishing & Release Manifest

Launchpad builds, scans, attests, and publishes container images exclusively on GitHub-hosted CI runners. Neither developer workstations nor the target VPS build production images.

## Exact-Artifact Flow (`.github/workflows/ci.yml`)

1. **PRs and pushes (`dev`, `staging`, `main`)**
   - `api`, `web`, and `secrets` run with `permissions: {}` default-deny and `contents: read`.
   - `containers` builds `lscs-launchpad-api:ci` and `lscs-launchpad-web:ci` with OCI labels (`org.opencontainers.image.title`, `source`, `revision`, `created`), scans **those exact images** with pinned Trivy (`CRITICAL,HIGH`, `ignore-unfixed: true`, `exit-code: "1"`), and emits CycloneDX SBOMs (`sbom-api.cdx.json`, `sbom-web.cdx.json`).
2. **Trusted `dev` branch pushes only (`github.event_name == 'push' && github.ref == 'refs/heads/dev'`)**
   - Initial publishing is restricted exclusively to `dev`. `staging` and `main` releases remain disabled until development acceptance and environment-specific Web build configuration are finalized.
   - `containers` records each scanned image ID (`api-image-id.txt`, `web-image-id.txt`) alongside the exact scanned image tarballs (`docker save`) as 1-day artifacts.
   - `publish` (gated on `needs: [api, web, secrets, containers]`, never executed on `pull_request`) fails closed if `vars.NEXT_PUBLIC_API_URL` is empty, equals the placeholder `https://api.example.invalid`, or does not use `https://`.
   - It then loads the exact tarballs (`docker load`, **zero rebuild**), asserts the loaded image IDs match the scanned IDs byte-for-byte, pushes immutable tags (`<branch>-<shortsha>` and `sha-<fullsha>`, **no `:latest`**) to:
     - `ghcr.io/dlsu-lscs/launchpad-api`
     - `ghcr.io/dlsu-lscs/launchpad-web`
   - **Authoritative identifiers:** Always deploy by immutable `@sha256:` digest (validated against `^sha256:[a-f0-9]{64}$`), not by tag.
   - Attests Sigstore build provenance via `actions/attest-build-provenance` bound to each published `@sha256:` digest.
   - Uploads `release-manifest.json` (90-day retention) binding `environment`, `commitSha`, `branch`, `ciRunId`, `ciRunUrl`, `imageId`, `immutableRef` digests, baked `nextPublicApiUrl`, SBOM filenames, and the reference pilot provenance requirement.

## Verifying Published Artifacts

```bash
# Inspect OCI revision label and digest
docker buildx imagetools inspect ghcr.io/dlsu-lscs/launchpad-api@sha256:<digest>

# Verify GitHub build provenance attestation
gh attestation verify oci://ghcr.io/dlsu-lscs/launchpad-api@sha256:<digest> \
  --owner dlsu-lscs
```

## Reference Pilot Artifact Plan (`reference-api-dev`)

The minimal zero-dependency pilot target lives at [`services/reference-api/`](../services/reference-api/) and is built, smoke-tested, Trivy-scanned, SBOM-archived, attested, and published on `push` to `dev` by `.github/workflows/reference-api.yml`:
1. Bakes the 40-character `BUILD_REVISION` commit SHA read-only into `/app/build-info.json` (`0444`, `root:root`) and sets `org.opencontainers.image.revision`.
2. Smoke-tests the non-root container (`USER node`) against `GET /readyz` verifying `ready === true`, `service`, and baked `revision`.
3. Scans with pinned Trivy (`CRITICAL,HIGH`, `ignore-unfixed: true`, `exit-code: "1"`) and uploads `sbom-reference-api.cdx.json` (`30`-day retention).
4. Publishes the exact scanned image to `ghcr.io/dlsu-lscs/launchpad-reference-api` with immutable `@sha256:` digest, Sigstore build provenance attestation, and `reference-api-release-manifest.json` (`90`-day retention).
5. Register `ghcr.io/dlsu-lscs/launchpad-reference-api` (without tag/digest) in Launchpad's `DOKPLOY_IMAGE_REPO_MAP` and keep `REQUIRE_ARTIFACT_DIGEST=true`.

## Build-Time Web Configuration

`apps/web/Dockerfile` embeds `NEXT_PUBLIC_API_URL` at build time. Configure the GitHub repository variable `NEXT_PUBLIC_API_URL` to the finalized dev API HTTPS origin before merging PR #2 into `dev`; `publish` fails closed if it is unset, non-HTTPS, or left at the placeholder `https://api.example.invalid`. Runtime env updates do not modify compiled static client bundles.
