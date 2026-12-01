# BNMC Nearby working rules

Read `docs/STATUS.md` before starting and update it before finishing. Follow these shared rules for every change.

- The development Mac uses Apple Silicon; servers use x86. Build images with `--platform linux/amd64` or let CI build them.
- Plan first for big changes. Ask before deleting data, touching production, or adding dependencies.
- Never put secrets in source, logs, commits, or images. Never commit `.env`; `.env.example` contains placeholders only.
- One shared Supabase project for all applications. BNMC objects live in the `bnmc` schema (migration 016); never create, replace or drop anything in `public`, which holds only shared `profiles`, `organizations` and `handle_new_user`. Never reuse generic names (`is_staff`, `events`, `staff`, …). See `docs/SHARED-SUPABASE.md`.
- Use Postgres only. Supabase tables must have RLS. Administrative/service-role keys stay server-side; the recovery utility prompts locally and does not save them.
- Docker images must use a non-root user, pinned base images, and host ports bound to `127.0.0.1`.
- Test changes involving authentication, money, or personal data.
- Explain changes and how to test them in plain language.
- Pushes run checks only. Droplet deployments remain manual and require approval. Staff content approval and GitHub software release approval are separate workflows.
- The canonical local checkout is `~/Downloads/bnmc`. Do not upload dependency folders, release ZIPs, duplicate exports, or local credentials.
