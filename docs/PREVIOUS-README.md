# BNMC Nearby

A working neighborhood directory concept for the Buffalo Niagara Medical Campus: homes and rooms to rent, condos for sale, food, events and parking. Everything sits within three miles (straight line) of BNMC at 640 Ellicott Street, Buffalo NY (42.8963, -78.8689). Visitors filter **Within 3 miles** (the default), **Within 1 mile** or **Within 0.3 mile** (about a 6-minute walk); the map shows all three rings and zooms to the one chosen.

**Prices:** housing and events show real amounts. Food & coffee shows a price range, **$** (inexpensive) to **$$$$** (fine dining). Parking shows **daily / flex / monthly** rates when entered; BNMC lots without amounts show "Daily, flex & monthly" and other lots "Rates set by operator". BNMC lots use BNMC's own image (from bnmc.org).

## Try locally

Requires Node 22.9+; Node 24 is used in hosting. No package installation is needed.

```sh
npm start
```

Open http://localhost:3080. Without Supabase configuration, development uses browser-only demo data. All properties, events, prices and business listings are illustrative. Photos are stock images. A submission stays in this browser, enters Staff review, and appears after demo approval. Demo staff review is intentionally available without authentication and is labeled as such. Never use demo mode for real submissions.

The guide searches listing data using categories and optional price limits. It is a deterministic listing assistant, not an LLM or a live parking feed. Saved places stay on this device. Demo saved searches also stay on this device and are checked while the page is open.

## Current implementation

- Search, category, housing type, budget, distance and price filters; responsive map and listing details.
- Submit a listing with coordinates; enforce the one-mile boundary on client, server and database.
- Supabase email-code authentication and an approval workflow kept in the database:
  - **requests** hold every submission and its status (pending, changes requested, approved, rejected, withdrawn) and revision number.
  - **approvers** lists reviewers, the categories each covers (`{}` = all) and whether they are active. Submissions are auto-assigned to matching active approvers in **request_approvers**; nobody is assigned their own submission.
  - **approval_decisions** records each reviewer's approve / reject / request-changes, comment and the revision they saw. Rejecting or requesting changes requires a comment. A decision on an outdated revision is refused.
  - Any rejection or change request settles the request; otherwise it is approved once `required_approvals` (default 1) is reached and copied into **listings**, the only table the public site reads.
  - Contributors can revise while pending or after changes are requested (`PATCH /api/requests/:id`), which starts a new revision and re-notifies approvers, or withdraw (`DELETE /api/requests/:id`). `GET /api/requests` lists their submissions with decisions.
  - **audit_log** is append-only and records submission, assignment counts, revisions, each decision and publication.
- Ordinary users cannot approve, edit or delete listings through the API/database. Updates/removal after approval need a future staff management screen or a controlled database action.
- Category-driven submission form (`public/listing-fields.js`, shared by browser and server): every category has its own Type list (housing: rent/room/sale; food: coffee, restaurant, bar, bakery, food truck, grocery, other; events: music, talk/class, health, community, networking, sports, other; parking: garage, lot, driveway, street, other), enforced by the browser, server and database. Housing asks bedrooms, bathrooms, availability and features; food asks what's served, hours and options; events ask start time, venue and ticket price (0 = free); parking asks rate period, spaces, hours and features. The answers are stored in `details` and turned into the card's price unit and facts line. The server rebuilds that text itself, so clients can't inject their own. A live preview shows the card while typing.
- Screens: **Staff review** (inline note, revision, approval progress and full history), **My submissions** (status, reviewer notes, edit & resubmit, withdraw) and **Updates** (all notifications, with an unread badge).
- **notifications** covers approvers (review needed), contributors (changes requested, rejected, published) and saved-search owners. A database trigger matches saved searches when a listing is published, including while the website is closed. The page polls once a minute while visible to display unseen matches. Email delivery via Mailgun (below); no SMS or push.
- Droplet container deployment with separate staging/production settings, health checks, prior-container recovery on deployment failure, and one source artifact promoted after approval.

## Feature list (not built yet)

Ideas raised during staging, roughly in priority order:

