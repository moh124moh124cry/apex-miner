-- Payment infrastructure remains disabled until full production membership is ready.
alter table public.apxn_kyc_mining_control add column if not exists payments_enabled boolean not null default false;
create table if not exists public.apxn_kyc_memberships (
 telegram_id text primary key references public.users(telegram_id),
 accepted_at timestamptz, expires_at timestamptz, completed_at timestamptz,
 stages integer[] not null default '{}',
 verified_points numeric not null default 0 check(verified_points>=0),
 speed_stage integer not null default 0 check(speed_stage=0 or speed_stage between 5 and 12),
 speed_until timestamptz,
 check(stages <@ array[1,2,3,4,5,6,7,8,9,10,11,12])
);
create table if not exists public.apxn_kyc_star_orders (
 payload text primary key, telegram_id text not null references public.apxn_kyc_memberships(telegram_id),
 stage integer not null check(stage between 5 and 12), amount integer not null check(amount between 10 and 80),
 created_at timestamptz not null default now(), reserved_at timestamptz, checkout_id text unique, fulfilled_at timestamptz
);
create table if not exists public.apxn_kyc_star_payments (
 charge_id text primary key, telegram_id text not null, payload text not null, amount integer not null,
 received_at timestamptz not null default now(), outcome text not null check(outcome in ('delivered','refund_required','refunded')), refunded_at timestamptz
);
alter table public.apxn_kyc_memberships enable row level security;
alter table public.apxn_kyc_star_orders enable row level security;
alter table public.apxn_kyc_star_payments enable row level security;
revoke all on public.apxn_kyc_memberships,public.apxn_kyc_star_orders,public.apxn_kyc_star_payments from public,anon,authenticated,service_role;
grant select,insert,update on public.apxn_kyc_memberships,public.apxn_kyc_star_orders,public.apxn_kyc_star_payments to service_role;
grant insert,update on public.apxn_kyc_mining_periods to service_role;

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
   -- Last paid stage is blocked until atomic production KYC completion is implemented.
   if n=5 then return null;end if;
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