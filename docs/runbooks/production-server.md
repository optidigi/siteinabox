# Production server (since 30 November 2026)

Production runs from the private **Optidigi/infra** repository. The server
applies reviewed revisions after separate host approval. Change deployed
configuration through infra.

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

[Infra #129](https://github.com/optidigi/infra/pull/129) retires permanent staging
once the approved incremental sync removes the CMS, renderer and landing
Compose projects. Check `bin/status`, `last-sync.json` and the host's running
and stopped Compose inventory to confirm the cutover.
[Infra rollout guide](https://github.com/optidigi/infra/blob/main/docs/staging-rollout.md)

In [Infra → Actions → Staging](https://github.com/optidigi/infra/actions/workflows/staging.yml),
dispatch **Rehearse** on `main` for `siteinabox`. Select a full qualified commit
SHA whose independently verified publication receipt and six immutable digests
are in the infra catalog. The private CI slot runs the CMS, renderer, landing
site and Postgres together. Check the run log for fresh migrations, two synthetic
tenants, publish and republish, the renderer callback, CMS recreation and cleanup
of the disposable containers, network and database volume.
[Siteinabox rehearsal fixture](https://github.com/optidigi/infra/blob/main/staging/fixtures/siteinabox/README.md)

The rehearsal provides no persistent preview. The tunnel and Exchange worker
images are checked as receipt inventory. Live tunnels, Cloudflare Access,
DNS/TLS, provider delivery, Exchange worker testing with a fake provider and
predecessor upgrade and recovery checks need separate evidence. Use an approved
integration window for live provider checks.

## Releasing

Every image is one package, `ghcr.io/optidigi/siteinabox-<image>` (cms, renderer, site, postgres, exchange-worker,
cloudflared), with three kinds of tags.

| Tag | Moved by | Purpose |
|---|---|---|
| `sha-<full commit>` | `publish-images.yml`, for every green commit on `main` | release and rollback input |
| `main` | `publish-images.yml`, after green main CI or a qualified backfill | published build reference |
| `stable` | `release.yml` | proposes production pins |

1. Merge to `main`. After canonical `ci` passes, `publish-images.yml` pushes the archives CI verified (no
   rebuild) as `sha-<commit>` and `main`.
2. Release: Actions → **release** moves `stable` to the `sha-<commit>` images of current `main`, or of the
   full main SHA you enter. Manual runs, current-policy `v*` tags and weekday 09:00 UTC Renovate runs
   require the [same six verified digests](image-publication.md#publish-and-release). Automatic releases
   require changes confined to dependency files. A successful release marks the commit with Git tag `stable`.
3. Use [separate host approval](https://github.com/optidigi/infra/blob/main/docs/host-approval.md)
   for the exact infra revision. After sync, check all three live infra stacks against the six
   digests, including both tunnel consumers. From outside the host, run
   `bin/verify-live siteinabox-cms siteinabox-renderer siteinabox-landing` from the infra checkout.
   Registry updates are sequential. On partial failure freeze tracking, reconcile the whole set
   to the last verified release and check database compatibility before resuming. Use the
   rehearsal run log to establish rehearsal evidence.

Before every prod deploy the server dumps the Postgres database (`_snapshots/`, last 3 kept), then waits for
the healthchecks and rolls back automatically if they fail.

## Edge and origin protection

All traffic reaches the server through Cloudflare Tunnels; the server publishes no web ports. Traefik admits only
requests from the tunnel (`cloudflare-only@file`), so the Authenticated Origin Pull (AOP) client certificate in
[platform-origin-authentication.md](platform-origin-authentication.md) is no longer used in production. The
`ops/traefik/*` files and the compose files under `apps/*/` in this repository describe the earlier setup and
local runs; the deployed definitions are in Optidigi/infra.
