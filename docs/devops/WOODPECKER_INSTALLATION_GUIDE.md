# Woodpecker installation guide

Use [infrastructure/woodpecker/README.md](../../infrastructure/woodpecker/README.md) for the executable installation and operations procedure.

Prerequisites are Docker Engine/Compose, a dedicated CI host or isolated Docker daemon, a GitHub OAuth App, and an administrator login. Copy `.env.example`, generate the agent secret with a cryptographically secure generator, configure OAuth, run `scripts/validate.ps1`, then start the project. Do not use application Compose commands or volumes.

The pinned release is `v3.21.0` for both official images. Upgrade server and agent together after reading the release notes and backing up the SQLite data.
