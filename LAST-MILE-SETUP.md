# Last mile 0.5.0: hospital access points and "where are you now"

## What changes

- **Exact hospital access points.** Each hospital record can now include up to 12 points: main entrance, emergency department, patient drop-off, visitor parking, accessible entrance or other. Each point has its own map pin (latitude, longitude), a level ("z": floor, skybridge or parking level such as 1, G or P2) and short notes.
- **Editing.** The hospital correction form has a small map. Staff and members of the public drag the H pin and each point's pin, or use **Place on map**, or type coordinates. Hospital staff can propose points the same way after signing in.
- **Approval is unchanged.** Points are part of the hospital record, so every edit goes through the existing hospital review queue. A *different* active general approver must check the pins before anything is public. The queue shows each pin's coordinates with an OpenStreetMap link to check.
- **The map and directory.** Access points appear as small lettered pins: E for emergency, M for main entrance, P for parking, D for drop-off and A for accessible entrance. A hospital's page lists each point with **Directions to here** and **Walk from here**.
- **Where are you now.** **Walk from** now offers **📍 My current location**, which uses phone GPS or browser location, and **Pick a point on the map…**. A **📍 Use my location** button appears beside it and in the chat suggestions. The location must be within three miles of campus. If permission is declined or the location can't be found, the previous starting point stays.
- **Chat.** The guide uses the selected starting point, including your location or a hospital access point. For questions like "where is the ER entrance at Buffalo General", it answers with the approved emergency point, its level and an estimated walking time. Location coordinates go only to this site's server for the walking estimate. They are not stored and not sent to Anthropic; Claude sees only the label "Your current location".
- **Embedding.** The app can now be shown in an iframe on `https://bnmc.org` and `https://www.bnmc.org`. Before, the server sent `X-Frame-Options: DENY`, which blocked embedding. Location sharing is allowed for the app's own page. Set `FRAME_ANCESTORS` in `/opt/bnmc/staging.env` to change the allowed sites (space-separated https origins), or to `none` to block embedding again.
- **Sole approver recorded.** `supabase/011_sole_approver.sql` records the sole-approver change already run on the live database on 2 November. It also adds the same fallback when a request is revised; without it, a sole approver's own revised request had no reviewer.

## 1. Database (Supabase SQL Editor)

Live state checked 30 November: migrations 001–010 and the sole-approver change are applied, and version 0.4.0 is running.

1. Open `supabase/011_sole_approver.sql`, paste the whole file and run it. It only replaces two functions, so it is safe to run more than once.
2. Open `supabase/012_hospital_access_points.sql`, paste the whole file and run it **once**. The last line should return `access_points_ready = true`. It adds a validation function and does not change any rows.

## 2. Deploy (manual, as before)

The installer refuses to deploy unless the running app matches 0.4.0 from GitHub (or an older verified baseline). Before switching, it checks that migration 012 is present.

On the Mac, after the change is merged into `main`:

```bash
cd ~/Downloads/bnmc && git pull && git archive --prefix=bnmc/ -o bnmc-0.5.zip HEAD && scp bnmc-0.5.zip root@159.203.143.149:/tmp/
```

```bash
ssh root@159.203.143.149 'rm -rf /opt/bnmc/release-0.5 && python3 -m zipfile -e /tmp/bnmc-0.5.zip /opt/bnmc/release-0.5 && python3 /opt/bnmc/release-0.5/bnmc/scripts/install-hospitals.py'
```

To check the deploy:

```bash
curl -s https://159-203-143-149.sslip.io/api/config | grep -o '"release_version":"[^"]*"\|"hospital_access_points":[a-z]*'
```

The expected output is `"release_version":"0.5.0"` and `"hospital_access_points":true`.

## 3. WordPress page (bnmc.org/around-bnmc)

The complete Custom HTML block is kept in [`wordpress/around-bnmc-block.html`](wordpress/around-bnmc-block.html). Paste the whole file into the page's Custom HTML block, update, and clear the NitroPack cache. It:

