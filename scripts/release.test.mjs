// Runs release.yml's own scripts against a local origin. Only gh, GHCR (curl) and the CI check are stubs.
import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import test from "node:test"
import { parse } from "yaml"

const workflow = parse(readFileSync(new URL("../.github/workflows/release.yml", import.meta.url), "utf8"))
const step = name => workflow.jobs.release.steps.find(item => item.name === name).run
const gateScript = step("Decide on the scan result")
const selectScript = step("Select the commit and decide whether to release"), releaseScript = step("Release")

const renovate = "29139614+renovate[bot]@users.noreply.github.com"
const person = "person@example.invalid"
const images = ["ghcr.io/o/a", "ghcr.io/o/b"]
const sha256 = text => "sha256:" + createHash("sha256").update(text).digest("hex")
const lockfile = (versions = {}) => "packages:\n\n" + Object.entries({
  "@payloadcms/db-postgres": "3.1.0", "better-auth": "1.1.0", "drizzle-orm": "0.1.0", other: "1.0.0", payload: "3.1.0",
  pg: "8.1.0", "pg-types": "2.0.0", ...versions,
}).map(([name, version]) => `  ${name.startsWith("@") ? `'${name}@${version}'` : `${name}@${version}`}:\n`).join("\n") +
  "\nsnapshots:\n\n  payload@" + (versions.payload ?? "3.1.0") + "(graphql@16.0.0):\n"

function repository(t) {
  const root = mkdtempSync(join(tmpdir(), "siab-release-"))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const cwd = join(root, "work"), bin = join(root, "bin"), origin = join(root, "origin"), registry = join(root, "registry")
  for (const path of [cwd, bin, registry]) mkdirSync(path)
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "x", GIT_COMMITTER_NAME: "x",
    GIT_COMMITTER_EMAIL: "x@example.invalid" }
  const git = (args, email = person) => execFileSync("git", args,
    { cwd, env: { ...env, GIT_AUTHOR_EMAIL: email }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim()
  execFileSync("git", ["init", "-q", "--bare", "--initial-branch=main", origin], { env })
  git(["init", "-q", "--initial-branch=main"])
  git(["remote", "add", "origin", origin])
  writeFileSync(join(bin, "gh"), "#!/usr/bin/env bash\nprintf '%s' \"$NOT_GREEN\"\n", { mode: 0o755 })
  writeFileSync(join(bin, "curl"), `#!/usr/bin/env bash
set -e
args="$*"; url="\${*: -1}"; headers=/dev/null; out=/dev/stdout
while (($#)); do case $1 in -D) headers=$2 ;; -o) out=$2 ;; --data-binary) body=\${2#@} ;; esac; shift; done
case "$args" in *' PUT '*) echo "$url" >> "$STUB/puts" ;; */token*) echo '{"token":"t"}'; exit ;; *) body=$STUB/registry/\${url##*/} ;; esac
printf 'content-type: x/y\\r\\ndocker-content-digest: sha256:%s\\r\\n' "$(sha256sum "$body" | cut -d' ' -f1)" > "$headers"
cat "$body" > "$out"\n`, { mode: 0o755 })

  const commit = (email, files, message = "update") => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(cwd, path)), { recursive: true })
      writeFileSync(join(cwd, path), text)
    }
    git(["add", "-A"])
    git(["commit", "-q", "-m", message], email)
    git(["push", "-q", "origin", "main"])
    return git(["rev-parse", "HEAD"])
  }
  const first = commit(person, { ".nvmrc": "24.1.0\n", "pnpm-lock.yaml": lockfile(),
    "scripts/qualified-release.mjs": "console.log(JSON.stringify({ sha: process.argv[2] }))\n" })
  git(["tag", "stable"])
  git(["push", "-q", "origin", "stable"])

  const run = (script, extra, status = 0) => {
    const result = spawnSync("bash", ["-c", script], { cwd, encoding: "utf8", env: { ...env, PATH: bin + ":" + process.env.PATH,
      STUB: root, RUNNER_TEMP: root, GITHUB_STEP_SUMMARY: join(root, "summary"), GITHUB_OUTPUT: join(root, "output"),
      GITHUB_JOB: "release", GITHUB_REPOSITORY: "o/r", GH_TOKEN: "x", NOT_GREEN: "", ...workflow.env, IMAGES: images.join(" "), ...extra } })
    assert.equal(result.status, status, result.stdout + result.stderr)
    return result.stdout.trim()
  }
  const select = (event = "schedule", extra = {}) => {
    rmSync(join(root, "output"), { force: true })
    git(["fetch", "-q", "--tags", "--force", "origin"])
    const said = run(selectScript, { GITHUB_EVENT_NAME: event, GITHUB_SHA: git(["rev-parse", "HEAD"]), INPUT_COMMIT: "", ...extra })
    return { said, ...Object.fromEntries(readFileSync(join(root, "output"), "utf8").trim().split("\n").map(line => line.split("="))) }
  }
  const release = ({ commit, auto }, status = 0, scanned) => {
    const config = JSON.stringify({ config: { Labels: { "org.opencontainers.image.revision": commit } } })
    const manifest = JSON.stringify({ config: { digest: sha256(config) } })
    writeFileSync(join(registry, sha256(config)), config)
    writeFileSync(join(registry, "sha-" + commit), manifest)
    writeFileSync(join(root, "digests"), images.map(image => `${image}@${scanned ?? sha256(manifest)}\n`).join(""))
    for (const left of ["m", "released", "../puts"]) rmSync(join(cwd, left), { recursive: true, force: true })
    const said = run(releaseScript, { COMMIT: commit, AUTO: auto, GATE_RAN: "1", GATE_COMMIT: commit, GATE_DIGESTS: join(root, "digests") }, status)
    return { said, moved: existsSync(join(root, "puts")) ? readFileSync(join(root, "puts"), "utf8").trim().split("\n") : [] }
  }
  const remote = tag => git(["ls-remote", "origin", "refs/tags/" + tag]).split("\t")[0]
  const gate = (scan, auto, status = 0) => {
    rmSync(join(root, "output"), { force: true })
    mkdirSync(join(cwd, "artifacts/security"), { recursive: true })
    for (const name of ["a", "b"]) writeFileSync(join(cwd, `artifacts/security/siteinabox-${name}-sha-${first}.json`),
      JSON.stringify({ Metadata: { RepoDigests: [`ghcr.io/o/${name}@sha256:1`] } }))
    run(gateScript, { COMMIT: first, AUTO: auto, SCAN: scan, OVERRIDE_REASON: "", GITHUB_EVENT_NAME: auto === "1" ? "schedule" : "workflow_dispatch" }, status)
    return existsSync(join(root, "output")) ? readFileSync(join(root, "output"), "utf8").match(/^passed=(.)$/m)[1] : "none"
  }
  return { origin, gate, git, commit, first, select, release, remote }
}
const allMoved = images.map(image => image.replace("ghcr.io/", "https://ghcr.io/v2/") + "/manifests/stable")

