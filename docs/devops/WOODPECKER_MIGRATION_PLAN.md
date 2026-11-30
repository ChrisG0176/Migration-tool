# Woodpecker migration plan

## Current state

GitHub remains the source forge. Woodpecker is the intended authoritative CI/CD executor. The existing repository pipeline has been migrated from GitHub Actions to Woodpecker syntax; production deployment remains manual and protected.

## Inventory

- Monorepo: npm workspaces plus Turbo.
- Validation commands: `npm ci`, `npm run lint`, `npm run build`, `npm test`, `npm run migrate:validate`.
- Container definitions: root application Compose files and service Dockerfiles; these remain unchanged by the Woodpecker instance.
- Security/build inputs: npm audit, Gitleaks configuration, CycloneDX SBOM generation, Dockerfiles, and existing deployment scripts.
- Windows artifacts: Tauri desktop package and the Windows migration-agent build require a dedicated Windows agent; a Linux Docker agent cannot provide native installer validation.

## Migration phases

1. **Control plane:** deploy the pinned server/agent pair in `infrastructure/woodpecker` with SQLite and GitHub OAuth.
2. **Validation:** activate repository validation workflows for push and pull requests; verify npm install, lockfile, lint, typecheck, tests, and builds.
3. **Security:** run dependency audit, secret scanning, Trivy/container scanning, SBOM generation, and artifact integrity checks on trusted agents.
4. **Release:** publish immutable container digests and checksummed Windows artifacts only from protected branches/tags with registry/signing secrets.
5. **Deployment:** stage first, run health checks, require explicit approval, then deploy production through a restricted deployment agent. Rollback must be independently tested.
6. **Retirement:** after equivalent Woodpecker runs are evidenced, remove redundant GitHub Actions and keep GitHub only as forge/source/PR integration.

## Missing infrastructure

The repository does not supply OAuth credentials, a public DNS/TLS endpoint, registry credentials, signing certificates, a Windows agent, production deployment credentials, or an independent production approval service. Provision these before enabling the corresponding workflows.
