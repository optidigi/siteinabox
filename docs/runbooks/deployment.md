# Production configuration and operations

How production is released, deployed and rolled back is in [production server](production-server.md). The
compose files, environment values and secrets live in Optidigi/infra. This page explains what the settings
mean and how to do the occasional operational tasks. `apps/cms/.env.example` lists every CMS setting.

## Settings

`TURNSTILE_SECRET_KEY` is the private key for the Cloudflare widget named
`Site in a Box contact form`. Keep it only in the CMS stack secret environment;
the landing image contains only the public site key. Contact submissions fail
closed with `503` when the secret is absent, so set it before releasing the
protected form. Use Cloudflare's dummy site key and dummy secret for local and
browser tests rather than allowing localhost on the production widget.

Apply and verify the PostHog privacy baseline after configuring the project:

```bash
pnpm --dir apps/cms posthog:sync-settings
pnpm --dir apps/cms posthog:check-settings
```

The sync enforces IP anonymization, disables project-level browser autocapture,
console capture, session recording, heatmaps and dead-click capture, and audits
our 396-day event-age ceiling. The daily
`.github/workflows/posthog-privacy-audit.yml` check requires an explicit project
cleanup policy of at most 11 months and a fresh aggregate with zero queryable
events older than 396 days. Project:read and query:read are required. Mutable
privacy drift, missing/invalid settings, failed/cached/incomplete queries and
over-age events fail. Query-window fields are informational; provider-managed
cleanup is relied upon without independent physical-deletion proof, as clarified
by the owner on 2026-11-04. See SIAB-002 and the PostHog runbook.

Keep Payload job autorun enabled in the long-lived CMS process. Setting
`PAYLOAD_DISABLE_JOBS_AUTORUN=1` disables legal re-acceptance email delivery as
well as other scheduled maintenance and is not valid for the normal VPS
deployment. Legal notices use `EMAIL_FROM` and the configured Cloudflare Email
Sending transport, with `info@siteinabox.nl` as reply-to and support contact.
For a reviewed manual retry after correcting a permanent address/provider
failure, run the production-shipped command with the delivery id or stable key:

```bash
docker exec siteinabox-cms-prod-web-1 node /app/dist-runtime/retry-legal-notification.bundled.mjs <delivery-id-or-notification-key>
```

The command refuses sent/cancelled deliveries and preserves the attempt count;
the scheduled worker performs the actual resend and records a new mail-log row.

Leave provider credentials blank until the Google, Microsoft, and Apple apps are
registered. A login page renders a provider button only when its credentials
are complete and the exact request host is listed in the matching
`SIAB_<PROVIDER>_OAUTH_CALLBACK_HOSTS` value. Add a host only after registering
`https://<host>/api/auth/callback/<provider>` with that provider. Normal tenant
admin hosts still support magic-link authentication dynamically from Payload;
`BETTER_AUTH_ALLOWED_HOSTS` is not OAuth callback evidence.
Set `BETTER_AUTH_API_KEY` only after connecting the existing SIAB app/project in
the Better Auth Infrastructure dashboard. Leave `BETTER_AUTH_API_URL` and
`BETTER_AUTH_KV_URL` blank unless the dashboard gives environment-specific
overrides. This deploy path enables only the dashboard/audit `dash()` bridge;
Better Auth Infrastructure transactional email, SMS, and Sentinel remain
disabled until the paid plan and production setup are ready.
`BETTER_AUTH_API_KEY` is optional Better Auth Infrastructure integration; it is
not a replacement for `BETTER_AUTH_SECRET`.

