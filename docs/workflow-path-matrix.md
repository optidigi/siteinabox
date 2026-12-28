# Workflow ownership

`workflow-path-matrix.json` declares one canonical PR/main-push qualification
and promotion-archive producer: `ci.yml`. The weekly security scan
reads published images and is not a promotion source.
Every pull request, main push and manual verification runs the CMS, renderer and
landing image matrix. There are no image path filters and no duplicate automatic
archive workflows. Shared contracts, UI, legal content, install inputs and
unknown paths therefore retain all consuming-image checks.

`pnpm workflow:check` rejects missing image variants, conditional source triggers
and reintroduced `build-*-image.yml` producers. Actual packaged smoke, security scan and
source/run/attempt checks remain in the verifier and required-CI policy tests.
Only trusted main executions retain the verified TAR archives for subsequent
publication by `publish-images`. PRs retain no archive and have no
publication inputs or registry writes.
