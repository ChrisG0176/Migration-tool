# Woodpecker security

`WOODPECKER_OPEN=false` keeps repository registration closed. Restrict administrators and repository owners, protect OAuth secrets, and keep the UI behind localhost or a TLS reverse proxy. Never place production secrets in ordinary validation builds.

The Docker agent socket is equivalent to privileged host access. Use an isolated CI host/daemon, trusted agents, restricted repository activation, read-only production deployment credentials where possible, and protected Woodpecker secrets. Do not run untrusted pull-request code on a deployment-capable agent.
