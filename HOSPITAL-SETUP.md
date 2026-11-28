# Hospital directory 0.4.0

This release adds an approved hospital directory, map markers, walking origins, official website links, public contact and visitor information, reported accessibility, contributor suggestions, private reports, and a staff review queue. Claude can search hospitals and search nearby listings from a hospital origin. The directory works without Claude as well.

It includes the apartment-query correction from hotfix 0.3.1. No API key changes are needed. Installation accepts either the verified 0.3.0 runtime or the 0.3.1 hotfix runtime, preserving the current environment and retaining the previous container for rollback.

## 1. Apply the database migration first

In your existing Supabase project's SQL editor, open and run the complete file `supabase/010_hospital_directory.sql` ONCE. Migration 009 must already be installed. The script is transactional; a failed run rolls back. Do not re-run a successful migration.

It creates a separate hospital directory and request/audit tables, adds two notification types, and creates three private drafts. It does not publish these drafts or alter existing rental/event records, approver categories, reference buildings, or accounts.

General BNMC approvers are existing rows in `public.approvers` with `is_active=true` and empty `categories` (`{}`). Category-specific housing/food/event/parking approvers do not automatically gain hospital review rights. WordPress admin access is separate from BNMC application approval access.

Check the existing general approver list in the Supabase SQL editor:

```sql
select user_id, display_name, categories
from public.approvers
where is_active and cardinality(categories) = 0;
```

If this returns no rows, an application owner must designate a general approver before reviewing hospital entries. No permission grants are changed automatically. A contributor's request must be reviewed by a different general approver; staff who submit their own corrections need another general approver. The initial system-created drafts can be reviewed by any active general approver.

## 2. Upload and install

From Terminal on your Mac:

```bash
scp "$HOME/Downloads/bnmc/bnmc-hospitals-update-0.4.zip" root@159.203.143.149:/tmp/
ssh root@159.203.143.149 'python3 -m zipfile -e /tmp/bnmc-hospitals-update-0.4.zip /opt/bnmc/hospitals-0.4 && python3 /opt/bnmc/hospitals-0.4/bnmc/scripts/install-hospitals.py'
```

The installer verifies the running source against known 0.3.0 / 0.3.1 checksums, checks migrations 009 and 010, builds and checks a candidate, and switches only if checks pass. It preserves `/opt/bnmc/staging.env` and does not change Nginx, SSH, firewall rules or SQL. Save its rollback instructions; do not run them after a successful deployment. An application rollback can leave the additive SQL migration in place.

Verify:

```bash
curl -fsS https://159-203-143-149.sslip.io/api/config
```

Expected: `release_version` is `0.4.0`, `hospital_directory` is `true`, and `chat.enabled` remains `true` when the Claude key is configured.

## 3. Review the initial drafts

Open https://159-203-143-149.sslip.io/ and refresh with Command+Shift+R. Sign in with a general BNMC approver account. Open **Staff dashboard → Hospital requests**, or https://159-203-143-149.sslip.io/#hospital-review.

There are three consolidated draft facilities:

- Buffalo General Medical Center / Gates Vascular Institute, with BGMC/GVI aliases.
- Golisano Children's Hospital of Buffalo, with Oishei and former-name aliases.
- Roswell Park Comprehensive Cancer Center, with its former institute name as an alias.

Building coordinates come from the existing reference records. They do not certify an entrance. The combined Buffalo General/Gates record avoids the duplicate names already in the reference directory; research buildings were not imported as hospitals. Existing reference records remain untouched.

Check each official source and map position, add a review note, check the verification box, then approve. Initial unknown phone, entrance, parking and accessibility fields stay unknown until someone proposes and independently approves the details. Use **Suggest a correction** after publication to fill them in. If an initial draft is wrong, reject it with an explanation and propose a corrected hospital entry. Do not approve an incorrect draft merely to edit it.

Source pages used to prepare the private drafts:

- [Buffalo General / Gates official website](https://www.buffalogeneral.org/)
- [Golisano Children's Hospital official website](https://www.ochbuffalo.org/)
- [Roswell Park official contact page](https://www.roswellpark.org/contact)

The public directory and chat will show no hospitals until staff approves at least one draft. Unknown accessibility does not pass the reported step-free filter.

## 4. Test the public page and chat

Open https://bnmc.org/around-bnmc/ and refresh. **Hospital directory** opens a searchable list with former-name aliases. Approved entries appear as H markers on the map, respecting the selected 0.3, 1 or 3 mile campus radius. Clicking a hospital opens details and centers the map.

Try:

- “Where is Oishei hospital?”
- “Show hospitals near campus.”
- “Find parking near Roswell Park.”
- “Apartments under $1500 within a 15 minute walk of Buffalo General.”

Hospital details offer nearby apartment/parking searches, a walking-origin selector, official links, Google walking directions, a correction form, reporting and removal requests. Estimates are labeled; map pins may identify buildings rather than entrances. No appointment scheduling, live parking occupancy, emergency wait times, clinical recommendations or medical triage are supplied.

## Approval and report workflow

1. Signed-in contributor submits a new entry, correction, removal request or problem report.
2. The database validates allowed fields and area, rate-limits submissions to 10/person/day, records the request and creates in-app notifications for active general approvers.
3. Existing published data stays unchanged while review is pending. A contributor sees only their own requests; other users cannot see their reports or notes.
4. A different general approver checks the official source and map pin, confirms verification, and approves or rejects with a written explanation.
5. Approved entries/corrections update the public directory and verification date atomically. Changes based on an obsolete revision fail instead of overwriting a newer record. Removal requires approval and hides the hospital.
6. Reports are private investigation tasks. Marking a report resolved records the staff response but does not itself change or remove a hospital. Propose a correction or removal separately when needed.
7. The contributor receives an in-app decision update. Existing Mailgun/notifier settings can email these notifications when configured. The latest observed server logs reported email disabled, so do not assume email delivery until those settings are configured and tested.

The contributor dashboard has **My hospital requests**; the staff dashboard has **Hospital requests**. Notifications link to the corresponding screens. The staff queue prioritizes oldest pending requests, followed by history, with a maximum 300 records per response. Owners see their recent 300 requests.

Hospital records do not inherit rental expiration. Their last verification date is shown, and the interface labels records older than 180 days as due for source review. They remain public until an approved removal. Verification is a staff confirmation, not an automatic source scan or independent accessibility certification.

## Security and validation

- All public directory reads use anonymous Supabase permissions; chat receives only approved hospital names, IDs and aliases as origin context. It does not receive private reports or staff notes.
- Writes happen only through validated request/review functions, with author and reviewer identities derived from the signed-in account. Direct browser writes to hospitals, requests and audit records are denied. Audit history is append-only.
- Source/website URLs require HTTPS without embedded credentials. The server does not fetch arbitrary source URLs. Text is escaped or rendered as text in the interface.
- The existing API key remains server-only in `/opt/bnmc/staging.env`, owned by root with mode 600. No secrets belong in the release ZIP or WordPress page.
- Automated checks exercise the database migration and permissions, self-review prevention, stale revisions, private reports, notifications, hospital UI and walking origins, Claude search selection, ordinary listing workflows and the apartment-query regression.

No live migration, production publication, paid Claude request, or real browser visual review was performed while preparing this package. Apply the SQL and deploy using the commands above, then verify with real contributor and general approver accounts.