`SIAB_RENDERER_API_TOKEN` is the shared bearer token for the generic renderer's
snapshot lookup. Use the same value in the renderer stack. In production, the
CMS snapshot endpoint rejects requests when this token is missing or incorrect.
`SITE_URL` should match the public CMS/admin origin where runtime metadata or
absolute URLs need the CMS origin. Better Auth also uses this value as the
canonical fallback for magic-link URLs when `BETTER_AUTH_URL` is unset.
CMS and preview auth routes normalize forwarded host/proto headers before
handing requests to Better Auth, so Better Auth's native magic-link URL
generation uses the public admin or preview origin instead of the container
bind host.
Cloudflare Email Sending is the canonical mail path. Runtime delivery prefers
Cloudflare's REST Email Sending API over HTTPS using `CLOUDFLARE_ACCOUNT_ID`
and the dedicated mail-scoped `CLOUDFLARE_EMAIL_API_TOKEN`, with `EMAIL_FROM`
as the platform sender. The DNS/zone automation token is never reused to send
mail. SMTP via `CLOUDFLARE_EMAIL_SMTP_TOKEN` is the fallback when the REST mail
token is absent and outbound `smtps://smtp.mx.cloudflare.net:465` is reachable.
The [outbound mail contract](../contracts/email.md) defines configuration-only
health diagnostics, acceptance versus delivery and indeterminate outcomes.
Read it before retrying uncertain mail or rolling back its enum migration;
health readiness never sends a test message.
This path covers
platform/admin messages, Better Auth CMS and preview magic links, intake
internal notifications, privacy exports, preview handoff mail, and any other
platform-sender mail. Tenant generated-site form notifications use the tenant's
verified sender, normally `noreply@mail.<tenant-domain>`, after
`tenants.emailSending.status` is verified.

