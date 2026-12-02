# BNMC Nearby status

## Source and hosting

- Application source: version 0.5.0 (hospital access points, device/map walking origins, bnmc.org iframe embedding). Live site still runs 0.4.0 until deployed.
- Repository: https://github.com/marbina/bnmc-neighborhood (public).
- Canonical local checkout: `~/Downloads/bnmc`, connected to `origin/main`.
- Runtime: Node, Docker and Nginx on the existing droplet; Supabase for accounts/data; optional Claude and Mailgun services.
- The WordPress page embeds the droplet application. Source upload does not redeploy the website.

## Completed

- Uploaded the source, SQL, tests, deployment guides and local staff password recovery utility.
- Excluded environment files, credentials, dependencies, ZIPs, macOS metadata and duplicate exports from Git.
- Added automatic push/pull-request checks. Software release workflow is manual and retains its production approval gate.
- Added shared project rules. Global rules were already present at `~/.codex/AGENTS.md`.
- Pinned the existing Node 24 Alpine base image to its Linux amd64 digest, with explicit amd64 builds in deployment scripts and CI.
- Kept Docker's non-root application user and loopback host bindings.

## Verification

- Initial GitHub upload checks passed: 45 application/database/interface tests and 7 recovery-tool tests.
- Verified latest source/build run (0.4.0): https://github.com/marbina/bnmc-neighborhood/actions/runs/46486890321
- Current checks also build the pinned amd64 Docker image and test that it starts as a non-root user with working health/config endpoints. See the repository's Checks workflow for the latest result.
- The corrected apartment database projection was previously verified read-only against live Supabase. No paid Claude request or production mutation was part of this GitHub upload.
- 0.5.0 source: 51 application/database/interface tests pass locally (PGlite, jsdom), plus a Playwright browser check of access-point pins, the pin editor and device location. GitHub checks must still pass on the pull request.

## Live database (checked 2026-11-30)

- Migrations 001–010 are applied, plus the 2 November sole-approver change. Running site: `release_version` 0.4.0, `hospital_directory` true. Sole active general approver: Sam Marrazzo.
- 2026-11-30 evening: the operator ran `011_sole_approver.sql` and `012_hospital_access_points.sql`; 012 returned `access_points_ready = true`. Both are additive and compatible with the running 0.4.0 app.

## Source and HTTPS audit — 2026-11-30

- Compared the downloaded `bnmc-current.tar.gz`, 0.4.0 release ZIP, GitHub head and running container. All 23 runtime source files checked match the ZIP and GitHub.
- The tarball is version 0.1.0 and lacks hospital, Claude and community modules plus migrations 009/010. It must not overwrite the current app. Its additional import utilities remain preserved in the original archive.
- HTTPS is working with certificate verification. Public Nginx responses already allow framing by `bnmc.org` and `www.bnmc.org` and omit `X-Frame-Options: DENY`. From 0.5.0 the Node app sends the same `frame-ancestors` allowlist itself (`FRAME_ANCESTORS`) plus `Permissions-Policy: geolocation=(self)`, so the backend and Nginx agree.
- WordPress returned HTTP 403 to the automated checker. Iframe geolocation delegation (`allow="geolocation"`) and the parent permissions policy remain unverified.
- Read [the comparison report](SOURCE-COMPARISON.md) before modifying hospital/location features. No production changes were made during this audit.

## Published hospital pilot

- Verified public entry: **Buffalo General Medical Center / Gates Vascular Institute**, 100 High Street, Buffalo, NY. The operator reported approval and `/api/hospitals` returned the approved record with a verification timestamp. The earlier empty-directory observation in the source audit is historical.
- Use it as the pilot for 0.5.0 access points (entrances, emergency, drop-off, visitor parking; skywalks as "Other" with a level label such as "Skybridge 3").

## 0.5.0 deployed — 2026-11-30

- `/api/config` reports `release_version` 0.5.0 and `hospital_access_points` true.
- WordPress iframe on bnmc.org/around-bnmc lacked `allow="geolocation"`; the operator was given the corrected block.
- 0.5.1: hospital H pins draw above the campus marker; entrance/parking pins show from zoom 16; the map legend's "H Hospitals" and the directory's "Show on map" zoom to approved hospitals. Approved hospitals always appear on the map whatever radius is selected (before, the 0.3-mile radius hid both, which sit about 500–600 m from 640 Ellicott). Only approved hospitals appear.

- 0.5.1 deployed 2026-11-30 (`release_version` 0.5.1). Two hospitals approved: Buffalo General / Gates and Golisano Children's. No access points yet.
- 0.5.2: simpler hospital card (directions, website and call first; entrances and parking next; visitor/accessibility details and corrections collapsed; "↗ opens in a new tab"); dialog close button stays visible; click outside closes; inside the bnmc.org iframe the app asks the host page to scroll the frame into view (WordPress snippet in `LAST-MILE-SETUP.md`).

