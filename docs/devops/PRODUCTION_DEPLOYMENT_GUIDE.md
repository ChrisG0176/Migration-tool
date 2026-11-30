# Production deployment guide

Woodpecker does not deploy production automatically. Provision the protected deployment host and secrets only after validation and security pipelines are passing. Require an approved release and independent authorization, run staging health checks, deploy the immutable artifact, verify health, and keep the previous digest available for rollback.

No production deployment is claimed by this repository change.