- **Bulk actions for staff** (options to decide):
  - Bulk approve in Staff review: checkboxes plus "Approve selected" / "Approve all imported", replacing `scripts/approve-imported.sql`.
  - Bulk upload: staff upload a CSV of places from the site; rows land in Staff review.
  - "Import from OpenStreetMap" button: runs `scripts/import-osm.py` from the site, with no Terminal or SQL needed.
- **Businesses manage their own listing**: a restaurant or parking operator claims its listing (verified via its website email or phone), then updates photo, hours, website and description, with changes going through Staff review.
- **Approver management screen**: add or remove approvers and set their categories without the SQL editor.
- **Email delivery**: connect Mailgun (or SMTP) so sign-in codes and notifications reach people; verify a BNMC sending domain.
- **Security cleanup before real users**: move BNMC to its own Supabase project, and rotate the `service_role` key currently exposed by other sites sharing the project.
- **Domain + HTTPS**: A record for the real hostname, certificate via certbot/Caddy, close the temporary 8081 route.
- **Automatic deploys** from GitHub (`.github/workflows/release.yml`) instead of manual `scp`/`ssh`.
- **Edit/remove published listings** (staff management screen).
- **Contributor ↔ reviewer message thread** on each submission.
- **AI-powered "Ask Nearby"** (currently a keyword-based listing search).

## Connect Supabase

Use **separate Supabase projects for staging and production**. Code promotion must never copy sample listings or replace the production database.

1. Run `supabase/001_initial.sql` once in each project's SQL editor. **Projects that ran an earlier copy of 001** also need `supabase/002_form_fields.sql` (adds the category questions and per-category types; safe to run twice, keeps data). It creates tables, row-level security policies, review functions and the matching-notification trigger. Review this migration before applying it to an existing project; it assumes these table/function names do not exist.
2. In Supabase Authentication, enable email authentication and configure SMTP. Change the email template to display `{{ .Token }}` for one-time-code login. Configure the allowed site URLs for the relevant environment.
2b. **Password sign-in (no email needed):** in Authentication → Users → **Add user → Create new user**, enter an email and password and tick **Auto Confirm User**. That person signs in with **Sign in → email + password**. Useful for demos and before an email sender is configured; the one-time email code remains available under "Email me a one-time code instead".
3. Sign in to create each reviewer’s account, then add it in the SQL editor: `insert into public.approvers(user_id, display_name, categories) values ('AUTH-USER-UUID', 'Name', '{}');` (`'{}'` = all categories, or e.g. `'{housing,parking}'`). No visitor can self-assign approver permissions. Add approvers **before** opening submissions: a request submitted when no active approver covers its category is not assigned to anyone.
4. Copy `.env.example` to `.env` locally, or configure droplet environment files as below. Set `DEMO_MODE=false` and the project's URL and **publishable key**. No service-role key is needed. User access tokens and database policies enforce permissions.
5. Test with separate visitor, contributor and staff accounts. Confirm unauthenticated visitors cannot read pending records; contributors cannot approve or write notifications; staff decisions create audit entries; only matching search owners can read updates.

SQL has been prepared but has not been executed against your Supabase account. Real authentication, database access, concurrent approvals and notification triggers still need an integration test in staging. Sessions currently require signing in again after the access token expires; automatic refresh is not implemented.

## Demo domain and droplet

An A record alone does not deploy the app. The hostname must point to the droplet IPv4 address; the droplet must run the app and an HTTPS reverse proxy. Remove conflicting AAAA records if IPv6 is not configured.

On an Ubuntu droplet, install Docker and Caddy using their official installation instructions. Use a dedicated deployment account with access to `/opt/bnmc`; Docker access is security-sensitive. Restrict inbound traffic to SSH, HTTP and HTTPS. Bind app ports only to loopback.

Create `/opt/bnmc/staging.env` (restrict file permissions to the deployment account):

```dotenv
NODE_ENV=production
DEMO_MODE=true
PUBLIC_ORIGIN=https://demo.YOUR-DOMAIN
# To connect staging, change DEMO_MODE=false and set these:
SUPABASE_URL=
SUPABASE_PUBLISHABLE_KEY=
```

