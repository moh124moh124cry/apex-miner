create or replace function public.apxn_kyc_paid_badge_active(p_id text)
returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select 1 from public.user_badges b join public.apxn_badge_market_stock s on s.buyer_telegram_id=b.telegram_id and s.sold_at=b.awarded_at and s.price_stars=300 join public.apxn_badge_payments p on p.charge_id=s.telegram_payment_charge_id and p.telegram_id=b.telegram_id and p.outcome='delivered' and p.refunded_at is null where b.telegram_id=p_id and b.badge_code='EARLY_MINER');
$$;
revoke all on function public.apxn_kyc_paid_badge_active(text) from public,anon,authenticated;
grant execute on function public.apxn_kyc_paid_badge_active(text) to service_role;
create or replace function public.apxn_kyc_finish(p_id text)
returns void language plpgsql security invoker set search_path='' as $$
declare m public.apxn_kyc_memberships%rowtype; bal numeric; amount numeric; pct integer; airdrop boolean; paid_badge boolean; extra numeric; v_now timestamptz:=now(); rates numeric[]:=array[0,0,0,0,0.006,0.007,0.008,0.010,0.030,0.040,0.050,0.060];
begin
 perform pg_catalog.pg_advisory_xact_lock(728190348::bigint);
 if not exists(select 1 from public.apxn_kyc_mining_control where singleton and enabled and payments_enabled and now()>=opens_at) then raise exception 'KYC closed';end if;
 select * into m from public.apxn_kyc_memberships where telegram_id=p_id for update;
 if not found then raise exception 'Membership missing';end if;
 paid_badge:=public.apxn_kyc_paid_badge_active(p_id);
 if m.completed_at is not null then
   if paid_badge and m.conversion_percent=20 then
     select greatest(coalesce(balance,0),0) into bal from public.users where telegram_id=p_id for update;
     extra:=least(bal,m.converted_points*1.5);
     update public.users set balance=coalesce(balance,0)-extra where telegram_id=p_id;
     update public.apxn_kyc_memberships set conversion_percent=50,converted_points=converted_points+extra,verified_points=verified_points+extra where telegram_id=p_id;
   end if;
   return;
 end if;
 if not paid_badge and (m.accepted_at is null or m.expires_at is null or m.expires_at<=v_now
 or cardinality(m.stages)<>6
 or (select count(distinct x) from unnest(m.stages) x)<>6
 or (select count(*) from unnest(m.stages) x where x between 1 and 4)<>2
 or (select count(*) from unnest(m.stages) x where x between 5 and 8)<>2
 or (select count(*) from unnest(m.stages) x where x between 9 and 12)<>2) then raise exception 'Stages incomplete';end if;
 select greatest(coalesce(balance,0),0) into bal from public.users where telegram_id=p_id for update;
 if not found then raise exception 'User missing';end if;
 pct:=case when exists(select 1 from public.user_badges where telegram_id=p_id and badge_code='EARLY_MINER') then 50 else 20 end;
 amount:=bal*pct/100;
 airdrop:=(select count(*) from public.apxn_kyc_memberships where airdrop1_reserved)<10000;
 update public.users set balance=coalesce(balance,0)-amount where telegram_id=p_id;
 update public.apxn_kyc_memberships set completed_at=v_now,accepted_at=coalesce(accepted_at,v_now),converted_points=amount,conversion_percent=pct,verified_points=verified_points+20000+amount,airdrop1_reserved=airdrop,speed_until=case when speed_stage>=5 then v_now+interval '30 days' else null end where telegram_id=p_id;
 if m.speed_stage>=5 then
 insert into public.apxn_kyc_mining_periods(telegram_id,started_at,ends_at,rate,payment_reference) values(p_id,v_now,v_now+interval '30 days',rates[m.speed_stage],'kyc-initial:'||p_id);
 end if;
 with earned as (
 insert into public.apxn_kyc_referral_rewards(referrer_id,referral_id)
 select p.telegram_id,c.telegram_id from public.users u
 join public.apxn_kyc_memberships c on c.telegram_id=u.telegram_id and c.completed_at is not null
 join public.apxn_kyc_memberships p on p.telegram_id=u.referred_by and p.completed_at is not null
 where (c.telegram_id=p_id or p.telegram_id=p_id) and p.telegram_id<>c.telegram_id
 on conflict(referral_id) do nothing returning referrer_id,points
 ), totals as (select referrer_id,sum(points) reward from earned group by referrer_id)
 update public.apxn_kyc_memberships p set verified_points=p.verified_points+t.reward from totals t where p.telegram_id=t.referrer_id;
