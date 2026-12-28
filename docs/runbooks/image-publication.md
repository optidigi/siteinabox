# Image verification and publication

Canonical `ci.yml` builds and smoke-tests all six owned images on pull
requests, main pushes and manual verification runs. It uses read-only permissions,
no registry login and no registry cache exports. Trusted main runs additionally
retain the verified TAR archives; pull request runs retain no archive. `pnpm publication:check` protects this boundary and tests
the publication admission checks. The canonical CI image matrix and
`required-ci` remain required evidence; see
[CI](ci.md).

## Producers and admission

The application matrix remains CMS, renderer and landing. The CMS verifier also
builds the owned PostgreSQL recipe, runs its lifecycle/recovery contract and uses
those bytes for actual CMS migration/restart/logical-restore checks. Its trusted
main run exports a separate `image-postgres` artifact. The existing parallel
worker job exports `image-exchange-worker`; it is built and tested in its own job.

The same CMS producer builds `ops/cloudflared/Dockerfile` and exports `image-cloudflared`: Cloudflare's own
image, pinned by digest, set to run as a normal user. The check runs both tunnel configurations without
network access and confirms the health command and a clean stop.

The vendor PostgreSQL image is a build/rehearsal input, not the production image
being promoted. Production Compose files and the image digests they run are in Optidigi/infra.

Each archive has a receipt with the commit, CI run, archive SHA-256 and test results. Publication requires
all of them to match and always covers all six images of one commit. Vulnerabilities are handled by the
[security scan](../dependency-security.md), not by the receipts.

## Verify

With the repository Node/pnpm toolchain and a local Docker engine, commit the
source and run `pnpm image:verify cms`, `pnpm image:verify renderer` or
`pnpm image:verify site`. The command rejects dirty source. It creates only its
uniquely named containers/network and temporary database/media, then cleans them
up. It never connects to application provider accounts. CMS jobs are disabled
and AI uses mocks. The renderer bundles its existing deterministic host-routing
fixture into the disposable container before importing the actual server entry.
The harness checks the configured production command and retains the governed
Node entrypoint. Its mock CMS stays on container loopback and the test port binds only host
loopback; qualification needs no host-gateway access or firewall changes. The landing image runs its actual Nginx health contract.

Each successful run writes an archive and JSON evidence under ignored
`artifacts/`: full source SHA, local image ID, archive SHA-256, smoke result and
workflow run/attempt. Evidence also records the exact Node build version and LTS
marker, plus the measured packaged Node LTS marker for CMS/renderer. Landing
records a null Node runtime marker because it serves through Nginx. Missing or
mismatched LTS evidence rejects archive admission; older Current-era archives
must be replaced by verification of a reviewed LTS source before promotion.
Recheck official support at the actual release/deployment time. Hosted image workflows retain these as immutable Actions
artifacts for seven days. Publication must happen while they exist; `publish-images`
retains its own evidence for 90 days. Reverify if an archive expires.

Landing verification accepts a synthetic analytics project token when the
public build token is unavailable (for example, fork PRs). Its evidence is then
marked unpublishable. A publishable landing archive must have been built with
the configured public `POSTHOG_PROJECT_TOKEN`; runtime provider keys never enter
the image. Changing a build input requires a fresh verified archive.

## Publish and release

`publish-images.yml` runs after every successful `ci` push run on main (or by
dispatch with a `verification_run_id`, which also moves `:main` to that commit).
Before it logs in to the registry, `node scripts/publish-image.mjs verify`
requires:

- a successful main `ci.yml` run whose source is an ancestor of main, with every
  canonical job (all test partitions, all image variants and `required-ci`)
  completed green; missing, failed, cancelled or skipped work blocks;
- for each of the six images, archive bytes, source, image, run and attempt that
  match the receipt, a passed packaged smoke and publishable build inputs.

`node scripts/publish-image.mjs push` then re-checks each archive, loads it,
checks the loaded image ID against the archive identity and pushes
`ghcr.io/optidigi/siteinabox-<image>:sha-<full-source-sha>` and `:main`. It never
rebuilds, exports registry caches or deploys. `published-<image>.json` records the
immutable registry digest and run and is retained for 90 days. The checks run
from the trusted main workflow revision; inputs never select executable code.
A re-run pushes the same bytes again and is safe.

