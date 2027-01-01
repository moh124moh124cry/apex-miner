set local lock_timeout='3s';
-- One-time transactional installation. Pause only this job with cron.unschedule('apxn-weekly-verified').
create schema apxn_week;
revoke all on schema apxn_week from public,anon,authenticated,service_role;
create table apxn_week.activity(
 telegram_id text not null, origin timestamptz not null, day_no integer not null check(day_no>=0),
 observed timestamptz not null, source text not null,
 primary key(telegram_id,origin,day_no),
 check(observed>=origin+day_no*interval '24 hours' and observed<origin+(day_no+1)*interval '24 hours')
);
create table apxn_week.journal(
 telegram_id text not null, origin timestamptz not null, cycle integer not null check(cycle>0),
 processed timestamptz not null, days integer not null check(days between 0 and 7), badge boolean not null,
 pct integer not null, basis numeric not null check(basis>=0 and basis<'Infinity'::numeric),
 amount numeric not null check(amount=basis*pct*0.01),
 primary key(telegram_id,origin,cycle),
 check(processed>=origin+cycle*interval '168 hours'),
 check(pct=case when badge then case when days=7 then 30 else 15 end else case when days=7 then 15 else 5 end end)
);
revoke all on all tables in schema apxn_week from public,anon,authenticated,service_role;
create function apxn_week.note(uid text, kind text, stamp timestamptz default null)
returns void language plpgsql set search_path='' as $$
declare base timestamptz; t timestamptz; d integer;
begin
 select completed_at into base from public.apxn_kyc_memberships where telegram_id=uid;
 if base is null then return; end if;
 perform pg_advisory_xact_lock(170127,hashtext(uid));
 t:=coalesce(stamp,clock_timestamp());
 if t<base or t>clock_timestamp() then return; end if;
 d:=floor(extract(epoch from t-base)/86400)::int;
 if exists(select from apxn_week.journal where telegram_id=uid and origin=base and cycle=d/7+1) then return; end if;
 insert into apxn_week.activity values(uid,base,d,t,kind) on conflict do nothing;
end $$;
create function apxn_week.observe() returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform apxn_week.note(new.telegram_id::text,tg_argv[0]);
 return new;
end $$;
-- Ignore passive balance changes, referral awards, unfulfilled orders and polling.
create trigger weekly_user after update of last_claim,mining_session_ends_at,last_checkin_date,
 last_twitter_task_at,last_telegram_task_at,last_ad_reward_at,article_last_claim_date,youtube_video_last_claim_date
 on public.users for each row when (
 (new.last_claim,new.mining_session_ends_at,new.last_checkin_date,new.last_twitter_task_at,new.last_telegram_task_at,
 new.last_ad_reward_at,new.article_last_claim_date,new.youtube_video_last_claim_date) is distinct from
 (old.last_claim,old.mining_session_ends_at,old.last_checkin_date,old.last_twitter_task_at,old.last_telegram_task_at,
 old.last_ad_reward_at,old.article_last_claim_date,old.youtube_video_last_claim_date))
 execute function apxn_week.observe('mining/checkin/task/ad');
create trigger weekly_social after update of channel_joined,group_joined,twitter_joined on public.users for each row
 when ((new.channel_joined and old.channel_joined is not true) or (new.group_joined and old.group_joined is not true)
 or (new.twitter_joined and old.twitter_joined is not true)) execute function apxn_week.observe('social');
create trigger weekly_site after insert on public.website_task_claims for each row execute function apxn_week.observe('website');
create trigger weekly_staking after insert on public.apxn_staking_events for each row when(new.event_type in ('activated','claimed')) execute function apxn_week.observe('staking');
create trigger weekly_boost after insert on public.mining_boost_events for each row execute function apxn_week.observe('boost');
create trigger weekly_stars after insert on public.stars_boost_payments for each row execute function apxn_week.observe('stars');
create trigger weekly_kyc after insert on public.apxn_kyc_star_payments for each row when(new.outcome='delivered') execute function apxn_week.observe('kyc');
create trigger weekly_badge after insert on public.apxn_badge_payments for each row when(new.outcome='delivered') execute function apxn_week.observe('badge');
create trigger weekly_auto after update of last_automation_activity on private.apxn_auto7_pass for each row
 when(new.last_automation_activity is not null and new.last_automation_activity is distinct from old.last_automation_activity)
 execute function apxn_week.observe('auto7');
create trigger weekly_pass after update of paid_at on private.apxn_auto7_invoice for each row
 when(new.paid_at is not null and old.paid_at is null) execute function apxn_week.observe('pass');
