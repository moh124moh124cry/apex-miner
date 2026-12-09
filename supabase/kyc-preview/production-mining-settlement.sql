-- Dormant production KYC speed settlement. Never copy preview rates into this ledger.
create table if not exists public.apxn_kyc_mining_control (
 singleton boolean primary key default true check(singleton),
 enabled boolean not null default false,
 opens_at timestamptz not null default '2027-01-01T00:00:00+01:00'
);
insert into public.apxn_kyc_mining_control(singleton,enabled) values(true,false) on conflict(singleton) do nothing;
create table if not exists public.apxn_kyc_mining_periods (
 id uuid primary key default gen_random_uuid(),
 telegram_id text not null references public.users(telegram_id),
 started_at timestamptz not null,
 ends_at timestamptz not null,
 rate numeric not null check(rate in (0.006,0.007,0.008,0.010,0.030,0.040,0.050,0.060)),
 payment_reference text not null unique,
 check(ends_at>started_at)
);
create index if not exists apxn_kyc_mining_periods_user_time on public.apxn_kyc_mining_periods(telegram_id,started_at,ends_at);
alter table public.apxn_kyc_mining_control enable row level security;
alter table public.apxn_kyc_mining_periods enable row level security;
revoke all on public.apxn_kyc_mining_control,public.apxn_kyc_mining_periods from public,anon,authenticated,service_role;
grant select on public.apxn_kyc_mining_control,public.apxn_kyc_mining_periods to service_role;
-- No production writer until verified Telegram Stars payments and real KYC are implemented.
-- Split the accrual window at each speed change. Pay only the highest applicable speed.
create or replace function public.apxn_kyc_mining_points(p_id text,p_from timestamptz,p_to timestamptz)
returns numeric language sql stable security invoker set search_path='' as $$
 with periods as (
   select greatest(started_at,p_from) as a,least(ends_at,p_to) as b,rate
   from public.apxn_kyc_mining_periods
   where telegram_id=p_id and started_at<p_to and ends_at>p_from and p_to>p_from
 ), cuts as (
   select a as t from periods union select b from periods
 ), segments as (
   select t as a,lead(t) over(order by t) as b from cuts
 )
 select coalesce(sum(extract(epoch from(s.b-s.a))*coalesce((select max(p.rate) from periods p where p.a<=s.a and p.b>=s.b),0)),0)
 from segments s where s.b>s.a;
$$;
create or replace function public.apxn_kyc_mining_settle(p_id text,p_from timestamptz,p_to timestamptz)
returns numeric language plpgsql stable security invoker set search_path='' as $$
declare v_enabled boolean; v_opens timestamptz;
begin
 select enabled,opens_at into v_enabled,v_opens from public.apxn_kyc_mining_control where singleton;
 if not coalesce(v_enabled,false) or now()<v_opens or p_from is null or p_to is null or p_to<=v_opens then return 0;end if;
 return public.apxn_kyc_mining_points(p_id,greatest(p_from,v_opens,p_to-interval '24 hours'),least(p_to,now()));
end $$;
revoke all on function public.apxn_kyc_mining_points(text,timestamptz,timestamptz), public.apxn_kyc_mining_settle(text,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.apxn_kyc_mining_points(text,timestamptz,timestamptz), public.apxn_kyc_mining_settle(text,timestamptz,timestamptz) to service_role;
-- Preserve current RPC names, signatures, privileges, and all existing calculations.
do $patch$
declare v_fn regprocedure; v_def text; v_marker text:='  v_new_balance := v_balance + v_claimed;';
begin
 foreach v_fn in array array['public.apex_mining_claim(bigint)'::regprocedure,'public.apex_restart_mining_session(bigint)'::regprocedure] loop
  v_def:=pg_get_functiondef(v_fn);
  if position('public.apxn_kyc_mining_settle(' in v_def)>0 then continue;end if;
  if (length(v_def)-length(replace(v_def,v_marker,'')))/length(v_marker)<>1 or position('v_accrual_end' in v_def)=0 then raise exception 'Unexpected mining function %',v_fn;end if;
  execute replace(v_def,v_marker,'  v_claimed := v_claimed + public.apxn_kyc_mining_settle(p_telegram_id::text,v_last_claim,v_accrual_end);'||chr(10)||v_marker);
 end loop;
end $patch$;
