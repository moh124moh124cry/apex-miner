alter table public.apxn_kyc_memberships add column if not exists invited_at timestamptz,
 add column if not exists converted_points numeric not null default 0,
 add column if not exists conversion_percent integer check(conversion_percent in (20,50)),
 add column if not exists burned_points numeric not null default 0,
 add column if not exists airdrop1_reserved boolean not null default false;
create table if not exists public.apxn_kyc_referral_rewards (
 referral_id text primary key references public.apxn_kyc_memberships(telegram_id),
 referrer_id text not null references public.apxn_kyc_memberships(telegram_id),
 points integer not null default 2000 check(points=2000),
 earned_at timestamptz not null default now(),
 check(referral_id<>referrer_id)
);
create index if not exists apxn_kyc_referral_rewards_referrer_idx on public.apxn_kyc_referral_rewards(referrer_id);
alter table public.apxn_kyc_referral_rewards enable row level security;
revoke all on public.apxn_kyc_referral_rewards from public,anon,authenticated,service_role;
grant select,insert on public.apxn_kyc_referral_rewards to service_role;
create or replace function public.apxn_kyc_finish(p_id text)
returns void language plpgsql security invoker set search_path='' as $$
declare m public.apxn_kyc_memberships%rowtype; bal numeric; amount numeric; pct integer; airdrop boolean; v_now timestamptz:=now(); rates numeric[]:=array[0,0,0,0,0.006,0.007,0.008,0.010,0.030,0.040,0.050,0.060];
begin
 perform pg_catalog.pg_advisory_xact_lock(728190348::bigint);
 if not exists(select 1 from public.apxn_kyc_mining_control where singleton and enabled and payments_enabled and now()>=opens_at) then raise exception 'KYC closed';end if;
 select * into m from public.apxn_kyc_memberships where telegram_id=p_id for update;
 if not found then raise exception 'Membership missing';end if;
 if m.completed_at is not null then return;end if;
 if m.accepted_at is null or m.expires_at is null or m.expires_at<=v_now
 or cardinality(m.stages)<>6
 or (select count(distinct x) from unnest(m.stages) x)<>6
 or (select count(*) from unnest(m.stages) x where x between 1 and 4)<>2
 or (select count(*) from unnest(m.stages) x where x between 5 and 8)<>2
 or (select count(*) from unnest(m.stages) x where x between 9 and 12)<>2 then raise exception 'Stages incomplete';end if;
 select greatest(coalesce(balance,0),0) into bal from public.users where telegram_id=p_id for update;
 if not found then raise exception 'User missing';end if;
 pct:=case when exists(select 1 from public.user_badges where telegram_id=p_id and badge_code='EARLY_MINER') then 50 else 20 end;
 amount:=bal*pct/100;
 airdrop:=(select count(*) from public.apxn_kyc_memberships where airdrop1_reserved)<10000;
 update public.users set balance=balance-amount where telegram_id=p_id;
 update public.apxn_kyc_memberships set completed_at=v_now,converted_points=amount,conversion_percent=pct,verified_points=verified_points+20000+amount,airdrop1_reserved=airdrop,speed_until=case when speed_stage>=5 then v_now+interval '30 days' else null end where telegram_id=p_id;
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
 if p_action<>'status' then perform pg_catalog.pg_advisory_xact_lock(728190348::bigint);end if;
 select * into m from public.apxn_kyc_memberships where telegram_id=p_id for update;
 if not found then return jsonb_build_object('eligible',false,'outcome','not_invited','test',false);end if;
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
create or replace function public.apxn_kyc_star_quote(p_id text,p_stage integer)
returns integer language plpgsql stable security invoker set search_path='' as $$
declare m public.apxn_kyc_memberships%rowtype; price integer; prices integer[]:=array[0,0,0,0,10,20,30,40,50,60,70,80]; n integer;
begin
 if p_stage is null or p_stage not between 5 and 12 then return null;end if;
 select * into m from public.apxn_kyc_memberships where telegram_id=p_id;
 if not found then return null;end if;
 price:=prices[p_stage];
 if m.completed_at is null then
   if m.accepted_at is null or coalesce(m.expires_at<=now(),true) then return null;end if;
   n:=cardinality(m.stages);
   if p_stage=any(m.stages) or n<2 or n>=6 or 1+(p_stage-1)/4<>1+n/2 then return null;end if;

   return price;
 end if;
 if now()<m.completed_at+interval '30 days' then
   if m.speed_stage>=p_stage and coalesce(m.speed_until>now(),false) then return null;end if;
   return price;
 end if;
 if coalesce(m.speed_until>now(),false) and m.speed_stage>=5 then
   if p_stage<m.speed_stage then return null;end if;
   if p_stage>m.speed_stage then return price-prices[m.speed_stage];end if;
 end if;
 return price;
end $$;
revoke all on function public.apxn_kyc_star_quote(text,integer) from public,anon,authenticated;
grant execute on function public.apxn_kyc_star_quote(text,integer) to service_role;

