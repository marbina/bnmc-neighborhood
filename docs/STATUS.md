# BNMC Nearby status

## Source and hosting

- Application source: version 0.4.0, including hospital directory and apartment chat query correction.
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
- Verified run: https://github.com/marbina/bnmc-neighborhood/actions/runs/46109136982
- Current checks also build the pinned amd64 Docker image and test that it starts as a non-root user with working health/config endpoints. See the repository's Checks workflow for the latest result.
- The corrected apartment database projection was previously verified read-only against live Supabase. No paid Claude request or production mutation was part of this GitHub upload.

## Still requiring live confirmation

- Staff password sign-in: the admin update was accepted, but a separately entered password later failed verification. The recovery utility now tests the exact newly set password immediately against Supabase and the website; the user's final result is not yet confirmed. Never record passwords, tokens or admin keys here.
- Hospital migration 010, deployment of version 0.4.0 and approval of the three private initial hospital drafts need confirmation from the operator. Source availability does not establish that the running site has been upgraded.
- Email delivery was last observed disabled; configure and verify Supabase Auth SMTP and application notification email separately.
- GitHub deployment environments, secrets, production reviewers and routing require setup before using the manual release workflow.
- Real browser, contributor/approver and live Claude checks remain necessary after deployment. Walking times are estimates unless optional route credentials are configured.

## Next work

1. Confirm staff sign-in using the local reset-and-immediate-verification utility.
2. Confirm migration 010 and the hospital release using `HOSPITAL-SETUP.md`.
3. Review and approve hospital drafts with a general approver, then verify them on the map and in chat.
4. Configure email, release protections and production deployment separately with explicit approval.
