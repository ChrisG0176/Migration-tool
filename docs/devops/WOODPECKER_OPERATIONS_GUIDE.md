# Woodpecker operations guide

Lifecycle commands are under `infrastructure/woodpecker/scripts`. Use `status.ps1` and `logs.ps1` for diagnostics, `backup.ps1` before upgrades, and never run a broad `docker compose down` from the repository root to manage Woodpecker.

Operational checks are: server container running, UI reachable on localhost, no OAuth errors, agent registered and accepting work, volumes present, and a successful test pipeline for `ChrisG0176/Migration-tool`.
