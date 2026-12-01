# Production release guide

1. Run Woodpecker validation and security pipelines on the release commit.
2. Build all 20 backend services and the web image from `docker-compose.yml` build contexts.
3. Authenticate to the configured registry and push immutable release references.
4. Record each image digest, commit SHA, SBOM, security reports, and checksums as release evidence.
5. Set `IMAGE_TAG` to the approved immutable release reference in the protected production environment file.
6. Run `scripts/production-preflight.ps1 -NonDestructive` and review every result.
7. Obtain an independent, explicit production approval. A normal push or manual validation run must not deploy production.
8. Deploy only through the protected deployment pipeline, then verify every Compose health check and public health endpoint.

Production credentials must never be exposed to pull requests or ordinary build agents. The release pipeline does not fabricate registry, signing, OAuth, or deployment values.
