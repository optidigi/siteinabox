# Production server (since 30 November 2026)

Production runs from the private **Optidigi/infra** repository. Change deployed configuration there:
a merge to infra `main` deploys once its `validate` check passes. Releases, deploys and rollback are
described in [infra release channels](https://github.com/optidigi/infra#release-channels).

## Where things are

| | Prod |
|---|---|
| CMS (admin) | `admin.siteinabox.nl` |
| Landing site | `siteinabox.nl`, `www` |
| Customer sites (renderer) | customer domains via the renderer's own tunnel `siteinabox-renderer-prod` |
| Definition | `apps/siteinabox-{cms,renderer,landing}/compose.yaml` + `prod.env` |
| Secrets | `secrets/siteinabox-*/prod.env` and `prod.files/` (sops-encrypted) |
| Data | `/srv/data/siteinabox-cms/prod/{postgres,payload}` |

## Rehearse on CI

There is no permanent staging. Before a risky change, run infra → Actions → **Rehearsal** with
product `siteinabox` and the commit to test. See
[rehearsals](https://github.com/optidigi/infra/blob/main/docs/staging.md). Check live tunnels,
Cloudflare Access, DNS/TLS and provider delivery separately. To try a small app by hand, run it
locally ([local development](local-development.md)).

## Releasing

Every image is one package, `ghcr.io/optidigi/siteinabox-<image>` (cms, renderer, site, postgres, exchange-worker,
cloudflared), with three kinds of tags.

| Tag | Moved by | Purpose |
|---|---|---|
| `sha-<full commit>` | `publish-images.yml`, for every green commit on `main` | release and rollback input |
| `main` | `publish-images.yml`, after green main CI or a qualified backfill | published build reference |
| `stable` | `release.yml` | production |

1. Merge to `main`. After `ci` passes, `publish-images.yml` pushes the archives CI verified (no
   rebuild) as `sha-<commit>` and `main`.
2. Release: Actions → **release** moves `stable` to the `sha-<commit>` images of current `main`, or of the
   full main SHA you enter. Manual runs, `v*` tags and weekday 09:00 UTC Renovate runs make the
   [same checks](image-publication.md#publish-and-release). A weekday run
   releases by itself only when every change since the last release came from Renovate and none touches the
   database image or a package that owns database tables (Payload, `pg`, Drizzle, Better Auth), and Node.js keeps its major version.
   A successful release marks the commit with Git tag `stable`.
3. The server pins the new digests in infra and deploys them, normally within 10 minutes. Check the live
   sites.

Roll back with Actions → **release** and an older `commit`, not with a `v*` tag (tags are for new releases
only: they run the `release.yml` of the tagged commit). Check that the database is still compatible first. Registry tags move one at a time, so if a release run fails partway, run it again.

**Every release, automatic ones included, briefly restarts the database container.** Each build gives all six
images a new digest, also when nothing in the database image changed. The CMS has no database for those seconds.

Before every prod deploy the server dumps the Postgres database (`_snapshots/`, last 3 kept), then waits for
the healthchecks. If a deploy fails, it restores the previous version and emails the owner.

### When the server rejects a release

The server will not try the rejected images again, but the next release has new images and would bring the
fault back. So:

1. **Pause automatic releases first:** `git fetch origin main && git push -f origin origin/main:refs/tags/release-hold`
2. Find the cause (the email and the container logs) and fix it on `main`.
3. Release current `main` by hand: Actions → **release**. That also ends the pause.

## Edge and origin protection

All traffic reaches the server through Cloudflare Tunnels; the server publishes no web ports. Traefik admits only
requests from the tunnel (`cloudflare-only@file`).
