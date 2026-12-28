# GENESIS — Blockchain tools

Standalone browser demo by Muhammad Taimoor. Build an educational hash-linked chain with simulated votes. Select at least two validators. No signatures, network or currency. Use localhost or HTTPS if Web Crypto is disabled.

## Run
Open index.html, or run `python -m http.server 8080 --bind 127.0.0.1` here and visit http://127.0.0.1:8080. Use sample data. Inputs are in memory and reset on reload.

## Architecture and tests
The form, browser logic and presentation live in index.html. No external dependencies, database, accounts or server API. Run `node test.mjs` with Node 24 for core checks. Browser UI testing is separate.

## Next milestone
Add signed records, durable storage and a multi-node replay test.

## Publishing
Use this folder alone as the root of the genesis repository. Optional static hosting can serve index.html. Review visibility and license before publishing. No hosting enabled by this package.