- 0.5.2 merged and deployed 2026-11-30 (pull request #3).
- 0.5.3: appointed hospital contacts (migration 013). A general approver appoints a signed-in person per hospital; the card shows name, title and organization only; their pin updates are marked in the queue and still independently reviewed (operator's choice, 2026-11-30). Buffalo General layout from the operator: visitors use the main/north entrance, emergency is at the back, parking is on the Ellicott side; exact doors to be placed by the appointed contact.

- 0.5.3 merged (pull request #4). Deployment and migration 013 to be confirmed.
- 0.6.0: People and roles screen for general approvers (migration 014: `people_and_roles`, `set_approver`, append-only `role_audit`; the last general approver cannot be removed); universities and institutes as a separate directory sharing the hospital record (`kind`), with private drafts for UB Jacobs School and Hauptman-Woodward (operator's choices, 2026-11-30). Conventus and other buildings via the suggestion form.

- 0.6.0 deployed 2026-11-30 (pull request #5).
- **Shared-project conflict found 2026-11-30:** the live `public.is_staff()` belongs to another application in the same Supabase project (`select coalesce(public.my_role() in ('admin','pm','design','sales'), false)`), so BNMC approvers were reported as non-staff (`/api/me` gave `staff:false, parking_staff:true` for smarrazzo@bnmc.org). Do not replace `is_staff()`; that would change the other application's permissions. 0.6.1 adds `015_bnmc_staff_check.sql` (`bnmc_is_staff()`, and rewires `set_listing_image` and `moderator_dashboard`) and the server uses it. Long-term: move BNMC to its own Supabase project.

- 0.6.1 deployed 2026-11-30 (pull request #6); smarrazzo@bnmc.org confirmed as an active general approver.
- Decision 2026-11-30: keep **one Supabase project** as the base for all applications, each in its own schema; one agent works on this code. Inventory and rules: `docs/SHARED-SUPABASE.md`.
- 0.7.0 prepared (not yet deployed): migration 016 moves BNMC to `bnmc` (with rollback script); the app detects the schema and works with either; tests cover the full 001–016 chain beside stand-ins for the other applications, plus rollback; guardrail test blocks future migrations from writing to `public`. Clearer People-and-roles errors (e.g. Sarah Warner had no account yet).

- 2026-12-01: 0.7.0 deployed; 016 applied after the 08:40 UTC Supabase backup; `bnmc` added to Data API → Exposed schemas (new schemas are not exposed by default; without it the app could not read its data). Site verified reading from `bnmc`. Sarah Warner added as a second general approver.
- 0.7.1: the app hides its own footer when embedded (bnmc.org has its own).
- WordPress block for bnmc.org/around-bnmc saved in `wordpress/around-bnmc-block.html` (slim banner, geolocation iframe, dialog scroll helper).

- 0.8.0 (phones ≤700px and the bnmc.org embed; desktop unchanged): one-row header with short Post button and sideways-scrolling tabs; no intro on phones or when embedded; search plus a "Filters" button with an active-filter count; Map/List switch with the map at ~60% of the screen; Hospitals, Universities and Events chips on the map; Ask Nearby as a round chat button; compact listing cards (~160px instead of ~330px); safe-area spacing for the iPhone home bar. On an iPhone 13 the map now starts ~300px down instead of ~1,180px. Files: `public/mobile.css`, `public/mobile.js`.

- 0.8.0 deployed 2026-12-01 (pull request #9).
- 0.9.0: campus directory with more place kinds (migration 017: clinic, business; plus university, research, other) and a "Suggest a place" button. Hospital-only features (ER questions in chat, the emergency note) stay limited to hospitals.

- 2026-12-02: queue counts by category (food: 20 approved within 0.3 mi, 101 approved farther, 1 pending within ("New Place"), 207 pending farther). Operator decisions: show food only within 0.3 mi (display rule, nothing deleted); review inbox with batch approval; one "+ Add" button; next, owners claim restaurants to manage hours, photos and website; then a "BNMC Pick" badge.
- 0.10.0 prepared: the above (no migration).

- 0.10.0 merged (pull request #11).
- 0.11.0: business owners (migration 018: `listing_claims`, `listing_owner_updates`, review functions, owner badge). Claims and every owner update need an approver for the category; general approvers can revoke. Applies to food and parking listings for now.
- 0.12.0: full-screen map mode inside the bnmc.org frame (desktop): no outer scroll, list scrolls on its own, full-height chat panel, Filters button. New WordPress block fits the frame to the window and hides the WP footer on page 28664 (by its "Join the Newsletter" text). No migration.

## Still requiring live confirmation

- Staff password sign-in: the separate password recovery utility's final output was not provided. Do not record passwords, tokens or admin keys here.
- 0.5.0: merge, deploy (`LAST-MILE-SETUP.md`), add the WordPress iframe with `allow="geolocation"`, then test location on a real phone inside bnmc.org. Device location requires HTTPS.
- Email delivery was last observed disabled; configure and verify Supabase Auth SMTP and application notification email separately.
- GitHub deployment environments, secrets, production reviewers and routing require setup before using the manual release workflow.
- Real browser, contributor/approver and live Claude checks remain necessary after deployment. Walking times are estimates unless optional route credentials are configured.

## Next work

1. Deploy 0.5.0 and add Buffalo General's access points; approval needs a general approver other than the submitter (a second general approver, or hospital staff submitting with their own accounts).
2. Done in 0.5.3 as appointed contacts (any signed-in user may still suggest; contacts are labeled and highlighted).
3. Optional dedicated "skywalk/connection" point type and parking-to-entrance search. Do not claim indoor, accessible or skywalk routing without verified connectivity data; walking times remain outdoor estimates.
4. Verify the WordPress iframe and parent permissions in the operator's browser.
5. Configure email and protected software releases separately, with explicit approval for production changes.
