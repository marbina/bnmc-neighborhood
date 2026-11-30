# GitHub checks and deployment

This repository holds the BNMC Nearby source. The application runs on the existing droplet, embedded in the BNMC WordPress page. Pushing source does not deploy the application.

## Automatic checks

The **Checks** workflow runs on pushes and pull requests. It installs development dependencies, checks JavaScript syntax, runs the application/database/interface tests and the one-time admin reset tool's offline tests. It also builds the pinned Linux amd64 Docker image and checks non-root startup. It does not need Supabase, Claude, Mailgun or SSH credentials.

## Deployment remains manual

Use the versioned deployment packages and instructions in `HOSPITAL-SETUP.md` for the current manual rollout. Hospital migration 010 must be applied before version 0.4.0. Existing environment files stay on the droplet; never upload them to this repository.

The **Stage, review, release** workflow is available through **Actions → Run workflow**. It is not triggered by a push. Configure it before using it:

1. Create separate `staging` and `production` GitHub environments.
2. For each environment, configure `DROPLET_SSH_KEY`, `DROPLET_KNOWN_HOSTS` and `DROPLET_SSH_TARGET` as GitHub Actions secrets. Use a dedicated deployment account/key. These are not included in this repository.
3. Prepare `/opt/bnmc/staging.env` and `/opt/bnmc/production.env` on the droplet with the correct database, origins and service settings. The existing live setup uses the staging container; prepare the production environment and routing explicitly before promoting there.
4. Apply the required migrations to each corresponding database before deployment. Prefer separate staging and production databases.
5. Configure required production reviewers, prevent self-review and disable administrator bypass. The workflow verifies those controls and fails closed if they are unavailable or unconfigured.
6. Set the repository secret `ENVIRONMENT_READ_TOKEN` to a minimally scoped token that can read the repository's environment protection settings. The policy check fails without it. Required reviewer availability depends on the GitHub plan and repository visibility; use the documented protection check as authoritative.
7. Run the workflow deliberately. It builds and checks an artifact, deploys staging, checks approval protection, then promotes the same artifact after production approval.

No repository secrets, environment permissions or branch protection settings were configured during the initial source upload. The website's staff listing/hospital approval workflow is separate from GitHub's software release approval workflow.

## Staff accounts

Staff authorization lives in the Supabase `approvers` table. General approvers have an empty category array and active status; they can review hospital requests. WordPress administrators, GitHub collaborators and droplet administrators are separate roles.

`admin-reset-password.py` is an optional, local-only recovery tool. It prompts for an administrative key and password without displaying or saving them, checks the selected account and active staff status, updates only its password, then verifies both direct and website sign-in. `--verify` checks sign-in without resetting. Do not put admin keys or account passwords in GitHub issues, code, workflow logs, or `.env.example`.