create trigger weekly_wallet after insert or update of wallet_address on public.user_wallets for each row execute function apxn_week.observe('wallet');
-- Install only while each historical completion is evidenced in the first 24h.
insert into apxn_week.activity
 select m.telegram_id,m.completed_at,0,p.received_at,'kyc' from public.apxn_kyc_memberships m
 join public.apxn_kyc_star_payments p on p.telegram_id=m.telegram_id and p.received_at=m.completed_at
 where p.outcome='delivered' and p.refunded_at is null on conflict do nothing;
do $$begin
 if exists(select from public.apxn_kyc_memberships m where m.completed_at is not null and
 (m.completed_at<=clock_timestamp()-interval '24 hours' or not exists(select from apxn_week.activity a
 where a.telegram_id=m.telegram_id and a.origin=m.completed_at and a.day_no=0)))
 then raise exception 'Recheck historical evidence'; end if;
end$$;
create function public.apxn_week_session(p_id text,p_auth bigint default null,p_wallet boolean default false)
returns void language plpgsql security definer set search_path='' as $$
begin
 if p_wallet then perform apxn_week.note(p_id,'wallet-view');
 elsif p_auth between extract(epoch from clock_timestamp())-86400 and extract(epoch from clock_timestamp())
 then perform apxn_week.note(p_id,'telegram',to_timestamp(p_auth)); end if;
end $$;
revoke all on function public.apxn_week_session(text,bigint,boolean) from public,anon,authenticated;
grant execute on function public.apxn_week_session(text,bigint,boolean) to service_role;
create function apxn_week.progress(uid text,base timestamptz) returns jsonb language sql security definer stable set search_path='' as $$
 with next as (select coalesce(max(cycle),0) n from apxn_week.journal where telegram_id=uid and origin=base)
 select jsonb_build_object('due',base+(n+1)*interval '168 hours','days',
 (select count(*) from apxn_week.activity where telegram_id=uid and origin=base and day_no between n*7 and n*7+6)) from next
$$;
create function apxn_week.run() returns integer language plpgsql set search_path='' set lock_timeout='2s' as $$
declare r record; b numeric; credit numeric; pct integer; held boolean; days integer; total integer:=0; t timestamptz;
begin
 if not pg_try_advisory_xact_lock(728190348::bigint) then return 0; end if;
 if not exists(select from public.apxn_kyc_mining_control where singleton and enabled and now()>=opens_at for share) then return 0; end if;
 for r in select m.telegram_id uid,m.completed_at base,j.n from public.apxn_kyc_memberships m
 cross join lateral (select coalesce(max(cycle),0)+1 n from apxn_week.journal where telegram_id=m.telegram_id and origin=m.completed_at) j
 where m.completed_at+interval '168 hours'*j.n<=now()
 order by m.completed_at+interval '168 hours'*j.n,m.telegram_id limit 100 for update of m skip locked
 loop
  select balance into b from public.users where telegram_id=r.uid for update skip locked;
  if not found or b is null or b<0 or b>='Infinity'::numeric then continue; end if;
  if not pg_try_advisory_xact_lock(170127,hashtext(r.uid)) then continue; end if;
  select exists(select from public.user_badges where telegram_id=r.uid and badge_code='EARLY_MINER' for share) into held;
  t:=clock_timestamp();
  select count(*) into days from apxn_week.activity where telegram_id=r.uid and origin=r.base
    and day_no between (r.n-1)*7 and r.n*7-1;
  pct:=case when held then case when days=7 then 30 else 15 end else case when days=7 then 15 else 5 end end;
  credit:=b*pct*0.01;
  insert into apxn_week.journal values(r.uid,r.base,r.n,t,days,held,pct,b,credit) on conflict do nothing;
  if not found then continue; end if;
  if credit>0 then
   update public.users set balance=balance-credit where telegram_id=r.uid and balance=b;
   if not found then raise exception 'Weekly debit failed'; end if;
   update public.apxn_kyc_memberships set verified_points=verified_points+credit where telegram_id=r.uid and completed_at=r.base;
   if not found then raise exception 'Weekly credit failed'; end if;
  end if;
  total:=total+1;
 end loop;
 return total;
end $$;
revoke all on all functions in schema apxn_week from public,anon,authenticated,service_role;
select cron.schedule('apxn-weekly-verified','* * * * *','select apxn_week.run()');
grant usage on schema apxn_week to service_role;
grant execute on function apxn_week.progress(text,timestamptz) to service_role;
-- Only append the weekly view to authenticated real status. No extra polling.
do $$
declare ddl text; anchor constant text:='''quotes'',quotes);';
begin
 select pg_get_functiondef(oid) into strict ddl from pg_proc where proname='apxn_kyc_membership_action'
 and pronamespace='public'::regnamespace and md5(prosrc)='0a36d8d2e27b8d76371c8b7faa6d422c';
 if position(anchor in ddl)=0 then raise exception 'Unexpected response'; end if;
 execute replace(ddl,anchor,'''weekly'',case when m.completed_at is not null then apxn_week.progress(p_id,m.completed_at) end,'||anchor);
end $$;
