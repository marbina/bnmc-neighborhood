-- BNMC Nearby 016: move BNMC into its own "bnmc" schema inside the shared Supabase project.
-- Apply once, after deploying app 0.7.0 (which works with either schema) and taking a backup.
-- Then add "bnmc" under Supabase → Settings → API → Exposed schemas.
--
-- What it does: moves BNMC's 19 tables and its functions from public to bnmc. Data,
-- indexes, constraints, row-level security policies, triggers and grants move with them;
-- nothing is copied or deleted. Function bodies that name BNMC objects as public.x are
-- rewritten to bnmc.x. Other applications' objects (is_staff, my_role, profiles,
-- handle_new_user, events, jobs, sensors, sc_*, …) are not touched.
-- Undo: supabase/rollback/016_bnmc_schema_rollback.sql
begin;
create schema if not exists bnmc;
grant usage on schema bnmc to anon, authenticated, service_role;
-- Same defaults Supabase applies to public; BNMC migrations still revoke and grant explicitly.
alter default privileges in schema bnmc grant all on tables to anon, authenticated, service_role;
alter default privileges in schema bnmc grant all on functions to anon, authenticated, service_role;
alter default privileges in schema bnmc grant all on sequences to anon, authenticated, service_role;

do $$
declare
 tables text[] := array['approval_decisions','approvers','audit_log','expiry_reminders','hospital_audit','hospital_contacts','hospital_requests','hospitals','listings','notifications','notifier_keys','parking_signups','problem_reports','reference_places','report_history','request_approvers','requests','role_audit','saved_searches'];
 functions text[] := array['appoint_hospital_contact','audit_log_append_only','bnmc_is_staff','can_moderate','claim_email_batch','community_listing_published','contributor_dashboard','hospital_audit_immutable','hospital_contact_cards','hospital_request_queue','is_assigned','is_hospital_reviewer','is_parking_staff','moderator_dashboard','my_reports','notifier_ok','notify_hospital_request','notify_listing_matches','on_parking_signup','on_request_submitted','people_and_roles','queue_expiry_notices','record_email_result','remove_hospital_contact','report_queue','resolve_report','review_hospital_request','review_queue','review_request','revise_request','revise_request_before_community','role_audit_immutable','set_approver','set_bnmc_managed','set_listing_image','submit_hospital_request','submit_listing_revision','submit_report','unpublish_own_listing','update_parking_signup','valid_accessibility','valid_hospital_access_points','valid_hospital_data','withdraw_request','within_campus'];
 names text; t text; f record; def text; moved_t int := 0; moved_f int := 0;
begin
 if to_regclass('public.listings') is null and to_regclass('bnmc.listings') is not null then
  raise notice 'BNMC is already in the bnmc schema. Nothing to do.'; return;
 end if;
 foreach t in array tables loop
  if to_regclass('public.'||t) is null then raise exception 'Expected BNMC table public.% is missing; no changes made', t; end if;
  if to_regclass('bnmc.'||t) is not null then raise exception 'bnmc.% already exists; no changes made', t; end if;
 end loop;
 foreach t in array tables loop execute format('alter table public.%I set schema bnmc', t); moved_t := moved_t+1; end loop;
 for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace
          where n.nspname='public' and p.proname = any(functions) loop
  execute format('alter function %s set schema bnmc', f.sig); moved_f := moved_f+1;
 end loop;
 -- Point bodies at bnmc for BNMC names only (word-bounded), leaving any other public.x alone.
 names := array_to_string(tables||functions,'|');
 for f in select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='bnmc' and p.prokind='f' loop
  def := pg_get_functiondef(f.oid);
  if def ~ ('public\.('||names||')\M') then
   execute regexp_replace(def, 'public\.('||names||')\M', 'bnmc.\1', 'g');
  end if;
 end loop;
 raise notice 'Moved % tables and % functions to bnmc.', moved_t, moved_f;
end $$;
commit;
notify pgrst, 'reload schema';

-- Check: BNMC objects now in bnmc, none left in public, other applications' objects unchanged.
select 'bnmc tables' as item, count(*)::text as value from pg_tables where schemaname='bnmc'
union all select 'bnmc functions', count(*)::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='bnmc'
union all select 'BNMC tables left in public', count(*)::text from pg_tables where schemaname='public' and tablename in ('listings','requests','approvers','hospitals','notifications')
union all select 'function bodies still naming public.listings/requests/approvers', count(*)::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='bnmc' and p.prosrc ~ 'public\.(listings|requests|approvers)\M'
union all select 'other app is_staff still in public', (to_regprocedure('public.is_staff()') is not null)::text;
