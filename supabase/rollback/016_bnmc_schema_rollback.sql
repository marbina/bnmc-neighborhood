-- Undo 016: move BNMC's tables and functions from bnmc back to public.
-- Use only if 0.7.0 must be rolled back. The 0.7.0 app keeps working (it falls back to public);
-- remove "bnmc" from Settings → API → Exposed schemas afterwards. Safe to run more than once.
begin;
do $$
declare
 tables text[] := array['approval_decisions','approvers','audit_log','expiry_reminders','hospital_audit','hospital_contacts','hospital_requests','hospitals','listings','notifications','notifier_keys','parking_signups','problem_reports','reference_places','report_history','request_approvers','requests','role_audit','saved_searches'];
 functions text[] := array['appoint_hospital_contact','audit_log_append_only','bnmc_is_staff','can_moderate','claim_email_batch','community_listing_published','contributor_dashboard','hospital_audit_immutable','hospital_contact_cards','hospital_request_queue','is_assigned','is_hospital_reviewer','is_parking_staff','moderator_dashboard','my_reports','notifier_ok','notify_hospital_request','notify_listing_matches','on_parking_signup','on_request_submitted','people_and_roles','queue_expiry_notices','record_email_result','remove_hospital_contact','report_queue','resolve_report','review_hospital_request','review_queue','review_request','revise_request','revise_request_before_community','role_audit_immutable','set_approver','set_bnmc_managed','set_listing_image','submit_hospital_request','submit_listing_revision','submit_report','unpublish_own_listing','update_parking_signup','valid_accessibility','valid_hospital_access_points','valid_hospital_data','withdraw_request','within_campus'];
 names text; t text; f record; def text;
begin
 if to_regclass('bnmc.listings') is null then raise notice 'BNMC is not in the bnmc schema. Nothing to do.'; return; end if;
 foreach t in array tables loop
  if to_regclass('public.'||t) is not null then raise exception 'public.% already exists; no changes made', t; end if;
 end loop;
 foreach t in array tables loop if to_regclass('bnmc.'||t) is not null then execute format('alter table bnmc.%I set schema public', t); end if; end loop;
 for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='bnmc' and p.proname = any(functions) loop
  if to_regprocedure(replace(f.sig::text,'bnmc.','public.')) is not null then raise exception '% already exists in public; no changes made', f.sig; end if;
  execute format('alter function %s set schema public', f.sig);
 end loop;
 names := array_to_string(tables||functions,'|');
 for f in select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname = any(functions) and p.prokind='f' loop
  def := pg_get_functiondef(f.oid);
  if def ~ ('bnmc\.('||names||')\M') then execute regexp_replace(def, 'bnmc\.('||names||')\M', 'public.\1', 'g'); end if;
 end loop;
end $$;
commit;
notify pgrst, 'reload schema';
select count(*) as bnmc_objects_left from pg_tables where schemaname='bnmc';
