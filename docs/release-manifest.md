# Immutable Artifact Publishing & Release Manifest

Launchpad builds, scans, attests, and publishes container images exclusively on GitHub-hosted CI runners. Neither developer workstations nor the target VPS build production images.

## Exact-Artifact Flow (`.github/workflows/ci.yml`)

1. **PRs and pushes (`dev`, `staging`, `main`)**
   - `api`, `web`, and `secrets` run with `permissions: {}` default-deny and `contents: read`.
   - `containers` builds `lscs-launchpad-api:ci` and `lscs-launchpad-web:ci` with OCI labels (`org.opencontainers.image.title`, `source`, `revision`, `created`), scans **those exact images** with pinned Trivy (`CRITICAL,HIGH`, `ignore-unfixed: true`, `exit-code: "1"`), and emits CycloneDX SBOMs (`sbom-api.cdx.json`, `sbom-web.cdx.json`).
2. **Trusted branch pushes only (`dev`, `staging`, `main`)**
   - `containers` exports the exact scanned image tarballs (`docker save`) as 1-day artifacts.
   - `publish` (gated on `needs: [api, web, secrets, containers]`, never executed on `pull_request`) loads those exact tarballs (`docker load`, **zero rebuild**), pushes immutable tags (`<branch>-<shortsha>` and `sha-<fullsha>`, **no `:latest`**) to:
     - `ghcr.io/dlsu-lscs/launchpad-api`
     - `ghcr.io/dlsu-lscs/launchpad-web`
   - Attests Sigstore build provenance via `actions/attest-build-provenance` bound to each published `@sha256:` digest.
   - Uploads `release-manifest.json` (90-day retention) binding `commitSha`, `branch`, `ciRunId`, `ciRunUrl`, both `immutableRef` digests, SBOM filenames, and the reference pilot provenance requirement.

## Verifying Published Artifacts

```bash
# Inspect OCI revision label and digest
docker buildx imagetools inspect ghcr.io/dlsu-lscs/launchpad-api@sha256:<digest>

# Verify GitHub build provenance attestation
gh attestation verify oci://ghcr.io/dlsu-lscs/launchpad-api@sha256:<digest> \
  --owner dlsu-lscs
```

## Reference Pilot Artifact Plan (`reference-api-dev`)

Before executing live dispatch tests (`T07`), the disposable pilot target `reference-api-dev` must follow the same immutable provenance contract:
1. Build off-VPS on GitHub Actions with `org.opencontainers.image.revision` set to the reviewed source commit SHA.
2. Scan with pinned Trivy (`CRITICAL,HIGH`, exit non-zero on fixable vulnerabilities) and archive a CycloneDX SBOM.
3. Publish to its dedicated GHCR repository (e.g. `ghcr.io/dlsu-lscs/<reference-repo>`) with immutable `@sha256:` digest.
4. Register the repository path (without tag/digest) in Launchpad's `DOKPLOY_IMAGE_REPO_MAP` and keep `REQUIRE_ARTIFACT_DIGEST=true`.

## Build-Time Web Configuration

`apps/web/Dockerfile` embeds `NEXT_PUBLIC_API_URL` at build time. Configure repository variable `NEXT_PUBLIC_API_URL` per target environment (or build a dedicated environment image) before promoting `staging`/`main`; runtime env updates do not modify compiled static client bundles.
