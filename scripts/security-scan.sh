#!/usr/bin/env bash
# Scans for known vulnerabilities with Trivy and applies the policy in docs/dependency-security.md.
#   scripts/security-scan.sh <ci|release> <target>...
# A target is a pnpm-lock.yaml, an image archive (*.tar) or a registry reference.
#
# ci       blocks known-exploited (CISA) and critical findings
# release  also blocks high and unknown-severity findings that have a fix, and end-of-life base systems
# .trivyignore.yaml waives single findings, with a reason and an expiry; never a known-exploited one.
set -euo pipefail
shopt -s inherit_errexit

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
level=${1:?Usage: security-scan.sh <ci|release> <target>...}; shift
if [[ $level != ci && $level != release ]] || (($# == 0)); then
  echo "Usage: security-scan.sh <ci|release> <target>..." >&2; exit 2
fi
out=${SECURITY_SCAN_DIR:-$root/artifacts/security}
ignore=$root/.trivyignore.yaml
mkdir -p "$out"; : > "$out/report.md"

# Every waiver carries a reason and an expiry.
count() { grep -cE "^ +(- )?$1: *[^ ]" "$ignore" || true; }
[[ $(count id) == "$(count statement)" && $(count id) == "$(count expired_at)" ]] ||
  { echo "Every entry in .trivyignore.yaml needs an id, a statement and an expired_at." >&2; exit 2; }

# Known-exploited list. Without it a release cannot be judged; CI goes on with a warning.
kev=$out/known-exploited.json
if ! curl -fsSL --retry 5 --retry-all-errors --max-time 60 -o "$kev" \
    https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json ||
   ! jq -e '.vulnerabilities | length > 1000' "$kev" >/dev/null; then
  [[ $level == ci ]] || { echo "The CISA known-exploited list is unavailable: cannot clear a release." >&2; exit 1; }
  echo "::warning title=Security scan::The CISA known-exploited list is unavailable; this run did not check it."
  echo '{"vulnerabilities":[]}' > "$kev"
fi

status=0
for target in "$@"; do
  name=$(basename "$target" .tar | tr -c 'A-Za-z0-9.\n-' _)
  report=$out/$name.json
  if [[ $target == *pnpm-lock.yaml ]]; then scan=(fs "$target")
  elif [[ $target == *.tar ]]; then scan=(image --input "$target")
  else scan=(image --image-src remote --platform linux/amd64 "$target"); fi
  for attempt in 1 2 3; do
    trivy "${scan[@]}" --scanners vuln --list-all-pkgs --show-suppressed --ignorefile "$ignore" \
      --format json --output "$report" --timeout 10m --quiet --disable-telemetry && break
    ((attempt < 3)) || { echo "Could not scan $target" >&2; exit 1; }
    sleep $((attempt * 15))
  done
  # An empty inventory means the scanner did not understand the target, not that it is clean.
  jq -e '[.Results[]?.Packages[]?] | length > 0' "$report" >/dev/null || { echo "No packages found in $target" >&2; exit 1; }

  jq --arg level "$level" --arg target "$name" --slurpfile kev "$kev" '
    ([$kev[0].vulnerabilities[].cveID | {(.): true}] | add // {}) as $exploited
    | def exploited: $exploited[.VulnerabilityID] or any(.VendorIDs[]?; $exploited[.] // false);
      def row($effect): {target: $target, effect: $effect, id: .VulnerabilityID, severity: .Severity,
        package: "\(.PkgName) \(.InstalledVersion)", fix: (.FixedVersion // "")};
    [ (.Results[]?
        | (.Vulnerabilities[]?
            | if exploited then row("BLOCKS: known exploited")
              elif .Severity == "CRITICAL" then row("BLOCKS: critical")
              elif (.Severity == "HIGH" or .Severity == "UNKNOWN") and (.FixedVersion // "") != ""
                then row(if $level == "release" then "BLOCKS: fix available" else "blocks release: fix available" end)
              elif .Severity == "HIGH" or .Severity == "UNKNOWN" then row("no fix yet") else empty end),
          (.ExperimentalModifiedFindings[]?
            | .Statement as $why
            | .Finding | if exploited then row("BLOCKS: known exploited, cannot be waived") else row("waived: \($why)") end)),
      (select(.Metadata.OS.EOSL == true)
        | {target: $target, id: "end-of-life", severity: "", package: "\(.Metadata.OS.Family) \(.Metadata.OS.Name)", fix: "",
           effect: (if $level == "release" then "BLOCKS: base system no longer gets fixes" else "blocks release: base system no longer gets fixes" end)})
    ] | unique' "$report" > "$out/$name.findings.json"

  {
    echo "### $name"; echo
    jq -r 'if length == 0 then "Nothing to act on." else
      "| Effect | Finding | Severity | Package | Fixed in |\n| --- | --- | --- | --- | --- |",
      (.[] | "| \([.effect, .id, .severity, .package, .fix] | map(gsub("[|\n]"; " ")) | join(" | ")) |") end' "$out/$name.findings.json"
    jq -r '[.Results[]?.Vulnerabilities[]?.Severity] | group_by(.) | map("\(length) \(.[0] | ascii_downcase)")
      | "\nAll findings: " + (if length == 0 then "none" else join(", ") end) + "."' "$report"
    echo
  } >> "$out/report.md"
  if jq -e 'any(.[]; .effect | startswith("BLOCKS"))' "$out/$name.findings.json" >/dev/null; then status=1; fi
done

cat "$out/report.md"
[[ -z ${GITHUB_STEP_SUMMARY:-} ]] || { echo "## Security scan ($level)"; echo; cat "$out/report.md"; } >> "$GITHUB_STEP_SUMMARY"
((status == 0)) || echo "Blocked. Update the package or image; waive in .trivyignore.yaml only with a checked reason and an expiry." >&2
exit "$status"
