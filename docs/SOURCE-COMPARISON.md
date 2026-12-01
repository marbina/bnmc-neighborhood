# Source comparison and live configuration audit

Verified 2026-11-30. Read-only inspection; no server, database, WordPress or application source changes.

## Conclusion

`~/Downloads/bnmc-current.tar.gz` is an older **0.1.0** source export, not a backup of the currently running 0.4.0 app. Do not restore it over the current checkout or deploy it as the next release. The hospital directory and Claude code are already present in GitHub and match the running container.

| Baseline | Verified state |
| --- | --- |
| Downloaded tarball | 262,897 bytes; 40 files, including one compiled Python cache file; package version 0.1.0 |
| Latest local release ZIP | `bnmc-hospitals-update-0.4.zip`, version 0.4.0 |
| GitHub / local checkout | `main` at `1dd5171054c30a7687eb46429bb7d96ac1b631db`; remote and local heads match |
| Running container | `bnmc-staging`, image `bnmc-nearby:hospitals-20261128012720`; host port `127.0.0.1:3081` |
| Running app | `/api/config` reports 0.4.0, demo false, hospital directory true, Claude enabled, measured walking routes disabled |

## File comparison

All **23 running application/public files checked** match both the 0.4.0 release ZIP and current GitHub/local source. This verifies runtime source, not database contents, user roles or all server configuration. The later GitHub Docker pin and build-script updates do not imply that the running image was rebuilt.

Against the 0.4.0 ZIP, the tarball is missing 31 source/documentation/test files and differs in 11 common files. The tarball's server does not mention hospitals or Claude. Missing application features include:

- `hospitals.mjs`, `public/hospitals.js`, `public/hospitals.css` and migration 010.
- `chatbot.mjs` and `public/chatbot.js`.
- `community.mjs`, `public/community.js`, `public/community.css`, `public/neighborhood.js` and migration 009.
- Current tests, package lock and guarded installer/preflight.

The tarball also contains older import/operations utilities that are absent from the current repository. Preserve the archive; review these separately before bringing them into source:

- `Caddyfile.example`
- `preview.jpg`
- `scripts/approve-imported.sql`
- `scripts/import-osm.py`
- `scripts/nginx-demo-ip.conf`
- `scripts/osm-sql-to-csv.py`
- `scripts/self-test.sql`

Do not replace current server/UI files with the archive's versions to recover those utilities. The original archive remains unchanged in Downloads.

## HTTPS and embedding

- `https://159-203-143-149.sslip.io/` and `/api/config` return HTTP 200 with normal certificate verification; HTTPS is already functioning.
- The public app response has no `X-Frame-Options: DENY` header.
- Effective public CSP includes `frame-ancestors 'self' https://bnmc.org https://www.bnmc.org`.
- The Node source's restrictive framing defaults are overridden by the existing Nginx allowlist. The recap's backend-only header observation does not describe the effective public response.
- The app response has no explicit `Permissions-Policy` header. This alone does not establish geolocation permission in a cross-origin iframe.
- `https://bnmc.org/around-bnmc/` returns HTTP 403 to the automated checker. The page's actual iframe URL, `allow="geolocation"` attribute and parent permission policy remain unverified. This is not evidence that the page is inaccessible in the operator's browser.

## Hospital publication

`/api/hospitals` returns HTTP 200 and an empty list. The directory table/API is available, but there are currently **zero published entries**. Inspect the private review queue with an authorized general approver to establish whether the initial drafts are pending, rejected or otherwise need attention. Do not infer draft status from the empty public list.

## Proposed next implementation

Plan the following against the verified 0.4.0 GitHub source, preserving the current approval and privacy controls:

1. Add separately versioned hospital points: main entrance, emergency entrance, drop-off, visitor parking and skywalk/connection. Use longitude/latitude plus an explicit level label such as Ground or P2; do not treat browser altitude as a reliable floor number.
2. Add hospital staff membership scoped to a hospital. Staff can propose changes for their hospital; independent BNMC general approvers verify and approve. Enforce scope and revision checks in Postgres RLS/functions as well as the server. Keep public reads limited to approved points.
3. Provide a map editor with draggable proposed pins, point type, level, notes and source information, without moving approved points until approval.
4. Add a starting-location selector: browser location with consent, campus/place selection, or a map tap. Browser location is optional, and manual selection remains available.
5. Search approved parking for a selected hospital entrance, with clearly labeled outdoor walking estimates or measured routes when configured. Do not claim indoor, accessible or skywalk routing without the corresponding verified connectivity data.
6. Verify the WordPress iframe and parent permissions in the operator's browser before enabling embedded geolocation. Keep the current narrow framing allowlist.

Hospital entrance/point migration and live deployment require separate operator approval and execution. No new dependencies or production changes were made in this audit. Masteriyo `/hwb` and its subdomain redirect remain a separate WordPress task.
