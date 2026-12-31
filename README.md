# GENESIS — Ledger explorer

**Local development version 0.3** · Muhammad Taimoor

Append Ed25519-signed sample blocks with SHA-256 links, rotating proposers and simulated two-of-three votes. Inspect signatures, look up heights and verify stored records.

## Start locally

Use Python 3.12 with SQLite support. Run these commands in this repository.

    python -m venv .venv
    source .venv/bin/activate
    python -m pip install -r requirements.txt
    python server.py

On Windows PowerShell, replace the second command with **.\.venv\Scripts\Activate.ps1**.

Open [the local app](http://127.0.0.1:8105/). Set the PORT environment variable to change the port. Stop with Ctrl+C.

## Workspace pages

- `/` — Explorer
- `/ledger` — Block history
- `/verify` — Verification

## Try it

Append two blocks and inspect the previous digest. Select only one validator to check rejection.

## Architecture

- server.py serves the frontend and JSON API over loopback.
- service.py implements application logic. schema.sql creates version 1 tables in local-data/genesis.db on startup.
- ui.html, app.js and style.css provide the separate frontend.
- Read current state with GET /api/state. Send JSON via POST to /api/blocks, /api/verify, /api/block. See test_api.py for examples.
- Run **python -m unittest -v** for real HTTP tests against temporary databases and **node --check app.js** for syntax checks.

## Boundaries

Single-user development server with no accounts, TLS or production isolation. Keep it on loopback. Use trusted sample data. Local data persists unencrypted across restarts. Do not commit local data or environments.

Educational simulation only. No network, real consensus, token or authenticated identity. Votes are simulated selections covered by a block signature. One ephemeral signing key per block. No external trust anchor.

## Next milestone

Add persistent test identities and a separate multi-process replay experiment.

## Previous demo

The earlier standalone prototype remains in index.html with node test.mjs for its original smoke tests. It runs independently and does not use the new API. Use **python server.py** for the full local version.

## Release boundary

The Python server is the entry point for the local product. The legacy index.html is a separate browser example. Do not expose the loopback development server to public traffic. A public release requires user isolation, resource quotas, persistent storage, backups and monitoring.

Run `python -m unittest -v` and `node --check pages.js` before review.

## Browser unfinished-work recovery

Unsubmitted record text and simulated votes recover after reload. A successful append clears the matching draft. Recovery does not sign or append a record automatically; Discard draft resets the proposal. Drafts are unencrypted, local to the browser profile and not synced. Simultaneous edits to the same draft in multiple tabs may replace each other. Clear local data removes drafts as well as submitted records. Use only non-sensitive sample data.