test("the schedule releases main when Renovate alone changed ordinary dependencies", t => {
  const { commit, select, release, remote } = repository(t)
  assert.match(select().said, /Nothing new/)
  commit(renovate, { "pnpm-lock.yaml": lockfile({ other: "2.0.0", "pg-types": "2.1.0" }), "apps/cms/Dockerfile": "FROM x\n" })
  const head = commit(renovate, { ".nvmrc": "24.2.0\n" }, `node\n\nCo-Authored-By: renovate[bot] <${renovate}>`)
  const selected = select()
  assert.deepEqual([selected.release, selected.commit, selected.said], ["1", head, ""])
  assert.deepEqual(release(selected).moved, allMoved)
  assert.equal(remote("stable"), head)
  assert.equal(remote("release-hold"), "")
})

const dependency = { "package.json": "{}" }
const locked = versions => ({ "pnpm-lock.yaml": lockfile(versions) })
for (const [name, files, reason, { email = renovate, message, env } = {}] of [
  ["a person's commit", dependency, /Not only Renovate/, { email: person }],
  ["a co-author", dependency, /co-wrote/, { message: `x\n\nCo-Authored-By: P <${person}>` }],
  ["a co-author outside the last paragraph", dependency, /co-wrote/, { message: `x\n\nCO-AUTHORED-BY: P <root>\n\nlast paragraph` }],
  ["a co-author in the middle of a line", dependency, /co-wrote/, { message: `x\n\n* fix Co-authored-by: P <${person}>\n\nend` }],
  ["a co-author next to Renovate", dependency, /co-wrote/,
    { message: `x\n\nCo-authored-by: renovate[bot] <${renovate}>\nCo-authored-by: P <${person}>` }],
  ["a co-author whose address only contains Renovate's", dependency, /co-wrote/, { message: `x\n\nCo-authored-by: P <x${renovate}>` }],
  ["the database image", { "ops/postgres/Dockerfile": "FROM x\n" }, /ops\/postgres\/Dockerfile/],
  ["payload", locked({ payload: "3.2.0" }), /\(payload@3\.1\.0 payload@3\.2\.0\)/],
  ["a Payload package", locked({ "@payloadcms/db-postgres": "3.2.0" }), /@payloadcms\/db-postgres@3\.2\.0/],
  ["pg", locked({ pg: "8.2.0" }), /pg@8\.2\.0/],
  ["drizzle", locked({ "drizzle-orm": "0.2.0" }), /drizzle-orm@0\.2\.0/],
  ["better-auth", locked({ "better-auth": "1.2.0" }), /better-auth@1\.2\.0/],
  ["a new Better Auth package", locked({ "@better-auth/core": "1.1.0" }), /@better-auth\/core@1\.1\.0/],
  ["a new Node.js major", { ".nvmrc": "26.0.0\n" }, /Node\.js 24 became 26/],
  ["red CI", dependency, /not green yet: cms-test/, { env: { NOT_GREEN: "cms-test" } }],
]) test("the schedule leaves to a person: " + name, t => {
  const { commit, select } = repository(t)
  commit(email, files, message)
  const selected = select("schedule", env)
  assert.equal(selected.release, "0")
  assert.match(selected.said, reason)
  assert.equal(select("workflow_dispatch").release, "1")
})

