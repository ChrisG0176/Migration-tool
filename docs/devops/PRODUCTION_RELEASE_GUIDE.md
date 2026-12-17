# Production release guide

1. Run Woodpecker validation and security pipelines on the release commit.
2. Build all 20 backend services and the web image from `docker-compose.yml` build contexts.
3. Authenticate to the configured registry and push the immutable `CI_COMMIT_SHA` release references. The release pipeline derives this value from Woodpecker and does not accept a separately supplied image-tag secret.
4. Record each image digest, commit SHA, SBOM, security reports, and checksums as release evidence.
5. Set `IMAGE_TAG` to the approved 40-64 character Git commit SHA in the protected production environment file. Release and deployment gates reject arbitrary or mutable tag names.
6. Run `scripts/production-preflight.ps1 -ImageTag <approved-reference> -NonDestructive` and review every result. The preflight requires both the Docker CLI and a reachable Docker daemon/API before registry availability can pass. The protected Woodpecker deployment pipeline passes the exact release reference explicitly, preventing a stale environment-file value from being preflighted while a different image is deployed.
7. Obtain an independent, explicit production approval and create a Woodpecker deployment event targeting `production` with task `migration`. A normal push, tag, or manual staging run cannot deploy production.
8. Deploy only through the separate protected production workflow, then verify every Compose health check and public health endpoint.

Production credentials must never be exposed to pull requests or ordinary build agents. The release pipeline does not fabricate registry, signing, OAuth, or deployment values.