The same Cloudflare API env used for DNS automation also provisions and
refreshes optional tenant-branded Email Sending subdomains: set
`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, and optionally
`CLOUDFLARE_API_BASE_URL`. Sender creation and verification are reconciled
asynchronously and never hold the website offline. Until a tenant sender is
verified, transactional and form-notification mail uses the configured
platform `EMAIL_FROM`; `tenants.emailSending` continues to expose the truthful
pending or failed branded-sender state.

Appointment runtime operations are disabled by default per tenant. Before
enabling a tenant schedule, set both appointment encryption keys and confirm
that the next approved privacy release describes appointment data, Cloudflare
transactional mail, and any optional Google Calendar or Microsoft Graph
processing. Calendar OAuth callbacks use the dedicated callback-host env when
set, otherwise the existing provider OAuth host allowlist. Register the exact
CMS host and callback path with each provider; never accept a wildcard host.

Appointment records are retained for 90 days after the appointment ends by
default and may be configured per tenant between 30 and 730 days. The daily
purge task removes expired appointments and their dependent outboxes and
appointment-linked mail metadata; OAuth state expires after ten minutes.
Tenant deletion cascades the appointment ledger, notification deliveries,
calendar events, connections, and OAuth state. Monitor the appointment
notification and calendar task logs and the
existing operational-alerts collection for retry exhaustion. Do not rotate
either appointment key without a reviewed re-encryption/rollback procedure;
old encrypted values cannot be recovered with a new key.

Mail sends write metadata-only `mail-logs` when the caller supplies Payload,
and important or repeated failures upsert `operational-alerts`. These
collections are super-admin-only and must not contain rendered subjects, bodies,
tokens, or secrets.
Mollie checkout uses the hosted Payments API and the webhook route
`/api/payments/mollie/webhook`. Keep `MOLLIE_API_KEY` and any optional webhook
signing secret in deployment secrets only; `.env.example` intentionally contains
no real values. The payment gate is satisfied by Mollie `paid` webhooks or a
super-admin manual waiver. Paid customer checkout provisions the selected
domain through Cloudflare and OpenProvider when the domain order is ready, but
payment completion never publishes or activates a site by itself. The checkout
collects customer holder details and creates OpenProvider owner/admin contact
handles per customer; deployment env only supplies the SIAB/Optidigi
technical/billing contact handles.
Cloudflare edge automation requires an account id, API token, and the two
dedicated Tunnel UUIDs. The token needs Tunnel Edit, Zone Read/Edit, DNS Edit,
and SSL/Certificates Read. The CMS job derives each
`<UUID>.cfargotunnel.com` target, owns exact apex/`www`/`admin` ingress and DNS,
and fails closed on unowned record conflicts.
`RESEND_API_KEY` is obsolete after the Cloudflare Email Sending mail-path change and
should not be carried forward into the production `.env`.

Current production environment requirements:

| Area | Required action |
| --- | --- |
| Postgres | Keep existing production `POSTGRES_PASSWORD` and derived `DATABASE_URI`; do not recreate the DB. |
| Payload | Keep existing `PAYLOAD_SECRET`. |
| Super admin | Keep `SUPER_ADMIN_DOMAIN=siteinabox.nl`. |
| PostHog | Keep existing `POSTHOG_*` values; fill missing project token/id/API key only when analytics/admin sync needs them. |
| Better Auth | Set `BETTER_AUTH_SECRET` and `BETTER_AUTH_PREVIEW_SECRET`; `BETTER_AUTH_API_KEY` remains optional Infrastructure dashboard/audit integration. |
| CMS origin | Set `SITE_URL=https://admin.siteinabox.nl`. |
| Renderer token | Set the same `SIAB_RENDERER_API_TOKEN` for the CMS snapshot endpoint and renderer environment. |
| Email | Set `CLOUDFLARE_ACCOUNT_ID`, dedicated `CLOUDFLARE_EMAIL_API_TOKEN`, and `EMAIL_FROM`; keep `CLOUDFLARE_EMAIL_SMTP_TOKEN` only as optional SMTP fallback; never reuse the DNS token; remove obsolete `RESEND_API_KEY`. |
| Appointments | Keep schedules disabled until the two appointment encryption keys are backed up, callback hosts are registered, and the approved privacy disclosure covers appointment data and any enabled calendar processor. Default retention is 90 days after end, configurable 30–730 days. |
| Rate limits | Keep or tune `SIAB_PUBLIC_POST_RATE_LIMIT_*` and `SIAB_FORM_TARGET_RATE_LIMIT_*` for anonymous public POST and form-target budgets. |
| Mollie | Set `MOLLIE_API_KEY` and the webhook base URL. The classic webhook accepts Mollie's form-encoded payment ID and always retrieves authoritative state through the API; accepted order/payment-attempt amounts are the only monetary authority. |
| Commerce release | Keep `COMMERCE_RELEASE_STAGE=disabled` until the evidence and staged enablement procedure in [commerce-release.md](commerce-release.md) is complete. |
| OpenProvider | Set username/password, SIAB technical/billing handles, and max allowed provider domain cost before enabling paid customer domain registration. |
| Cloudflare DNS/Tunnel/Email API | Set the scoped automation token, account id, renderer/CMS Tunnel UUIDs, and separate mode-0600 runtime token files before enabling domain provisioning. |
| Transfer-code encryption | Set one stable, backed-up `DOMAIN_MIGRATION_ENCRYPTION_KEY`; rotating it without re-encrypting active secrets makes transfer codes unreadable. |
| Bootstrap/debug gates | Keep `BOOTSTRAP_TOKEN` and `ENABLE_GRAPHQL_PLAYGROUND` unset unless there is a temporary operator-approved reason. |

The production containers are `siteinabox-cms-prod-web-1` (CMS), `siteinabox-cms-prod-db-1` (PostgreSQL) and
`siteinabox-cms-prod-exchange-worker-1`.

## Database migrations

Migrations apply automatically on container start. The image's entrypoint
(`scripts/docker-entrypoint.sh`) runs
`node /app/dist-runtime/migrate-on-boot.bundled.mjs` before handing off to
the Next standalone server; the bundled migrate runner calls `payload.db.migrate()`
against the running Postgres with the committed migrations inlined, which is a
no-op when no new migration files are present and applies them in order
otherwise.