Create `/opt/bnmc/production.env` with `DEMO_MODE=false`, the production origin and a different Supabase project. Copy and adapt `Caddyfile.example` into the Caddy configuration. The staging app binds to 127.0.0.1:3081; production binds to 127.0.0.1:3080. Do not add a production DNS name until you are ready for public access. Apply access restrictions to a shared demo if it contains non-public data.

Upload this project to its own GitHub repository at the repository root (the workflow assumes this structure). Configure:

- GitHub environments named `staging` and `production`. Production must have required reviewers, prevent self-review, and disable administrator bypass. Restrict production deployment branches to protected `main` and require reviewed pull requests.
- Environment secrets `DROPLET_SSH_TARGET` (for example, deploy@your-host), `DROPLET_SSH_KEY`, and `DROPLET_KNOWN_HOSTS`, separately for staging and production. Obtain and verify the SSH host fingerprint out of band; do not blindly trust a fresh network scan.
- Repository secret `ENVIRONMENT_READ_TOKEN`, a minimally scoped token able to read this repository's environment configuration. The policy check fails if it cannot verify the approval protection. Required-reviewer availability depends on GitHub plan and repository visibility; if unavailable, configure an equivalent protected deployment service before production.

Push to `main` → checks → staging deployment → approval-policy verification → **production reviewer approval** → same source artifact deployed to production. This workflow is prepared, not activated. Repository environment protection cannot be created solely by this YAML.

The image is rebuilt from the same source artifact for each target; the base image is not digest-pinned yet. For strict binary identity, build once and promote a signed registry image digest. Deployment briefly restarts the target container; this is not zero-downtime hosting. Health checks verify process readiness, not Supabase connectivity. Before production, pin deployment dependencies/base images, exercise rollback and database backup restoration, add abuse controls and monitoring, and complete the staging integration checks above.

For rollback, identify a verified previous source SHA, extract its retained release directory and run `bash scripts/deploy.sh production PREVIOUS_SHA`. The script retains the previous container on upgrades; it restores it automatically if the replacement fails. Database changes require separately planned rollback/forward migration.

## Validation

```sh
npm run check
npm test
bash -n scripts/deploy.sh
# Database workflow (needs PGlite once: npm i --no-save @electric-sql/pglite)
npm run test:db
```

`test:db` loads the migration into an in-process Postgres with Supabase-style roles and default grants and checks 40 cases as visitor, contributor, stranger and approver: assignment by category, RLS visibility, stale-revision and double-vote refusal, change-request and revision loop, two-approval requests, rejection, withdrawal, publication, saved-search matching and the append-only audit log. It is not a substitute for the staging integration test against real Supabase Auth.

Node tests cover radius boundaries, payload validation, moderation-field stripping, production configuration and HTTP behavior. Browser QA covers filtering, guide matches and demo submission/review. Supabase integration and a real droplet deployment require your environment connection.

External services used in the browser: Leaflet from unpkg, OpenStreetMap tiles, Google Fonts and Unsplash photos. Check tile/service terms and select production providers before wider usage. The campus branding is a concept and does not claim official BNMC endorsement.

Reference documentation: [Supabase auth and RLS](https://supabase.com/docs/guides/auth), [GitHub environment protections](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments).

## Look and feel

`public/theme-bnmc.css` applies BNMC's brand on top of `style.css`. The colours, type and button style come from BNMC's website CSS: navy `#232840`/`#2a304d`/`#3c4261`, slate `#6e7289`, coral accent `#fd5658`, Raleway headings, IBM Plex Sans text and IBM Plex Sans Condensed square uppercase buttons. Fonts load from Google Fonts. Remove its `<link>` in `index.html` to return to the original green theme.

## Listing images, websites and hours

Listings with a website automatically show that business's own image: its share image (`og:image` / `twitter:image`), else its app icon or favicon, which is shown as a logo tile. The server fetches it once, checks that it really is a PNG/JPEG/GIF/WebP/ICO image under 3 MB (never SVG), caches it (`MEDIA_DIR`, default the container's temp folder, refreshed weekly) and serves it from this site. Listing websites come from user submissions, so every fetch, including each redirect, must resolve to a public internet address: localhost, private networks and cloud metadata addresses are refused. Run `supabase/006_images_websites.sql` on existing projects.

