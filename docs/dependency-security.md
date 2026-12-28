# Dependency and release security

One script, [`scripts/security-scan.sh`](../scripts/security-scan.sh), runs [Trivy](https://trivy.dev) and
decides what blocks. One file, [`.trivyignore.yaml`](../.trivyignore.yaml), holds the waivers. Renovate
brings the updates. The owner approved this set-up on 28 December 2026.

## What blocks where

| Finding | CI (pull requests, main) | Release (`:stable`) |
|---|---|---|
| Known to be exploited ([CISA list](https://www.cisa.gov/known-exploited-vulnerabilities-catalog)), any severity | Blocks, no waiver possible | Blocks, no waiver possible |
| Critical, with or without a fix | Blocks | Blocks |
| High or unknown severity, with a fix | Reported | Blocks |
| Base system that no longer gets security fixes | Reported | Blocks |
| High or unknown severity, no fix yet | Reported | Reported |
| Moderate and low | Counted | Counted |

- **CI** scans the production dependencies in `pnpm-lock.yaml` and all six built images. CI must be green
  before images are published, and nothing is published that CI did not build and test.
- **Release** scans the published images and lockfile of the commit again with today's data, using the
  script and waivers on main, and moves `:stable` only to the image digests it scanned.
- **Weekly**, `dependency-security.yml` scans what production runs with the release rules. It keeps one
  issue open while something in it would block a release.

If the scanner, its database or a target is unavailable, or no packages are found in a target, the scan
fails. If only the CISA list is unavailable, CI continues with a warning and a release fails.

## When something blocks

1. Update the package or base image. Look for the Renovate pull request first.
2. If there is no usable update, find out whether the finding applies to us. If it does not, or the risk is
   acceptable for a short time, add it to `.trivyignore.yaml`:
   - name the exact package and version (`purls`), so an update ends the waiver;
   - give the checked reason in `statement`;
   - set `expired_at` at most 30 days ahead. After that date it blocks again.
3. Never waive something only to get green.

A production emergency that needs a rollback past the scan:
[image publication](runbooks/image-publication.md#emergency-rollback-past-the-security-scan).

## Run it yourself

```bash
scripts/security-scan.sh release pnpm-lock.yaml ghcr.io/optidigi/siteinabox-cms:stable
```

This needs `trivy` (the version in `.github/actions/security-scan/Dockerfile`), `jq` and `curl`. Reports go
to `artifacts/security/`.

## Limits

- Trivy finds known vulnerabilities in packages it recognises. It cannot see libraries compiled into a
  binary without build information, such as the OpenSSL inside Node.js. Renovate updates those programs.
- Trivy does not see the PostgreSQL server (compiled from source) or Node.js in the CMS image. A clean scan
  says nothing about them: follow the [PostgreSQL](https://www.postgresql.org/support/security/) and
  [Node.js](https://nodejs.org/en/blog/vulnerability) security releases separately. PostgreSQL 18.7 is planned
  as its own release ([database image](runbooks/image-publication.md#database-image)).
- Development-only dependencies are not scanned, because they do not reach production.
