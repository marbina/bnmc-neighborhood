-- BNMC Nearby 015: BNMC's own staff check, so BNMC stops depending on public.is_staff().
-- Why: this Supabase project is shared with another application, whose public.is_staff()
-- (based on public.my_role(): admin, pm, design, sales) replaced BNMC's version. Changing
-- is_staff() back would change that other application's permissions, so BNMC now uses
-- public.bnmc_is_staff() instead and leaves is_staff() untouched.
-- Rewrites only the two BNMC functions that called is_staff(): set_listing_image and
-- moderator_dashboard, from their live definitions. Safe to run more than once.
begin;
create or replace function public.bnmc_is_staff() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.approvers where user_id = auth.uid() and is_active);
$$;
revoke all on function public.bnmc_is_staff() from public, anon, authenticated;
grant execute on function public.bnmc_is_staff() to authenticated;

do $$
declare f record; def text;
begin
 for f in select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace
          where n.nspname='public' and p.proname in ('set_listing_image','moderator_dashboard') loop
  def := pg_get_functiondef(f.oid);
  if def like '%public.is_staff()%' then
   execute replace(def,'public.is_staff()','public.bnmc_is_staff()');
  end if;
 end loop;
end $$;
commit;

-- Check: is_staff stays the other application's version; both BNMC functions use bnmc_is_staff.
select p.proname, position('bnmc_is_staff' in pg_get_functiondef(p.oid))>0 as uses_bnmc_check,
       position('my_role' in pg_get_functiondef(p.oid))>0 as other_app_version
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public' and p.proname in ('is_staff','set_listing_image','moderator_dashboard') order by 1;