Staff see **Staff · listing image** on any listing: *From website* (default), *No image*, or *Use image link…* (a https PNG/JPEG/WebP/GIF). The detail view shows readable hours ("Mon–Fri 8am–3pm"), website, phone, and for parking the access (permit only / public), fee, spaces and operator, plus the OpenStreetMap credit for imported places. In the Parking view the map also shows Metro Rail stations and bike share.

## Getting around (Ask Nearby)

Ask Nearby answers "Where are you going?" with the closest parking (approved Parking listings), Metro Rail station and bus stops, Reddy Bikeshare stations and bike racks, plus walking times and links to the NFTA trip planner and Reddy Bikeshare. People pick a campus building or type an address. Addresses are looked up through OpenStreetMap Nominatim via the server: results are cached, limited to one lookup per second and to the Buffalo area, and each visitor gets 30 lookups per 10 minutes. Set `NOMINATIM_URL` to use a different Nominatim-compatible service.

**BNMC lots vs. other parking.** When approving a parking place, staff tick **Operated by BNMC** (pre-ticked when OpenStreetMap names BNMC as the operator), or change it later from the listing. BNMC lots get a badge and their own pin, are listed first by the bot, and are the choices in the permit form's *Preferred BNMC lot*. Other lots appear as "other parking nearby", labeled as not managed by BNMC. Run `supabase/007_bnmc_lots.sql` on existing projects.

From any answer, signed-in people can **Request a BNMC parking permit**. Requests go to approvers who cover Parking (or all categories), who are notified. They manage requests under **Staff review → Parking permit requests** (statuses New / Contacted / Permit assigned / Closed, plus a note). Requesters see the status and note under **My submissions**.

Setup for an existing project: run `supabase/005_getting_around.sql`, then load places with `python3 scripts/import-osm.py --what getting-around --owner CONTRIBUTOR-EMAIL > osm-getting-around.sql` and run that SQL. Parking places arrive in Staff review like the food import; stations, stops, bike places and campus buildings are available to the bot immediately. Then approve the parking with `scripts/approve-imported.sql` or by hand.

## Seeding food & coffee from OpenStreetMap

Google Maps data can't be copied into this database (Google's terms), so the starter set comes from OpenStreetMap (ODbL: reuse allowed with the credit "© OpenStreetMap contributors", which each imported listing carries).

1. Projects created before November 2026: run the upgrades in order, once each: `002_form_fields.sql`, `003_optional_food_price.sql`, `004_center_640_ellicott.sql`, `005_getting_around.sql`, `006_images_websites.sql`, `007_bnmc_lots.sql`, `008_three_miles.sql` (price becomes optional for Food & coffee; OSM has no prices).
2. On any computer with internet: `python3 scripts/import-osm.py --owner CONTRIBUTOR-EMAIL > osm-food.sql` (the owner must be an existing account that is **not** the approver). It prints how many places it found.
3. Paste `osm-food.sql` into the Supabase SQL Editor and run it. Places arrive in **Staff review** as pending submissions; re-running only adds new places.
4. Optional, for demos: `scripts/approve-imported.sql` approves pending **food** imports at once as the named approver, recording each approval normally. Parking is left for staff to review one by one.

The importer looks 3 miles out by default (`--miles 1` to stay close). For `--what getting-around`, parking stays within 1 mile unless you pass `--parking-miles 3`.

## Staging on the droplet IP (before the A record)

Until the hostname's A record exists, staging can run against a real Supabase project on the existing IP route, http://159.203.143.149:8081 (Nginx site `bnmc-nearby-demo` → 127.0.0.1:3081). Supabase itself is reached by its project URL (`https://<ref>.supabase.co`); it has no static IP to configure.