Production follows `:stable`, which only `release.yml` moves: it re-tags the `sha-<commit>`
manifests of one commit as `:stable` (same digests, no rebuild) and moves the git tag `stable`.
Run it from Actions for current main or a full main SHA (an older commit is a rollback), push a
`v*` tag for a new release, or let the weekday schedule release green Renovate-only changes confined to
`AUTO_PATHS`. The server then deploys the release, normally within 10 minutes
([infra release channels](https://github.com/optidigi/infra#release-channels)).

Each path requires, before the first write:

- the commit is on main;
- the latest main `ci.yml` push or dispatch run for that exact commit succeeded;
- the publication of that run succeeded, and neither run was rerun during the check;
- all six images exist as `sha-<commit>` with that commit as their revision label.

A `v*` tag is for a new release only: it runs the `release.yml` of the tagged commit, which an old
commit may not have in its current form. Roll back through Actions → release. GitHub does not let the
job move the git tag `stable` to a commit whose workflow files differ from main's; the images are
then released and the run summary gives the command to move the tag by hand.

The manifests are copied unchanged. The emergency override cannot bypass these checks. Rollback
does not depend on workflow artifacts, so their 90-day expiry does not limit it. A backfill also
moves the `:main` registry tag.

Before re-tagging, it runs the [security scan](../dependency-security.md) on the commit's
`sha-<commit>` images and lockfile, and re-tags only the digests that were scanned. A `v*` tag runs the
workflow file of the tagged commit, so an old commit would run an old gate; use Actions → release instead.
See [production server](production-server.md#releasing).

### Emergency rollback past the security scan

A rollback to an older commit can fail on today's findings. If production must roll back anyway:

1. Actions → release → Run workflow, with `commit` set to the commit to restore.
2. Set `override_reason` to why, including the incident or issue link.

The scan still runs and reports but does not block. Your name, the reason and the findings are written to
the run summary and the `security-scan` artifact. Then fix forward. Scheduled runs and tag pushes ignore
the override.

The override still needs a finished scan of every image, so it fails too when the CISA list, Trivy's database
or GHCR is down. Then roll back in the infra repository: in `apps/siteinabox-{cms,renderer,landing}/prod.env`,
remove the `TRACK_` lines and put the previous image digests back. While GHCR is down this only works if the
server still has those images. Restore the `TRACK_` lines afterwards, or
production stops following releases.

## Database image

`ops/postgres/Dockerfile` is the official PostgreSQL image on Alpine, plus Alpine's current security fixes.
The official image includes a helper, `gosu`, built with an old Go version that has known vulnerabilities.
We replace it with Alpine's `su-exec`, which does the same job: start as root, then continue as `postgres`.

CI compares the image with the official one (server version, collations, ICU version and available
extensions) and moves a filled database from 18.4 to it. Renovate never merges a change to this image.
Before merging one:

- Read the PostgreSQL release notes of every version in between for `REINDEX` or other manual steps.
- Keep the Alpine version (`-alpine3.24`) the same in a minor update. A new Alpine changes ICU, which can
  change sort order and then needs a `REINDEX` of text indexes.
- A new major version needs its own migration plan.

PostgreSQL 18.7 is waiting for this review: it fixes security problems, and its notes ask to check some
indexes for corruption.

## When publications overlap

Only one publication waits at a time: when several merges land quickly, an older waiting run is cancelled and
the newest commit is published. Dispatch `publish-images` with the older CI run ID if its `sha-` images are
needed.

## Bootstrap and installed controls

Source policy is not evidence of installed protection. Before the first
publication-affecting merge, inventory all active/queued/waiting publishers and
historical reruns. Old workflow definitions can still publish. Prepare any
necessary live containment for explicit owner approval: stop new invocations of
the three old publishers, cancel pending old runs and prevent historical retries
from obtaining package-write credentials. Do not assume this PR cancels old runs.
Do not disable canonical CI or weaken any existing required check/review.

For the baseline publishers, all registry paths use Docker setup/login/build
actions. A repository Actions allowlist permitting GitHub-owned actions and
`pnpm/action-setup@*`, with other verified creators disabled, blocks these old
definitions (including historical retries) while preserving canonical CI and
the new Docker-CLI verification/publication paths. Inventory and cancel existing
pending publishers first, because a policy change cannot undo a running push.
Read back effective settings after the approved operation and recheck the queue
before merging. Keep the Docker actions excluded after bootstrap; adding them
back would reopen historical publisher paths. This policy is a live control
proposal until separately approved and installed. Preserve running Amicare
images, container configuration, data, domains and access throughout.
