# One Supabase project, several applications

BNMC Nearby shares one Supabase project (one Postgres database, one sign-in system) with other applications: a sensor/gateway application, a jobs/projects application, a hospitality/sales application and SavyCraft agents. This is deliberate: one base for every application. These rules keep the applications from breaking each other.

## Rules (every application, every agent)

1. **One schema per application.** BNMC uses `bnmc` (from migration 016). Others should follow, for example `sensors`, `jobs`, `hospitality`, `savycraft`.
2. **`public` is shared ground only:** `profiles`, `organizations` and the sign-up trigger `handle_new_user` (it creates a `profiles` row for every new account). No application creates, replaces or drops anything else in `public`.
3. **Accounts are shared; roles are not.** Everyone signs in through `auth.users`. Each application keeps its own roles (BNMC: `bnmc.approvers`, `bnmc.hospital_contacts`; jobs: `my_role()`). A role in one application grants nothing in another.
4. **Never use a generic function name in a shared schema.** The 2026-11-30 incident: the jobs application's `public.is_staff()` replaced BNMC's, so BNMC approvers lost staff access. BNMC now uses `bnmc.bnmc_is_staff()`.
5. **Expose each schema to the API** in Supabase → Settings → API → Exposed schemas. Servers select it with the `Accept-Profile` / `Content-Profile` headers (supabase-js: `db: { schema }`).
6. **Keys:** one project means one service-role key. It stays server-side in every application. Rotate it if any application ever exposed it.
7. **Guardrail:** BNMC's test suite fails if a migration numbered 017 or later writes to `public`.

## Inventory (2026-11-30, before 016)

| Owner | Objects in `public` |
| --- | --- |
| BNMC Nearby | 19 tables (`listings`, `requests`, `approvers`, `notifications`, `hospitals`, `reference_places`, `parking_signups`, …) and about 46 functions; moved to `bnmc` by 016 |
| Sensors | `gateways`, `sensors`, `bearings`, `alarms`, `telemetry`, `raw_waveforms`, … and 10 views |
| Jobs / projects | `jobs`, `clients`, `budget_actuals`, `issues`, `files`, `my_role`, `is_manager`, `sign_off`, `is_staff` |
| Hospitality / sales | `menu_items`, `beer_details`, `wine_details`, `shifts`, `staff`, `daily_sales`, `events`, `local_events` |
| SavyCraft | `sc_*` tables |
| Shared | `profiles`, `organizations`, `handle_new_user` (trigger `on_auth_user_created` on `auth.users`) |

No other application's function referenced a BNMC table, so BNMC could move on its own.

## Moving BNMC (016)

`supabase/016_bnmc_schema.sql` moves BNMC's tables (with data, indexes, constraints, policies, triggers and grants) and functions to `bnmc` and repoints function bodies. `supabase/rollback/016_bnmc_schema_rollback.sql` reverses it. App 0.7.0 detects which schema holds BNMC's data and works with either, so the order is: deploy 0.7.0 → backup → run 016 → expose `bnmc` → check.