1. In the **staging** Supabase project, run `supabase/001_initial.sql`, set Authentication → URL Configuration → Site URL to `http://159.203.143.149:8081`, and add approvers (step 3 above).
2. Mailgun: add and verify a sending domain (SPF/DKIM DNS records), or use the Mailgun sandbox domain for testing — sandbox mail only reaches recipients you have authorized in Mailgun. Note whether the domain is US or EU.
3. Point Supabase Auth's email at Mailgun too, so sign-in codes and notifications come from the same domain: Authentication → SMTP settings, host `smtp.mailgun.org` (EU: `smtp.eu.mailgun.org`), port 587, username/password from the domain's SMTP credentials in Mailgun.
4. Create the notifier key: run `openssl rand -hex 32`, then in the Supabase SQL editor `insert into public.notifier_keys(key_hash) values (sha256(convert_to('THE-KEY', 'UTF8')));`.
5. Update `/opt/bnmc/staging.env` (owner-only permissions):

```dotenv
NODE_ENV=production
DEMO_MODE=false
PUBLIC_ORIGIN=http://159.203.143.149:8081
SUPABASE_URL=https://YOUR-STAGING-REF.supabase.co
SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
MAILGUN_API_KEY=...
MAILGUN_DOMAIN=mg.example.org
MAILGUN_API_BASE=https://api.mailgun.net
MAIL_FROM=BNMC Nearby <nearby@mg.example.org>
NOTIFIER_KEY=THE-KEY
```

6. Redeploy staging with `bash scripts/deploy.sh staging SHA` and check `docker logs bnmc-staging` for `Email sender on`.

`PUBLIC_ORIGIN` must match the address in the browser exactly, including the port, or API calls are refused. Email links use it too, so they point at the IP until you change it.

**This route is plain HTTP.** One-time codes and session tokens cross the network unencrypted. Use it with test accounts only. When the A record is ready: point it at the droplet, use the Caddy (HTTPS) config, change `PUBLIC_ORIGIN` and the Supabase Site URL to `https://…`, redeploy, and close port 8081.

### Email

The server process sends email through Mailgun every 30 seconds (`NOTIFIER_INTERVAL_MS` to change) for every row in `notifications`:

| Notification | Sent to | Link in email |
|---|---|---|
| Review needed (new or revised) | Assigned approvers | `/#review` |
| Changes requested, with the reviewer's note | Contributor | `/#submissions` |
| Not approved, with the reason | Contributor | `/#submissions` |
| Published | Contributor | `/#listing=<id>` |
| New saved-search match | Search owner | `/#listing=<id>` |

The sender holds no service-role key. `NOTIFIER_KEY` can only call `claim_email_batch` and `record_email_result`. Claims are leased with backoff, so a crash or two containers running during a deploy don't double-send. Failed sends retry up to 5 times. Notifications older than 7 days are never emailed, so switching email on doesn't flush an old backlog. Open and click tracking are turned off.

## Current IP demo deployment — October 26, 2026

The sample-data staging demo is deployed at http://159.203.143.149:8081 on Ubuntu 24.04. Docker container `bnmc-staging` listens only on 127.0.0.1:3081; a dedicated Nginx site `bnmc-nearby-demo` exposes port 8081. UFW permits 8081/tcp. Existing virtual hosts, including the older BNMC site on 8080, were preserved.

Release snapshot: `8b48f31ddc7a45cd77c43ccf7c474b5c853565e0` (prefix of the uploaded archive's SHA-256, not a Git commit). Server release folder: `/opt/bnmc/releases/8b48f31ddc7a45cd77c43ccf7c474b5c853565e0`. Runtime demo settings: `/opt/bnmc/staging.env`. Nginx source: `/etc/nginx/sites-available/bnmc-nearby-demo`. This manual demo deployment does not activate the GitHub production workflow or connect Supabase.

The IP demo uses HTTP and browser-local sample data. Configure the intended hostname, HTTPS, a staging Supabase project, and repository release protections before enabling real sign-in/shared submissions. When adding the domain, update `PUBLIC_ORIGIN`, replace the temporary IP route with the hostname and HTTPS, redeploy staging, then remove the temporary public 8081 firewall rule when no longer needed.
