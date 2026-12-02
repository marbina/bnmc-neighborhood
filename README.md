# BNMC Nearby

A neighborhood directory for the Buffalo Niagara Medical Campus: approved homes and rooms, food, events, parking, and hospital locations. The Node application runs on a DigitalOcean droplet, uses Supabase for accounts and data, and is embedded in the BNMC WordPress page.

Current source version: **0.10.0** (review inbox, + Add, food area): BNMC in its own `bnmc` schema inside the shared Supabase project ([docs/SHARED-SUPABASE.md](docs/SHARED-SUPABASE.md)), people and roles, universities and institutes, appointed contacts, entrance/parking points and "use my location". See [LAST-MILE-SETUP.md](LAST-MILE-SETUP.md).

Read [the project status](docs/STATUS.md) and [shared working rules](AGENTS.md) before making changes. Docker builds target Linux amd64 and use a pinned Node base image.

## Features

- Searchable listings and an interactive map with 0.3, 1 and 3 mile campus radius options.
- Contributor dashboards and independent staff approval before publication.
- Expiration, reviewed renewals, private problem reports, and staff investigation workflows.
- Estimated walking times, optional measured routes, event calendars and calendar exports.
- Contributor-reported accessibility details with explicit unknown values.
- Optional Claude-assisted searches with bounded conversation history, usage limits and a regular guide fallback.
- A separately approved hospital directory with map markers, former-name aliases, official links, walking origins, correction requests, and last-verification dates.

## Run locally

Use Node.js 24 and Python 3 for the optional admin recovery utility.

```bash
npm ci --ignore-scripts
cp .env.example .env
npm start
```

Open http://localhost:3080. The example configuration uses browser demo mode without credentials. Hospital entries are empty in the local demo; live directory drafts require staff approval in Supabase.

For a connected installation, configure the server-only `.env` values and `DEMO_MODE=false`. Follow the migration and deployment guides for the matching database state. Never commit an environment file or an API key.

## Checks

```bash
npm run check
npm test
python3 -m unittest discover -s tests -p 'test_*.py'
```

The application suite includes real PostgreSQL-compatible schema and permission tests using PGlite and interface tests using jsdom. These do not replace a live Claude/API check or a real browser review after deployment.

## Architecture

The public HTML/CSS/JavaScript interface calls the Node backend. The backend uses Supabase Auth and database permissions, proxies controlled searches to Claude when configured, and optionally sends notifications through Mailgun. Private account, review and report data is guarded by authenticated endpoints and database policies. Claude interprets preferences; the backend validates them and constructs results from current approved public data.

The public website is https://159-203-143-149.sslip.io/ and its WordPress host page is https://bnmc.org/around-bnmc/ . A custom BNMC application hostname can replace the temporary hostname later.

## Setup and releases

- [Last mile 0.5.0](LAST-MILE-SETUP.md): migrations 011 and 012, deployment, WordPress iframe and checks.
- [Hospital directory 0.4.0 and deployment](HOSPITAL-SETUP.md): apply migration 010 once, deploy, then approve the initial hospital drafts.
- [Claude configuration](CLAUDE-SETUP.md): server-only key and model settings. Its 0.3 deployment commands are historical; use the 0.4 guide for the current source.
- [Community lifecycle](COMMUNITY-UPDATE.md): expiration, renewal, reports, walking filters, dashboards and events.
- [GitHub checks and deployment configuration](docs/GITHUB-SETUP.md): automatic tests, manual deployment and production approval controls.

Pushes run checks and do not deploy the droplet. The release workflow runs only when manually requested and requires configured deployment secrets and protected production approvals.

SQL migrations are in `supabase/`. Apply incremental migrations only to the matching existing schema; do not re-run migrations that already succeeded. The `scripts/install-hospitals.py` manual installer accepts the verified 0.4.0 runtime (or 0.3.0/0.3.1), performs database preflight, checks a candidate, and retains the previous container for rollback. Subsequent releases must deliberately update the accepted baseline or use the configured GitHub release workflow.

The repository contains source and configuration examples only. Dependencies, deployment ZIPs, duplicate exports, environment files and secrets are excluded.
