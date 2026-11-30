# Woodpecker architecture

The control plane is a dedicated Compose project with one server and one Linux Docker agent. The server owns GitHub OAuth, webhooks, scheduling, and a persistent SQLite database. The agent connects to server gRPC on the private Compose network and uses the host Docker daemon to create step containers.

The application deployment remains a separate Compose project. No application PostgreSQL, Redis, MinIO, Keycloak, or application volumes are referenced. The Woodpecker server has no Docker socket; only the agent has one, and only on a dedicated/isolated CI host.

The initial UI is bound to localhost. A future reverse proxy must terminate TLS, preserve the exact OAuth callback, restrict administration, and never expose gRPC publicly.
