# BNMC community features — release 0.2

This is a new development checkout based on the running BNMC container, including the BNMC theme applied on November 25. It preserves the existing contributor, assigned-approver, parking and image workflows. The app and database changes are prepared locally; they have not been deployed or applied to the live Supabase project.

## What is included

- **Expiration and renewal:** approved housing/parking listings last 30 days; food listings last 90 days; events last until their stated end, defaulting to two hours after the start. Database row policies hide expired listings immediately without requiring a background job. Existing non-event listings receive a fresh 30/90-day window when migration 009 is applied. Contributors can mark listings unavailable immediately or request renewal/edit approval. A previous listing remains visible until its expiration or replacement approval; renewal alone never extends it.
- **Problem reports:** signed-in visitors submit a reason and explanation. Category approvers receive private notifications and can investigate, resolve or dismiss reports. Removal requires an explicit staff decision; reports do not automatically remove listings. Reporters can track responses. Direct table writes are blocked, other users cannot read reports, and moderators cannot resolve reports on their own listings. Five reports per person per day and one open report per listing/person are enforced in the database.
- **Walking discovery:** choose a campus building, filter and sort by estimated walking time, and open walking directions. Estimates use straight-line distance × 1.3 at 80 meters per minute. They are labeled estimates and do not assess accessibility, crossings, entrances, weather or live conditions. An optional server-only ORS_API_KEY enables actual OpenRouteService foot-walking calculations on demand in listing details; if routing fails the response remains explicitly an estimate. No routing key is needed to try the feature.
- **Contributor dashboard:** publication/expiration overview, review history, edits, renewal requests, unavailable controls and personal reports. Existing parking permit requests remain available.
- **Approver dashboard:** assigned requests, days waiting, reports and seven-day upcoming expirations. The existing approval count/revision rules remain in effect. Category changes on a revision reassign the appropriate approvers.
- **Events:** month calendar, date-filtered agenda, multi-day display, Buffalo time and downloadable calendar files. Calendar exports use UTC instants and escape user-supplied text. Recurring-series scheduling is not included in this release.
- **Accessibility:** explicit yes/no/not-known answers for step-free entrance, accessible restroom, accessible parking, elevator and quiet space, plus notes. Answers remain contributor-reported; nothing is independently certified. Search for reported step-free access and inspect all details in the listing.
- **Guide:** combine category, budget, furnished/pet preferences, room/condo type, step-free access and estimated walking time. Suggestions only use active approved listings. It remains a deterministic listing guide; it does not invent availability or send data to an LLM. Saved-search alerts retain their existing category/keyword/type/budget matching; walking/accessibility preferences apply to browsing only.

## Local review

Requires Node 22.9+ (Node 24 is used for hosting).

```sh
npm ci
npm run check
npm test
npm run test:db
PORT=3083 npm start
```

Visit http://localhost:3083. Demo submissions, reports, decisions and renewals stay in this browser; no staff are emailed. The demo staff dashboard is deliberately available without authentication and is labeled. Do not use it for real submissions.

The current app supports 0.3-, 1- and 3-mile filters around 640 Ellicott. This update preserves that existing behavior. Walking filters are additional and use the selected origin.

## Apply the database update first

1. Back up the Supabase project and verify the existing 001–008 schema.
2. In the Supabase SQL editor, inspect and run **supabase/009_community_lifecycle.sql once**. For a fresh project, use the current 001_initial.sql and then 009; do not rerun 001 against an existing project.
3. The migration runs in a transaction and does not delete listings or requests. It adds fields, private report/history tables, owner/moderator functions and expiration-aware public visibility.
4. Test the workflow with an ordinary contributor and a different assigned approver. The database tests included here use local Postgres and do not substitute for those staging-account checks.

Expiration notices are queued every five minutes when the existing NOTIFIER_KEY and Supabase settings are configured. The existing Mailgun sender delivers them only when all mail settings are present. Notices are deduplicated per listing and sent within seven days before expiration. The app also shows expiry dates without email configuration. The candidate deployment disables its notification worker to avoid running a second sender during startup checks.

## Manual deployment on your droplet

The installer checks that running source matches UPSTREAM-SNAPSHOT.json, so another app update cannot be overwritten silently. If it reports drift, stop and reconcile rather than bypassing the check. It confirms the new migration columns exist, builds the updated image, checks a candidate, restarts only bnmc-staging on its existing loopback port, and retains the prior container with printed rollback commands. Nginx, HTTPS, WordPress, firewall rules and SSH settings are unchanged. The restart causes a short interruption.

After extracting the ZIP on your Mac, upload this folder to a new directory on the droplet. For example, from this development folder:

```sh
COPYFILE_DISABLE=1 tar --no-xattrs --exclude=node_modules --exclude=.git --exclude=.env --exclude='.env.*' -czf /tmp/bnmc-community-update.tar.gz .
scp /tmp/bnmc-community-update.tar.gz root@159.203.143.149:/tmp/
ssh root@159.203.143.149 'mkdir -p /opt/bnmc/community-0.2 && tar -xzf /tmp/bnmc-community-update.tar.gz -C /opt/bnmc/community-0.2 && python3 /opt/bnmc/community-0.2/scripts/install-community.py'
```

Run only after applying migration 009. Do not use the old full-source ZIP to deploy this release. The installer requires the existing /opt/bnmc/staging.env; it does not copy credentials into this package or modify them. Add ORS_API_KEY there only if measured walking routes are wanted.

## Release checks and limits

Tests cover expiration boundaries, event end times, calendar escaping, guide combinations, report validation, routing fallback, authenticated API forwarding, contributor/report isolation, renewal approvals, category reassignment, reminder deduplication and DOM workflows. Existing server, media, email and approval tests are retained. The browser-control tool was unavailable during this release, so real browser visual QA and an embedded WordPress check remain required before public rollout.

The earlier security review still applies: server administration, unnecessary public ports, trusted-proxy rate limiting, MFA for approvers, backup restoration and monitoring need separate hardening. These feature changes do not claim to complete that work.
