# CLIProxyAPI Upstream Snapshot

Source: https://github.com/router-for-me/CLIProxyAPI
License: MIT
Imported commit: 21fad9dbb447a2ab70d51d0ac3e3d032525a6054
Imported at: 2026-05-21

## Import policy

- Keep this directory as close to upstream as possible.
- Do not add Everyones API tier-pool, billing, settlement, or buyer-routing logic here.
- Product-specific integration belongs in `services/cpa-router`.
- Preserve upstream license notices when syncing or copying code.
- Record any local patch in this file before committing it.
- Do not run upstream `cmd/server` or upstream Compose files directly in production.
- The embedded integration must fail closed if upstream request access/auth management is absent, and it must not expose upstream wildcard-CORS management/API surfaces publicly.

## Sync procedure

1. Fetch the target upstream commit in a clean checkout outside this repository.
2. Confirm the upstream checkout is clean with `git status --short`.
3. Copy the upstream tree into `vendor/cliproxyapi/` with runtime state excluded:
   - `.git/`
   - `auths/`
   - `config.yaml`
   - `*.log`
4. Update `Imported commit` and `Imported at` above.
5. Keep `UPSTREAM.md` and any listed local patches after the copy.
6. Verify no excluded runtime credential paths exist under `vendor/cliproxyapi/`.
7. Run the embedded CPA compatibility tests before accepting the sync.

## Excluded runtime state

The local import intentionally excludes runtime credential/state paths from the working upstream checkout:

- `.git/`
- `auths/`
- `config.yaml`
- `*.log`

## Local patches

None.
