-- Keep existing locked writes. Capture the row after the badge BEFORE trigger.
do $patch$
declare f regprocedure; src text; stmt text; patched text;
begin
 foreach f in array array['public.apex_mining_claim(bigint)'::regprocedure,
                          'public.apex_restart_mining_session(bigint)'::regprocedure] loop
  src := pg_get_functiondef(f);
  stmt := substring(src from 'update public.users as u[^;]+;');
  if stmt is null or position('balance = v_new_balance' in stmt)=0 then
    raise exception 'Unexpected settlement in %',f;
  end if;
  if position('returning u.balance into v_new_balance' in stmt)>0 then continue; end if;
  if md5(src) not in ('0fb0b7628446c69d5b3fa9cad8b11a1d','bd33811d00f62e46da170239a88276ae') then
    raise exception 'Review changed function %',f;
  end if;
  patched := replace(src,stmt,left(stmt,-1)||E'\n  returning u.balance into v_new_balance;\n  v_claimed := v_new_balance - v_balance;');
  execute patched;
 end loop;
end $patch$;

-- Only the authenticated Worker supplies p_id. Never return payment references.
create or replace function public.apxn_mining_display(p_id text)
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object(
   'from', u.last_claim, 'until', coalesce(u.mining_session_ends_at,u.last_claim+interval '24 hours'),
   'badge', (select max(b.awarded_at) from public.user_badges b
             where b.telegram_id=p_id and b.badge_code='EARLY_MINER'),
   'periods', (select jsonb_agg(jsonb_build_array(greatest(k.started_at,c.opens_at),k.ends_at,k.rate))
     from public.apxn_kyc_mining_periods k cross join public.apxn_kyc_mining_control c
     where c.singleton and c.enabled and c.opens_at<=now() and k.telegram_id=p_id
       and k.ends_at>u.last_claim and k.started_at<=now()))
 from public.users u where u.telegram_id=p_id
$$;
revoke all on function public.apxn_mining_display(text) from public, anon, authenticated;
grant execute on function public.apxn_mining_display(text) to service_role;