- slims the theme's tall Getwid banner (396 px) to a title strip that clears the fixed menu (adjust `130px` if needed);
- embeds the app with `allow="geolocation"` (required for "Use my location" in the frame) at screen height, so dialogs are never cut off;
- scrolls the frame into view when the app opens a dialog (accepts messages only from the app's address).

When the BNMC hostname (an A record such as `nearby.bnmc.org`) is ready, change the address in both the iframe `src` and the script, plus `PUBLIC_ORIGIN` and the TLS certificate.

## 4. Try it

1. Open the hospital directory, open a hospital and choose **Suggest a correction**. Drag the H pin, choose **Add an access point**, choose **Emergency department**, enter level `1`, choose **Place on map**, click the door and send the suggestion.
2. Sign in as a *different* general approver and open **Staff dashboard → Hospital requests**. Use the coordinate links to check each pin, tick the verification box and approve.
3. On a phone, open the page, tap **📍 Use my location** and allow access. Walking times on the cards should now read "from Your current location".
4. Ask the guide "Where is the emergency entrance at Buffalo General?", then "parking near me".

Note: smarrazzo@bnmc.org is currently the only general approver. Hospital edits submitted by that account need a second general approver. Edits submitted by hospital staff with their own accounts can be approved by smarrazzo@bnmc.org. Listing approvals are unaffected.

## 0.5.3: appointed hospital contacts

Each hospital can have an appointed person (for example from Kaleida facilities) who looks after its entrance and parking pins.

1. **Database:** run `supabase/013_hospital_contacts.sql` once in the Supabase SQL Editor. The last query should return no rows and no error. Deploy 0.5.3 as usual; the installer checks that 013 is present.
2. **Ask the person to sign in once** at the site with their work email (a password or code is set up the usual way).
3. **Appoint them:** as a general BNMC approver, open the hospital card → **Appointed contact (BNMC staff only)** → enter their sign-in email, the name to show, title and organization → **Appoint contact**. They get a notification.
4. **What they see:** on that hospital's card, an **Update entrances and parking** button. Their suggestions go to **Hospital requests** marked **From appointed hospital contact**; you check the pins and approve. Nothing is public before approval.
5. **What the public sees:** "Entrances and parking maintained by *name, title, organization*, and checked by BNMC staff." Never their email.

Remove a contact from the same staff section; their past approved changes stay.

## 0.6.0: people and roles, universities and institutes

**Database:** run `supabase/013_hospital_contacts.sql` first if you have not yet, then `supabase/014_roles_and_anchors.sql` once. The last two queries list your active approvers and the two new drafts. The installer checks both.

**Roles, in plain terms**

| Role | Who | Can |
| --- | --- | --- |
| Contributor | Anyone signed in | Post listings, suggest hospital/institution changes, report problems |
| Category approver | Added on the People screen with categories ticked | Review listings in those categories (housing, food, events, parking) |
| General approver | Added with no categories ticked | Review everything, including hospitals and institutions, and manage people and roles |
| Appointed contact | Appointed from a hospital or institution card | Their entrance/parking updates are labeled in the queue; still reviewed |

**Manage people:** Staff dashboard → **People and roles** (or `#people`). Add a person by their sign-in email (they must have signed in once), choose categories (none = general approver), or switch them inactive. New approvers immediately receive the pending requests in their categories. The last active general approver cannot be removed or narrowed. Every change is logged under **Recent role changes**.

Recommended next step: add a second general approver, so suggestions you submit yourself can be reviewed by someone else.

**Universities and institutes:** a separate **Universities & institutes** button beside **Hospital directory** (or `#institutions`). Same cards, entrance/parking pins, appointed contacts and review; pins show **U** (university), **R** (research) or **B** (other campus institution). Two drafts are waiting in **Hospital requests**: UB Jacobs School of Medicine and Biomedical Sciences (955 Main Street) and Hauptman-Woodward Medical Research Institute (700 Ellicott Street). Their pins come from the campus building list when matched, otherwise an approximate point: check before approving. Roswell Park's draft from 0.4.0 may still be waiting there too. Add Conventus and other buildings with **Suggest a building**.

## 0.6.1: BNMC staff check (shared Supabase project)

The Supabase project is shared with another application, which defines its own `public.is_staff()`. Leave that function alone. Run `supabase/015_bnmc_staff_check.sql` once (safe to repeat): it adds `bnmc_is_staff()` and points BNMC's two staff-only functions at it. The final check should list `is_staff` with `other_app_version = true`, and `moderator_dashboard` and `set_listing_image` with `uses_bnmc_check = true`. Then deploy 0.6.1; the installer checks for 015.

## 0.7.0: BNMC in its own schema (one shared Supabase project)

Why and how: [docs/SHARED-SUPABASE.md](docs/SHARED-SUPABASE.md). In order:

1. **Deploy 0.7.0** (installer as usual). It still uses `public`, because `bnmc` does not exist yet; the site behaves exactly as before.
2. **Backup:** Supabase → Database → Backups (or note the latest daily backup time).
3. **Run `supabase/016_bnmc_schema.sql` once** in the SQL Editor. Expected check: `bnmc tables` 19, `bnmc functions` about 46, `BNMC tables left in public` 0, `function bodies still naming public…` 0, `other app is_staff still in public` true. Running it again only prints "already in the bnmc schema".
4. **Expose the schema:** Supabase → Settings → API → Exposed schemas (Data API) → add `bnmc` → Save. Between steps 3 and 4 the site cannot read BNMC data, so do them back to back (about a minute).
5. **Check:** within a minute the app switches to `bnmc` by itself. Hard-refresh; listings, hospitals, Staff dashboard and People and roles should work. To force it immediately, restart: `ssh root@159.203.143.149 'docker restart bnmc-staging'`.

**Undo:** run `supabase/rollback/016_bnmc_schema_rollback.sql`; the app returns to `public` by itself within ten minutes (or restart it), then remove `bnmc` from Exposed schemas.

Also new: adding someone who has no account now says so and explains how to create it (Supabase → Authentication → Add user, tick Auto Confirm).

## Managing people with SQL (`scripts/manage-people.sql`)

For a handful of approvers, edit the list at the top of `scripts/manage-people.sql` and run the whole file in the SQL Editor. Roles: `admin` (general approver), `approver` (with `categories`), `contact` (with `building`), `contributor`, `remove`. It creates missing accounts with the temporary password given, matches roles to the list, logs each change, refuses to leave the site without an admin, and works before and after migration 016. The table at the end shows everyone's role. The People and roles screen does the same for one person at a time.

## 0.9.0: campus directory (doctors' offices, businesses, university properties, other)

1. Run `supabase/017_more_place_kinds.sql` once in the SQL Editor (last line: `clinic_kind_ready = true`).
2. Deploy 0.9.0 as usual; the installer checks for 017.

The **Universities & institutes** button is now **Campus directory**, with a Type filter: Doctor's office / clinic (D pin), University property (U), Research institute (R), Business (B), Other (O). Hospitals keep their own directory (H). **Suggest a place** (beside the directories, and inside the campus directory) lets anyone signed in propose a place with its address, official link and map pin; it goes to **Staff dashboard → Hospital requests** for a general approver, like hospitals. Food, housing, events and parking still use **Post a listing**.

## 0.10.0: review inbox, one "+ Add" button, food within 0.3 miles

No database change. Deploy as usual.

- **Food & coffee within 0.3 miles:** the map, list and chat show food and coffee only within 0.3 miles of 640 Ellicott. Nothing is deleted or unpublished; the 101 farther restaurants are hidden and come back if the area is widened. To change it, set `FOOD_RADIUS_MILES=0.5` (0.1–3) in `/opt/bnmc/staging.env` and restart the app.
- **Review inbox** (Staff dashboard → review queue): groups with counts (All in area, Food & coffee, Parking, Homes, Events, Food outside the area). Warnings: *Possible duplicate* (same name within about 50 m), *Placeholder name* (e.g. "New Place"), *Missing address or pin*.
- **Batch approval:** pick a group, tick **Select all shown** (items with warnings stay unticked), check the list, **Approve N selected**. Each item goes through the same approval step as a single approval and is logged under your name; up to 200 at a time. Anything that changed meanwhile stays in the queue.
- **"+ Add to the map"** replaces "Post a listing": choose **Post a listing** (dated: rooms, events, parking, specials) or **Suggest a place** (permanent: doctors' offices, businesses, university property, hospitals, other). Each choice explains itself on hover and on screen.

## 0.11.0: business owners manage their listing

1. Run `supabase/018_listing_owners.sql` once in the SQL Editor (the last query returns no rows and no error).
2. Deploy 0.11.0 as usual; the installer checks for 018.

**For owners:** on a restaurant or parking listing, **Own or manage this business? Claim this page** → name, role, business phone, and how staff can confirm it. After approval the listing shows **✓ Owner-managed**, and the owner sees **Update hours, photo or website** on it (hours, website, phone, photo link). Each update waits for staff.

**For staff:** Staff dashboard → **Business owners** (or `#owners`). Confirm each claim with the business itself, ideally by calling a number you find independently, then **Approve owner** or **Reject** (with a note). Updates show *Now* vs *Proposed*; **Approve and publish** changes the public listing. General approvers can **Remove owner** with a note. Category approvers (e.g. food) can decide claims and updates in their category; nobody decides their own. All decisions are logged in Recent role changes.

## 0.12.0: full-screen map on bnmc.org

No database change. On laptops and desktops the embedded app now fits the window: only the listings column scrolls, the map fills the rest, and the chat button stays in the corner.

1. Deploy 0.12.0 as usual.
2. Replace the Custom HTML block on https://bnmc.org/around-bnmc/ with `wordpress/around-bnmc-block.html`, click Update, and purge the NitroPack cache. The block sizes the frame to the window, hides the big site footer on this page only, and adds a slim "Back to BNMC.org · Join the newsletter" bar.
