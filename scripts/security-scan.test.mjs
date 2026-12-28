import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

const waiver = (id, extra = "    expired_at: 2027-01-01\n    statement: checked\n") => `vulnerabilities:\n  - id: ${id}\n${extra}`

/** Runs the real script with stand-ins for trivy (prints `report`) and curl (serves `kev`, or fails). */
async function scan(level, report, { kev = [], ignore = "vulnerabilities:\n" } = {}) {
  const root = await mkdtemp(path.join(tmpdir(), "security-scan-"))
  try {
    await mkdir(path.join(root, "scripts")); await mkdir(path.join(root, "bin"))
    await cp(fileURLToPath(new URL("security-scan.sh", import.meta.url)), path.join(root, "scripts/security-scan.sh"))
    await writeFile(path.join(root, ".trivyignore.yaml"), ignore)
    await writeFile(path.join(root, "report"), JSON.stringify(report))
    // The script refuses a suspiciously short list, so pad it.
    await writeFile(path.join(root, "kev"), JSON.stringify({ vulnerabilities: [...(kev ?? []), ...Array(1001).fill("CVE-0000-0000")].map(cveID => ({ cveID })) }))
    const output = `while (($#)); do case $1 in -o|--output) out=$2; shift;; esac; shift; done\n`
    await writeFile(path.join(root, "bin/trivy"), `#!/bin/bash\n${output}cp '${root}/report' "$out"\n`, { mode: 0o755 })
    await writeFile(path.join(root, "bin/curl"), kev === null ? "#!/bin/bash\nexit 22\n" : `#!/bin/bash\n${output}cp '${root}/kev' "$out"\n`, { mode: 0o755 })
    const env = { ...process.env, PATH: `${root}/bin:${process.env.PATH}` }
    delete env.GITHUB_STEP_SUMMARY; delete env.SECURITY_SCAN_DIR
    const run = spawnSync("bash", [path.join(root, "scripts/security-scan.sh"), level, "image.tar"], { env, encoding: "utf8" })
    const findings = await readFile(path.join(root, "artifacts/security/image.findings.json"), "utf8").then(JSON.parse, () => null)
    return { status: run.status, output: run.stdout + run.stderr, findings }
  } finally { await rm(root, { recursive: true, force: true }) }
}
const finding = (Severity, FixedVersion, VulnerabilityID = "CVE-2026-1") => ({ VulnerabilityID, Severity, FixedVersion, PkgName: "pkg", InstalledVersion: "1" })
const report = (Vulnerabilities = [], extra = {}, Metadata = {}) => ({ Metadata, Results: [{ Packages: [{}], Vulnerabilities, ...extra }] })
const waived = Finding => ({ ExperimentalModifiedFindings: [{ Statement: "checked", Finding }] })

test("each level blocks what docs/dependency-security.md says", async () => {
  for (const [severity, fix, ci, release] of [
    ["CRITICAL", "2", 1, 1], ["CRITICAL", undefined, 1, 1],
    ["HIGH", "2", 0, 1], ["HIGH", undefined, 0, 0],
    ["UNKNOWN", "2", 0, 1], ["UNKNOWN", undefined, 0, 0],
    ["MEDIUM", "2", 0, 0], ["LOW", "2", 0, 0],
  ]) {
    assert.equal((await scan("ci", report([finding(severity, fix)]))).status, ci, `ci ${severity} ${fix}`)
    assert.equal((await scan("release", report([finding(severity, fix)]))).status, release, `release ${severity} ${fix}`)
  }
})

test("a known-exploited finding blocks at any severity, by any of its ids, and cannot be waived", async () => {
  const low = finding("LOW")
  assert.equal((await scan("ci", report([low]), { kev: ["CVE-2026-1"] })).status, 1)
  assert.equal((await scan("ci", report([{ ...low, VulnerabilityID: "GHSA-x", VendorIDs: ["CVE-2026-1"] }]), { kev: ["CVE-2026-1"] })).status, 1)
  assert.equal((await scan("ci", report([], waived(low)), { kev: ["CVE-2026-1"] })).status, 1)
  const ordinary = await scan("release", report([], waived(finding("HIGH", "2"))))
  assert.equal(ordinary.status, 0)
  assert.equal(ordinary.findings[0].effect, "waived: checked")
})

test("an end-of-life base system blocks a release", async () => {
  const old = report([], {}, { OS: { Family: "alpine", Name: "3.1", EOSL: true } })
  assert.equal((await scan("ci", old)).status, 0)
  assert.equal((await scan("release", old)).status, 1)
})

test("a scan that proves nothing is not a pass", async () => {
  assert.equal((await scan("ci", { Metadata: {} })).status, 1)
  assert.match((await scan("ci", { Metadata: {} })).output, /No packages found/)
  const offline = report([finding("LOW")])
  assert.equal((await scan("release", offline, { kev: null })).status, 1)
  const warned = await scan("ci", offline, { kev: null })
  assert.equal(warned.status, 0)
  assert.match(warned.output, /did not check it/)
})

test("a waiver without a reason or an expiry is refused", async () => {
  assert.equal((await scan("release", report(), { ignore: waiver("CVE-2026-1") })).status, 0)
  assert.equal((await scan("release", report(), { ignore: waiver("CVE-2026-1", "    statement: checked\n") })).status, 2)
  assert.equal((await scan("release", report(), { ignore: waiver("CVE-2026-1", "    expired_at: 2027-01-01\n") })).status, 2)
})

test("no waiver in the repository runs longer than 30 days", async () => {
  const source = await readFile(new URL("../.trivyignore.yaml", import.meta.url), "utf8")
  for (const [, date] of source.matchAll(/expired_at: (\S+)/g)) {
    assert.ok(Date.parse(date) <= Date.now() + 31 * 86_400_000, date)
  }
})
