# CI

`.github/workflows/ci.yml` runs on every pull request and every push to main. It always runs everything; there
are no path filters.

| Job | What it proves |
|---|---|
| `package-quality` | Repository contracts (`pnpm check:fast`), workflow files, shared packages, vulnerabilities in dependencies |
| `cms-quality` | CMS lint, generated types, type check |
| `cms-tests` | All CMS tests in four parallel parts, each with its own PostgreSQL |
| `cms-test` | All four parts succeeded |
| `cms-browser` | The built CMS in a real browser |
| `site`, `renderer` | Build, tests and browser checks of the landing site and the renderer |
| `image-verification`, `exchange-worker` | All six images: built, started, tested and scanned |
| `required-ci` | Every job above succeeded; skipped or cancelled is not success |

The branch ruleset on main (repository settings → Rules) requires `package-quality`, `cms-quality`, `cms-test`,
`site`, `renderer` and `required-ci`. Renaming one of them blocks every merge until the ruleset is changed too.
A new job must be added to the `needs` of `required-ci`.

On main, CI also keeps the tested images for 7 days. `publish-images.yml` publishes exactly those files, only
after a green run: see [image publication](image-publication.md).

## Run checks locally

```bash
pnpm check:fast       # repository contracts and shared types; no database, browser or Docker
pnpm check:cms-fast   # CMS lint and boundaries
```

For the rest, run the command of the job in `ci.yml`. Tests that need PostgreSQL or a browser are described in
[local development](local-development.md); run one CMS part with `node scripts/run-cms-tests.mjs unit-1`.
Image builds need Docker and a clean commit.

## Things to know

- **Browser image.** Its version must equal the installed Playwright package. Renovate updates them together.
- **Actions.** The repository allows only GitHub's own actions and `pnpm/action-setup`, each pinned to a commit.
  Other tools (Trivy, actionlint) come from their official image, pinned in a small Dockerfile under
  `.github/actions/` that Renovate updates.
- **Test parts.** `apps/cms/tests/_helpers/timings.json` spreads the CMS tests over the four parts. New files are
  included automatically. To refresh it, download the `cms-test-*` artifacts and the jobs API response of one
  green run and run `node scripts/update-cms-test-timings.mjs ARTIFACT_DIRECTORY JOBS_API_JSON`.
