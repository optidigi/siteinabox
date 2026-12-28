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
   [same checks](image-publication.md#publish-and-release). Automatic releases require changes confined
   to dependency files. A successful release marks the commit with Git tag `stable`.
3. The server pins the new digests in infra and deploys them, normally within 10 minutes. Check the live
   sites.

Roll back with Actions → **release** and an older `commit`, not with a `v*` tag (tags are for new releases
only: they run the `release.yml` of the tagged commit). Check that the database is still compatible first. Registry tags move one at a time, so if a release run fails partway, run it again.

Before every prod deploy the server dumps the Postgres database (`_snapshots/`, last 3 kept), then waits for
the healthchecks. If a deploy fails, it restores the previous version and emails the owner.

## Edge and origin protection

All traffic reaches the server through Cloudflare Tunnels; the server publishes no web ports. Traefik admits only
requests from the tunnel (`cloudflare-only@file`), so the Authenticated Origin Pull (AOP) client certificate in
[platform-origin-authentication.md](platform-origin-authentication.md) is no longer used in production. The
`ops/traefik/*` files and the compose files under `apps/*/` in this repository describe the earlier setup and
local runs; the deployed definitions are in Optidigi/infra.