create or replace function public.apxn_kyc_stars(p_action text,p_id text,p_payload text,p_stage integer default null,p_amount integer default null,p_checkout text default null,p_charge text default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare m public.apxn_kyc_memberships%rowtype; o public.apxn_kyc_star_orders%rowtype; p public.apxn_kyc_star_payments%rowtype; v_open boolean; price integer; v_end timestamptz; v_rate numeric; rates numeric[]:=array[0,0,0,0,0.006,0.007,0.008,0.010,0.030,0.040,0.050,0.060]; v_now timestamptz:=now();
begin
 if p_id is null or p_id!~'^[1-9][0-9]{0,15}$' or p_payload is null or p_payload!~('^apxnkyc:'||p_id||':[0-9a-f]{32}$') then return jsonb_build_object('outcome','invalid');end if;
 perform pg_catalog.pg_advisory_xact_lock(728190348::bigint);
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('apxnkyc:'||p_id,0));
 if p_action in ('paid','refunded') then
   if p_charge is null or length(p_charge) not between 1 and 256 then return jsonb_build_object('outcome','invalid');end if;
   select * into p from public.apxn_kyc_star_payments where charge_id=p_charge;
   if found then
     if p.telegram_id<>p_id or p.payload<>p_payload or p.amount is distinct from p_amount then return jsonb_build_object('outcome','invalid');end if;
     if p_action='refunded' and p.outcome='refund_required' then
       update public.apxn_kyc_star_payments set outcome='refunded',refunded_at=v_now where charge_id=p_charge;
       return jsonb_build_object('outcome','refunded');
     end if;
     return jsonb_build_object('outcome',p.outcome);
   elsif p_action='refunded' then return jsonb_build_object('outcome','invalid');end if;
 end if;
 select enabled and payments_enabled and v_now>=opens_at into v_open from public.apxn_kyc_mining_control where singleton;
 select * into m from public.apxn_kyc_memberships where telegram_id=p_id for update;
 select * into o from public.apxn_kyc_star_orders where payload=p_payload and telegram_id=p_id for update;
 if p_action='issue' then
   if not coalesce(v_open,false) then return jsonb_build_object('outcome','closed');end if;
   price:=public.apxn_kyc_star_quote(p_id,p_stage);
   if price is null or o.payload is not null or exists(select 1 from public.apxn_kyc_star_orders where telegram_id=p_id and fulfilled_at is null and reserved_at>v_now-interval '15 minutes') then return jsonb_build_object('outcome','unavailable');end if;
   insert into public.apxn_kyc_star_orders(payload,telegram_id,stage,amount) values(p_payload,p_id,p_stage,price);
   return jsonb_build_object('outcome','issued','amount',price);
 elsif p_action='reserve' then
   if not coalesce(v_open,false) or o.payload is null or o.fulfilled_at is not null or o.created_at<v_now-interval '15 minutes' or p_checkout is null or p_amount is distinct from o.amount or public.apxn_kyc_star_quote(p_id,o.stage) is distinct from o.amount or exists(select 1 from public.apxn_kyc_star_orders where telegram_id=p_id and payload<>p_payload and fulfilled_at is null and reserved_at>v_now-interval '15 minutes') then return jsonb_build_object('outcome','unavailable');end if;
   if o.checkout_id is not null and o.checkout_id<>p_checkout then return jsonb_build_object('outcome','unavailable');end if;
   update public.apxn_kyc_star_orders set reserved_at=coalesce(reserved_at,v_now),checkout_id=p_checkout where payload=p_payload;
   return jsonb_build_object('outcome','reserved');
 elsif p_action='paid' then
   if p_amount is null or p_amount<=0 then return jsonb_build_object('outcome','invalid');end if;
   if coalesce(v_open,false) and o.payload is not null and o.fulfilled_at is null and o.reserved_at is not null and p_amount=o.amount and public.apxn_kyc_star_quote(p_id,o.stage)=o.amount then
     -- Lock user against simultaneous mining settlement and preserve all previous accrual intervals.
     perform 1 from public.users where telegram_id=p_id for update;
     if m.completed_at is null then
       update public.apxn_kyc_memberships set stages=array_append(stages,o.stage),speed_stage=greatest(speed_stage,o.stage) where telegram_id=p_id;
       if cardinality(m.stages)=5 then perform public.apxn_kyc_finish(p_id);end if;
     else
       v_end:=case when v_now<m.completed_at+interval '30 days' then m.completed_at+interval '30 days' else v_now+interval '7 days' end;
       v_rate:=rates[o.stage];
       insert into public.apxn_kyc_mining_periods(telegram_id,started_at,ends_at,rate,payment_reference) values(p_id,v_now,v_end,v_rate,'kyc:'||p_charge);
       update public.apxn_kyc_memberships set speed_stage=o.stage,speed_until=v_end where telegram_id=p_id;
     end if;
     update public.apxn_kyc_star_orders set fulfilled_at=v_now where payload=p_payload;
     insert into public.apxn_kyc_star_payments(charge_id,telegram_id,payload,amount,outcome) values(p_charge,p_id,p_payload,p_amount,'delivered');
     return jsonb_build_object('outcome','delivered');
   end if;
   insert into public.apxn_kyc_star_payments(charge_id,telegram_id,payload,amount,outcome) values(p_charge,p_id,p_payload,p_amount,'refund_required');
   return jsonb_build_object('outcome','refund_required');
 end if;
 return jsonb_build_object('outcome','invalid');
end $$;
revoke all on function public.apxn_kyc_stars(text,text,text,integer,integer,text,text) from public,anon,authenticated;
grant execute on function public.apxn_kyc_stars(text,text,text,integer,integer,text,text) to service_role;