test("a rollback pauses the schedule until main is released by hand", t => {
  const { commit, first, select, release, remote } = repository(t)
  const head = commit(renovate, dependency)
  assert.deepEqual(release(select("workflow_dispatch", { INPUT_COMMIT: first })).moved, allMoved)
  assert.deepEqual([remote("stable"), remote("release-hold")], [first, head])
  const held = select()
  assert.equal(held.release, "0")
  assert.match(held.said, /paused/)
  release(select("workflow_dispatch"))
  assert.deepEqual([remote("stable"), remote("release-hold")], [head, ""])
})

test("a rollback that cannot pause the schedule still moves the images, then ends red with the command", t => {
  const { origin, git, commit, first, select, release, remote } = repository(t)
  const head = commit(renovate, dependency)
  const hook = join(origin, "hooks/update")
  writeFileSync(hook, '#!/bin/sh\n[ "$1" != refs/tags/release-hold ]\n', { mode: 0o755 })
  const { said, moved } = release(select("workflow_dispatch", { INPUT_COMMIT: first }), 1)
  assert.deepEqual(moved, allMoved)
  assert.equal(remote("stable"), first)
  const command = said.match(/Pause them now: (git .+)$/m)[1]
  rmSync(hook)
  execFileSync("bash", ["-c", command], { cwd: git(["rev-parse", "--show-toplevel"]), stdio: "ignore" })
  assert.equal(remote("release-hold"), head)
})

test("a scheduled run waits behind a queued rollback instead of replacing it", () => {
  assert.deepEqual(workflow.concurrency, { group: "release", "cancel-in-progress": false, queue: "max" })
})

test("nothing moves :stable before the security scan has passed on exactly those images", t => {
  const steps = workflow.jobs.release.steps, at = name => steps.findIndex(item => item.name === name)
  assert.ok(at("Security scan") < at("Decide on the scan result") && at("Decide on the scan result") < at("Release"))
  assert.match(steps[at("Release")].if, /&& steps\.gate\.outputs\.passed == '1'$/)
  assert.deepEqual(steps.filter(item => /manifests\/stable/.test(item.run)).map(item => item.name), ["Release"])

  const { first, gate, select, release, remote, commit } = repository(t)
  assert.equal(gate("success", "0"), "1")
  assert.equal(gate("failure", "0", 1), "none")
  assert.equal(gate("failure", "1"), "0")

  commit(renovate, dependency)
  const { said, moved } = release(select("workflow_dispatch"), 1, sha256("another image"))
  assert.match(said, /digests changed since the security scan/)
  assert.deepEqual(moved, [])
  assert.equal(remote("stable"), first)
})