end $$;
revoke all on function public.apxn_kyc_finish(text) from public,anon,authenticated;
grant execute on function public.apxn_kyc_finish(text) to service_role;
create or replace function public.apxn_kyc_membership_action(p_id text,p_action text default 'status',p_stage integer default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare m public.apxn_kyc_memberships%rowtype; cost integer; costs integer[]:=array[5000,10000,15000,20000]; bal numeric; badge boolean; v_now timestamptz:=now(); v_open boolean; quotes jsonb;
begin
 if p_id is null or p_id!~'^[1-9][0-9]{0,15}$' or p_action not in ('status','accept','stage') then return jsonb_build_object('outcome','invalid');end if;
 select enabled and payments_enabled and v_now>=opens_at into v_open from public.apxn_kyc_mining_control where singleton;
 if not coalesce(v_open,false) then return jsonb_build_object('eligible',false,'outcome','closed','test',false);end if;
 if p_action<>'status' or public.apxn_kyc_paid_badge_active(p_id) then perform pg_catalog.pg_advisory_xact_lock(728190348::bigint);end if;
 if public.apxn_kyc_paid_badge_active(p_id) then
   insert into public.apxn_kyc_memberships(telegram_id) values(p_id) on conflict(telegram_id) do nothing;
   perform public.apxn_kyc_finish(p_id);
 end if;
 select * into m from public.apxn_kyc_memberships where telegram_id=p_id for update;
 if not found or (m.completed_at is null and (m.invited_at is null or (m.accepted_at is not null and m.expires_at<=v_now))) then return jsonb_build_object('eligible',false,'outcome','not_invited','test',false);end if;
 if p_action='accept' then
 if m.completed_at is null and m.accepted_at is null and m.invited_at is not null then
 update public.apxn_kyc_memberships set accepted_at=v_now,expires_at=v_now+interval '7 days' where telegram_id=p_id returning * into m;
 end if;
 elsif p_action='stage' then
 if p_stage is null or p_stage not between 1 and 4 then return jsonb_build_object('outcome','invalid');end if;
 if p_stage=any(m.stages) then null;
 elsif m.completed_at is not null or m.accepted_at is null or m.expires_at is null or m.expires_at<=v_now or cardinality(m.stages)>=2 then return jsonb_build_object('outcome','locked');
 else
 cost:=costs[p_stage];
 select balance into bal from public.users where telegram_id=p_id for update;
 if not found or coalesce(bal,0)<cost then return jsonb_build_object('outcome','insufficient_balance');end if;
 update public.users set balance=balance-cost where telegram_id=p_id;
 update public.apxn_kyc_memberships set stages=array_append(stages,p_stage),burned_points=burned_points+cost where telegram_id=p_id returning * into m;
 end if;
 end if;
 select balance into bal from public.users where telegram_id=p_id;
 badge:=exists(select 1 from public.user_badges where telegram_id=p_id and badge_code='EARLY_MINER');
 select jsonb_object_agg(s,public.apxn_kyc_star_quote(p_id,s)) into quotes from generate_series(5,12) s;
 return jsonb_build_object('eligible',true,'outcome','ok','test',false,'acceptedAt',m.accepted_at,'expiresAt',m.expires_at,'completedAt',m.completed_at,'stages',m.stages,'miningBalance',bal,'verifiedPoints',m.verified_points,'convertedPoints',m.converted_points,'conversionPercent',m.conversion_percent,'badgeActive',badge,'previewBadgeRate',case when badge then 0.005 else 0 end,'airdrop1Reserved',m.airdrop1_reserved,'badgeAirdropPotential',case when badge and m.completed_at is not null then 200 else 0 end,'badgeWithdrawalPrivilege',badge and m.completed_at is not null,'claimsOpen',false,'verifiedReferrals',(select count(*) from public.apxn_kyc_referral_rewards where referrer_id=p_id),'referralVerifiedRewards',(select coalesce(sum(points),0) from public.apxn_kyc_referral_rewards where referrer_id=p_id),'serverNow',v_now,'speedStage',m.speed_stage,'speedUntil',m.speed_until,'firstSpeedEndsAt',m.completed_at+interval '30 days','quotes',quotes);
end $$;
revoke all on function public.apxn_kyc_membership_action(text,text,integer) from public,anon,authenticated;
grant execute on function public.apxn_kyc_membership_action(text,text,integer) to service_role;

create table if not exists public.apxn_kyc_invitation_batches(
 batch_no bigint primary key, issued_at timestamptz not null default now(), invitations integer not null check(invitations between 0 and 1000)
);
alter table public.apxn_kyc_invitation_batches enable row level security;
revoke all on public.apxn_kyc_invitation_batches from public,anon,authenticated,service_role;
grant select,insert on public.apxn_kyc_invitation_batches to service_role;
create or replace function public.apxn_kyc_invitation_tick()
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_open timestamptz; v_batch bigint; n integer:=0; rec record; activated integer:=0;
begin
 select opens_at into v_open from public.apxn_kyc_mining_control where singleton and enabled and payments_enabled and now()>=opens_at;
 if not found then return jsonb_build_object('outcome','closed');end if;
 perform pg_catalog.pg_advisory_xact_lock(728190348::bigint);
 -- Complete confirmed buyers independently of the invitation quota.
 for rec in select distinct b.telegram_id from public.user_badges b join public.apxn_badge_market_stock s on s.buyer_telegram_id=b.telegram_id and s.sold_at=b.awarded_at and s.price_stars=300 join public.apxn_badge_payments p on p.charge_id=s.telegram_payment_charge_id and p.telegram_id=b.telegram_id and p.outcome='delivered' and p.refunded_at is null left join public.apxn_kyc_memberships m on m.telegram_id=b.telegram_id where b.badge_code='EARLY_MINER' and (m.completed_at is null or m.conversion_percent=20) limit 100
 loop
 insert into public.apxn_kyc_memberships(telegram_id) values(rec.telegram_id) on conflict(telegram_id) do nothing;
 perform public.apxn_kyc_finish(rec.telegram_id);
 activated:=activated+1;
 end loop;
 v_batch:=floor(extract(epoch from(now()-v_open))/259200)::bigint;
 if not exists(select 1 from public.apxn_kyc_invitation_batches where batch_no=v_batch) then
 with candidates as (
 select u.telegram_id from public.users u left join public.apxn_kyc_memberships m on m.telegram_id=u.telegram_id
 where (m.telegram_id is null or (m.completed_at is null and m.accepted_at is not null and m.expires_at<=now()))
 and not public.apxn_kyc_paid_badge_active(u.telegram_id)
 order by md5(u.telegram_id||':'||v_batch::text) limit 1000
 ), sent as (
 insert into public.apxn_kyc_memberships(telegram_id,invited_at) select telegram_id,now() from candidates
 on conflict(telegram_id) do update set invited_at=excluded.invited_at,accepted_at=null,expires_at=null
 returning telegram_id)
 select count(*) into n from sent;
 insert into public.apxn_kyc_invitation_batches(batch_no,invitations) values(v_batch,n);
 end if;
 return jsonb_build_object('outcome','ok','invited',n,'purchasedActivated',activated,'batch',v_batch);
end $$;
revoke all on function public.apxn_kyc_invitation_tick() from public,anon,authenticated;
grant execute on function public.apxn_kyc_invitation_tick() to service_role;
select cron.schedule('apxn-kyc-invitations-gated','*/5 * * * *','select public.apxn_kyc_invitation_tick();');