Before every production deploy the server makes a database dump ([production server](production-server.md#releasing)).
Do not hand-edit migration state or run ad hoc SQL.

- **Fresh DB:** the first start creates the schema. Watch
  `docker logs siteinabox-cms-prod-web-1` to see `[migrate-on-boot] N migration(s) applied`.
- **Existing DB:** subsequent boots log `[migrate-on-boot] no pending
  migrations` (sub-second) and proceed to the Next standalone server.
- **Migration failure:** its transaction rolls back, the container does not become healthy and the server
  restores the previous version. Correct the evidence or code; do not bypass the guard.

Future schema changes flow:

1. Edit collection config in `src/`.
2. `pnpm --dir apps/cms payload migrate:create <name>` (locally, against any throwaway
   Postgres — the CLI just diffs config vs the DB to emit SQL).
3. Commit the new file in `src/migrations/`.
4. Release. The migration runs when the container starts; no manual migrate step.

## First super-admin (empty database only)

The `Users` collection has a hardened bootstrap exception (audit-p1 #6, T2)
that allows unauthenticated super-admin creation **only** when ALL of the
following hold:

1. The `users` table is empty
2. The `BOOTSTRAP_TOKEN` env var is set on the server
3. The request carries an `x-bootstrap-token` header matching the env var
4. The request body has `role: "super-admin"` (no other role may bootstrap)

Use it once, rotate, then unset the env var. Leaving `BOOTSTRAP_TOKEN` set in
production keeps an unauthenticated escalation path armed if the users
table is ever emptied.

```bash
# 1. Set BOOTSTRAP_TOKEN to this value in the environment's secrets and deploy
TOKEN=$(openssl rand -hex 32)

# 2. Mint the first super-admin
PASSWORD=$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-22)
echo "Save this password: $PASSWORD"

curl -X POST \
  -H "Content-Type: application/json" \
  -H "x-bootstrap-token: $TOKEN" \
  -d "{\"email\":\"admin@<your-domain>\",\"password\":\"$PASSWORD\",\"name\":\"Admin\",\"role\":\"super-admin\"}" \
  https://admin.<your-domain>/api/users

# 3. Remove BOOTSTRAP_TOKEN from the secrets and deploy again
```

Log in at `https://admin.<your-domain>/login`, then go to your user record in
the admin UI and rotate the password.

## Automation service user

Create a dedicated super-admin service user with `enableAPIKey: true` for
approved platform automation that needs to call Payload server-to-server.

Easiest path: log in as the super-admin, open the Users list, and
use the "Create User" form (Phase A3 added a global create form on `/users`).
Set role `super-admin`, tick "Enable API Key", and save the generated key.

Or via curl:

```bash
KEY=$(node -e "console.log(crypto.randomUUID())")

TOKEN=$(curl -s -X POST -H "Content-Type: application/json" \
  -d '{"email":"admin@<your-domain>","password":"<your-password>"}' \
  https://admin.<your-domain>/api/users/login \
  | python -c "import sys,json; print(json.load(sys.stdin)['token'])")

curl -X POST -H "Content-Type: application/json" -H "Authorization: JWT $TOKEN" \
  -d "{\"email\":\"automation@<your-domain>\",\"name\":\"Automation\",\"password\":\"$(openssl rand -hex 16)\",\"role\":\"super-admin\",\"enableAPIKey\":true,\"apiKey\":\"$KEY\"}" \
  https://admin.<your-domain>/api/users

echo "Save this API key: $KEY"
```

Store this key in the calling service's secret store. Do not commit it to the
repo or to project-local MCP/config files.

## Common gotchas

### Issue: Image or standalone output contains `.data-out`, `.data-test-*`, or `.data`

**Cause:** CMS and renderer `DATA_DIR` defaults to `./.data-out`. Next file
tracing and a root Docker context can copy a local projection tree, Vitest
scratch, or a stray `.data` cache into `.next/standalone` or the image.
Production must only see tenant files from the bind-mount.

**Fix:** Keep `DATA_DIR=/data-out` on the bind mount. Do not copy local data dirs into the image. The root
`.dockerignore`, CMS Next `outputFileTracingExcludes`, and
`pnpm deployment:static-parity` enforce that boundary. If an image was built
from a dirty local tree before those excludes existed, rebuild from a clean
checkout rather than deleting files inside a running container.

### Issue: `relation "users" does not exist` at boot

**Cause:** Migrations failed to apply at container start. The entrypoint
runs `migrate-on-boot.mjs` before the Next standalone server, but if Postgres wasn't
healthy yet (or migrate hit a SQL error) the schema isn't there.

**Fix:** Inspect `docker logs siteinabox-cms-prod-web-1` for the `[migrate-on-boot]`
lines. If the issue was transient (Postgres slow to come up), `docker
restart siteinabox-cms-prod-web-1` re-runs migrate. If the SQL itself is the
problem, fix the offending migration file, rebuild and redeploy.

### Issue: `/api/health` returns `dataDir: unwritable`

**Cause:** UID mismatch between the host directory's owner and the in-container
`app` user. The Dockerfile bakes UID 1000.

**Fix:** Make UID 1000 the owner of the host data directory.

### Issue: `Connection refused` to `localhost:3000` from inside the container

**Cause:** Next.js standalone output binds to the container hostname (the
container's own ID-derived hostname) by default, not `0.0.0.0`. Anything
hitting `localhost:3000` inside the container — including the healthcheck
script if you customise it — fails.

**Fix:** Set `HOSTNAME=0.0.0.0` in the environment.

### Issue: Build fails with `Module not found: @/payload-types` or `./admin/importMap.js`

**Cause:** Both files are gitignored — Payload generates them. A clean clone
will not contain them, so `pnpm build` fails before Next.js's compile step.

**Fix:** The Dockerfile must run

```
pnpm --dir apps/cms payload generate:types
pnpm --dir apps/cms payload generate:importmap
```

before `pnpm build`. If you're building locally for debugging, run those two
commands by hand first.

### Issue: TypeScript spread inference loses required fields under `next build`

**Cause:** `next build`'s type-checker is stricter than `tsc --noEmit` in some
spread-inference cases, particularly with React component props. Code that
typechecks locally with `tsc` fails the production build.

**Fix:** Avoid `<Component {...obj} />` for components whose prop type demands
specific keys. Pass props explicitly:

```tsx
// Bad — may fail under next build
<Foo {...derived} />

// Good
<Foo a={derived.a} b={derived.b} c={derived.c} />
```

### Issue: `dist-runtime/` appears in build logs but isn't in the repo

**Cause:** This is expected. `dist-runtime/` is a build artifact directory
produced inside the Docker image — it holds the esbuild-bundled
`migrate-on-boot.bundled.mjs` (~5.8 MB, self-contained `.mjs` produced from
`scripts/migrate-on-boot-entry.ts` by `scripts/build-runtime-bundle.mjs`).
The entrypoint runs that bundle before the Next standalone server so migrations apply
on container boot.

**Fix:** No action. `dist-runtime/` is gitignored and dockerignored — it's
only generated in the Docker `builder` stage and copied into the `runner`
stage. If you see it in a local checkout, it's because you ran the bundle
script by hand (e.g. for debugging); it's safe to delete.

## Generic Renderer Deployment Contract

The generic public renderer is a platform-owned app. It serves published CMS
snapshots by request host; do not create tenant-specific source folders,
workflows, or images for new generated sites.

- `SIAB_CMS_URL` must be the reachable CMS origin. The renderer calls
  `/api/renderer/snapshot?host=<public-host>`.
- The value stored at `SIAB_RENDERER_API_TOKEN_FILE` must match the CMS
  `SIAB_RENDERER_API_TOKEN`.
- The secret `*_FILE` values are host paths to mode-`0600` files. Compose mounts
  them as container secrets; none of their contents belongs in the environment
  or repository.
- `DATA_DIR` is `/data-out`, the tenant data root bind-mounted read-only. Public snapshot media is
  served through `/siab-media/<tenantId>/<filename>` only after host/snapshot
  authorization; missing files fall back to the authenticated CMS renderer
  media endpoint.
- `SIAB_RENDERER_FIXTURE_MODE=1` is local-development only and is ignored when
  `NODE_ENV=production`.
- `SITE_URL` is Astro's canonical site origin for renderer metadata/build
  configuration.
- `HOST` and `PORT` must stay aligned with the Astro standalone start command
  and Docker healthcheck: `node ./dist/server/entry.mjs` on port `4321`.

The renderer and its pinned `cloudflared` sidecar share only the private
`renderer-origin` bridge. The renderer publishes no host port and has no
Traefik labels. Cloudflare terminates public TLS and the Tunnel forwards the
original public `Host` to port `4321`; the CMS resolver treats
`site-settings.aliases` as additional explicit hosts for the same tenant
snapshot. There is no inferred `www` mapping or canonical-domain redirect.

The production renderer owns generated-site tenant domains. `ami-care.nl` is
served from the same canonical first-party block snapshot contract as every other
tenant. Its historical route is authorized by the system-owned,
migration-backed `preCommerceRoutingAdoption` record—not a static hostname
allowlist and not fabricated commerce history. Any future managed-domain row
for the hostname permanently supersedes that routing-only adoption.
`amicare.optidigi.nl` may be used only as an alias for that
snapshot. The exact migration check, approval-gated Cloudflare setup, probes, rotation
constraints, and rollback sequence are in
[Renderer origin isolation](./renderer-origin-isolation.md). Keep
`COMMERCE_ORIGIN_ISOLATION_VERIFIED` unset until that runbook's evidence is
complete for the deployment environment.

### Tenant branding verification

Branding is part of the tenant snapshot, not a renderer-specific override. The
snapshot's branding wordmark is used by navbar, footer, and consent chrome
unless CMS explicitly stores a chrome-specific logo. This fallback is
materialized during Sitegen settings normalization because Payload nested
updates are partial. Use a tenant-specific favicon filename when replacing a
fixture favicon so an old cacheable response cannot survive the cutover. After
activation, verify the active snapshot and rendered HTML reference the expected
wordmark and favicon, then compare the public asset bytes with the source
fixture. Retain inactive historical media when rollback snapshots still refer
to it; do not delete it solely because the active snapshot no longer does.

## Customer Domain Provisioning Workflow

Paid customer checkout now owns the first automated domain path:

1. The customer opens the magic-link gated preview checkout.
2. The checkout collects domain holder details, checks availability through
   OpenProvider, includes normal domains up to
   `OPENPROVIDER_DOMAIN_MAX_COST_AMOUNT`, shows a one-time customer surcharge for
   normal available domains above that included cost, rejects premium domains,
   and stores the selected domain on the generation run's `domainOrder` state.
3. Mollie checkout is created only after the selected domain is ready to
   register. The first payment establishes the customer mandate. Long-lived
   Mollie Subscription creation is disabled; later billing uses
   application-created recurring payments.
4. Only after the production commerce release gate is satisfied, the paid
   order job creates a
   Cloudflare zone, creates the customer owner/admin contact
   handle in OpenProvider, registers the domain with Cloudflare nameservers and
   auto-renew enabled, creates the renderer DNS records, starts best-effort
   tenant-branded Email Sending reconciliation, and records tenant domain and
   sender verification state. Provider sandbox writes require the sandbox release
   stage and explicit non-production provider API hosts.
5. Publish and activate snapshots only after payment, approval, authoritative
   DNS, website/admin HTTPS, and edge routing are verified. Optional branded
   sender verification continues independently.

Manual domain verification remains an operator fallback for domains handled
outside this automated checkout path. Manual activation bypasses
approval/payment only; run-linked generated-site activation still requires a
verified domain and a tenant that is not suspended or archived. Branded sender
verification is never a publication override.

Before recording manual domain verification, confirm primary domains and
aliases resolve through the dedicated Tunnel and preserve the public `Host`.
Record `failed` with notes when DNS/proxy checks are not ready; do not mark a
domain verified merely to bypass activation gates.

## Form-submission retention (GDPR)

Audit-p2 #10 (T11) — Form submissions accumulate PII (name, email, message,
pageUrl, ipAddress) and need a bounded retention. The codebase ships a
Payload **task** registered on `payload.config.ts` (`jobs.tasks`) that
deletes form submissions older than `FORMS_RETENTION_DAYS` (default 90).
The task is auto-scheduled daily at 02:00 UTC by `jobs.autoRun`, which
runs an in-process cron worker.

### Operator knobs

- `FORMS_RETENTION_DAYS` — integer days. Default 90 if unset / malformed.
  Takes effect at the next deploy.
- `PAYLOAD_DISABLE_JOBS_AUTORUN=1` — kill switch. Set this to disable
  the in-process cron entirely (e.g. when running migrations or during
  a maintenance window). Unset / any other value = jobs run normally.

### Verifying the purge ran

Tail the Payload container logs and grep for `purge-stale-form-submissions`:

```sh
docker logs -f siteinabox-cms-prod-web-1 | grep purge-stale-form-submissions
```

Expected line on each daily run:

```
[purge-stale-form-submissions] deleted=<N> cutoff=<ISO> retentionDays=<N>
```

### Manual purge (one-off, optional)

The production image does not currently ship a separate one-off purge CLI; it
ships the bundled migration and rich-text recovery tools only. For an urgent
manual purge, either temporarily lower `FORMS_RETENTION_DAYS` and restart the
long-lived app so the scheduled task runs, or add a reviewed bundled one-off
runtime script before relying on a manual command.

### autoRun caveat (read before changing platforms)

`jobs.autoRun` registers a node-cron worker inside the Payload process.
That requires a long-lived process — i.e. our VPS deployment with
the containerized Next standalone server is fine, but **a serverless deployment (Vercel,
Cloudflare Workers, Lambda) would silently drop the schedule**. If we
ever migrate, replace the autoRun with an external scheduler (k8s
CronJob, GitHub Actions cron, or system cron on the host) that POSTs
to a Payload jobs endpoint.

## GraphQL playground environment gate

The in-repository gate provides defense in depth for
`/api/graphql-playground`. Payload's built-in
`disablePlaygroundInProduction` default already
returns 404 in production, but a future `payload.config.ts` change setting
that to `false` would silently re-arm anonymous schema enumeration. The
in-repo gate (`src/lib/graphql/playgroundGate.ts`) closes that gap.

### Operator knob

- `ENABLE_GRAPHQL_PLAYGROUND` — leave unset for production. The route
  returns 404 unconditionally when `NODE_ENV === "production"` AND this
  env var is anything other than the literal string `"1"`.
- Strict equality. `"true"`, `"yes"`, `"on"`, `" 1 "` (with whitespace),
  and similar truthy-looking values all keep the playground disabled.
  Only the exact two-character string `"1"` enables it.

### When to enable in production

Almost never. The intended use case is a one-off debug session against
prod — set `ENABLE_GRAPHQL_PLAYGROUND=1`, redeploy, debug, unset, and
redeploy again. Leaving it set keeps `/api/graphql-playground` serving
the introspectable Apollo HTML to anonymous internet.

The gate also prevents the production playground from returning iframable HTML
without relying on CSP middleware for `/api/*` routes.
