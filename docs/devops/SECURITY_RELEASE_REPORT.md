# Security release report

## Controls implemented

- Dependency audit with `npm audit --audit-level=high`.
- CycloneDX npm SBOM generation.
- Gitleaks secret detection with redacted output.
- Trivy filesystem, secret, and misconfiguration scanning.
- Production Compose rejects missing image references and has no mutable application `latest` fallback.
- Production preflight checks required secret names without printing values.
- Production deployment requires a separate Woodpecker `deployment` event targeting `production`, protected secrets, an explicit request, and an approval value separate from ordinary builds.
- The production workflow is filtered at workflow scheduling time to deployment target `production`, task `migration`, and `main`, and requires the `deployment=production` agent label; this keeps unrelated deployment events and production SSH material off general build agents. The restricted agent remains to be provisioned and verified.
- Release, deployment, preflight, and rollback gates require the 40-64 character Git commit SHA; database schemas are never downgraded automatically.
- Release image publication fails closed if any pushed image has no registry `sha256` digest to record in the release manifest.

## Findings and limitations

The security pipeline is repository configuration; no live Woodpecker execution has been authenticated in this environment. Registry image scanning, digest publication, and release evidence retention therefore remain unverified. High/critical findings must be resolved or formally accepted by the release owner before production approval.

### Current dependency audit — 2026-12-18

`npm audit --omit=dev --audit-level=critical` completed with exit code 0 and reports 0 critical findings. The current production dependency graph still contains 12 high and 58 moderate findings (70 total). A lockfile-only `npm audit fix` made no changes; the remaining high findings require coordinated dependency upgrades and must not be bypassed with a forced audit fix. This gate therefore remains open for release approval.
