-- Legacy orders keep NULL. Only the new server invoice endpoint opts into this bundle.
set local lock_timeout='3s';
do $$begin
 if not exists(select from pg_proc where pronamespace='public'::regnamespace and proname='apxn_badge_order' and md5(prosrc)='96e1b484aac114c74edf7e68de4f0853') then raise exception 'Review apxn_badge_order'; end if;
 if not exists(select from pg_proc where pronamespace='public'::regnamespace and proname='apxn_badge_paid' and md5(prosrc)='5abbcaa6fd8770ffa136081fcdf7aa00') then raise exception 'Review apxn_badge_paid'; end if;
 if not exists(select from pg_proc where pronamespace='public'::regnamespace and proname='apxn_badge_reserve' and md5(prosrc)='06a4200311b8787e7f7dffda9b7bbe02') then raise exception 'Review apxn_badge_reserve'; end if;
 if not exists(select from pg_proc where pronamespace='public'::regnamespace and proname='apxn_kyc_finish' and md5(prosrc)='5e558f04fbdfb1447f97755adc68ca59') then raise exception 'Review apxn_kyc_finish'; end if;
 if not exists(select from pg_proc where pronamespace='public'::regnamespace and proname='apxn_kyc_invitation_tick' and md5(prosrc)='31377034c81a24cb10381ea15ecc5e54') then raise exception 'Review apxn_kyc_invitation_tick'; end if;
 if not exists(select from pg_proc where pronamespace='public'::regnamespace and proname='apxn_kyc_membership_action' and md5(prosrc)='e2a2eed8ab54231cc3c98a04772bbba9') then raise exception 'Review apxn_kyc_membership_action'; end if;
 if not exists(select from pg_proc where pronamespace='public'::regnamespace and proname='apxn_kyc_paid_badge_active' and md5(prosrc)='166721fa0398aeb5bf396caeec5b510e') then raise exception 'Review apxn_kyc_paid_badge_active'; end if;
 if not exists(select from pg_proc where pronamespace='public'::regnamespace and proname='apxn_kyc_star_quote' and md5(prosrc)='9d703439573e595c25cbd077c4cb1ac1') then raise exception 'Review apxn_kyc_star_quote'; end if;
 if not exists(select from pg_proc where pronamespace='public'::regnamespace and proname='apxn_kyc_stars' and md5(prosrc)='6d8da77b9ceae0af5e9a990a7d4d0eb7') then raise exception 'Review apxn_kyc_stars'; end if;
end $$;
alter table public.apxn_badge_orders add column bundle_plan jsonb,add column bundle_applied_at timestamptz;
create trigger bundle_activity after update of bundle_applied_at on public.apxn_badge_orders
for each row when (old.bundle_applied_at is null and new.bundle_applied_at is not null)
execute function apxn_week.observe('badge');

-- A quote is not an entitlement. Recompute under the KYC lock at issue, reservation and settlement.
create function public.apxn_bundle_plan(p_id text,p_lock boolean default false) returns jsonb
language plpgsql set search_path='' as $$
declare m public.apxn_kyc_memberships%rowtype; b numeric; chosen integer[]; extra integer[]:='{}';
 cost integer:=0; lvl integer; candidate integer; used integer; done boolean;
begin
 if p_lock then
   perform pg_advisory_xact_lock(728190348::bigint);
   if not exists(select from public.apxn_kyc_mining_control where singleton and enabled and payments_enabled and opens_at<=now())
   or exists(select from public.apxn_kyc_star_orders where telegram_id=p_id and fulfilled_at is null and reserved_at>now()-interval '15 minutes') then return null;end if;
   select * into m from public.apxn_kyc_memberships where telegram_id=p_id for update;
   select balance into b from public.users where telegram_id=p_id for update;
 else
   select * into m from public.apxn_kyc_memberships where telegram_id=p_id;
   select balance into b from public.users where telegram_id=p_id;
 end if;
 if not found or b is null or b<0 or b>='Infinity'::numeric then return null;end if;
 done:=m.completed_at is not null;
 chosen:=coalesce(m.stages,'{}');
 if not done then
   if cardinality(chosen)>5 or cardinality(chosen)<>(select count(distinct x) from unnest(chosen) x where x between 1 and 12)
      or coalesce(m.burned_points,0)<>coalesce((select sum(x*5000) from unnest(chosen) x where x<=4),0)
   then return null;end if;
   for lvl in 0..2 loop
     select count(*) into used from unnest(chosen) x where (x-1)/4=lvl;
     if used>2 then return null;end if;
     foreach candidate in array (case lvl when 0 then array[1,2] when 1 then array[5,6] else array[9,12] end) loop
       if used<2 and not candidate=any(chosen) then
         extra:=array_append(extra,candidate);
         used:=used+1;
         if lvl=0 then cost:=cost+candidate*5000;end if;
       end if;
     end loop;
   end loop;
 end if;
 return jsonb_build_object('completed',done,'cost',cost,'missing',extra,'enough',b>=cost);
end $$;
revoke all on function public.apxn_bundle_plan(text,boolean) from public,anon,authenticated;
grant execute on function public.apxn_bundle_plan(text,boolean) to service_role;
CREATE OR REPLACE FUNCTION public.apxn_badge_bundle_order(p_id text, p_payload text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE v_plan jsonb; v_available bigint; v_store_open boolean;
BEGIN
  IF p_id IS NULL OR p_id !~ '^[1-9][0-9]{0,15}$' OR NOT EXISTS(SELECT 1 FROM public.users WHERE telegram_id=p_id) THEN
    RETURN jsonb_build_object('ok',false,'code','USER_NOT_FOUND');
  END IF;
  v_store_open := (now()>='2026-12-15T00:00:00Z'::timestamptz AND EXISTS (
    SELECT 1 FROM public.apxn_kyc_mining_control AS c
    WHERE c.singleton IS TRUE AND c.enabled IS TRUE AND c.payments_enabled IS TRUE
      AND c.opens_at IS NOT NULL AND c.opens_at<=now()
  ));
  IF p_payload IS NULL THEN
    RETURN jsonb_build_object('ok',true,'available',public.apxn_badge_checkout_available(),
      'ready',v_store_open,
      'pending',EXISTS(SELECT 1 FROM public.apxn_badge_orders WHERE telegram_id=p_id AND fulfilled_at IS NULL AND reserved_at>now()-interval '15 minutes'));
  END IF;
  IF NOT v_store_open THEN RETURN jsonb_build_object('ok',false,'code','STORE_CLOSED'); END IF;
  IF p_payload !~ '^apxnbadge:[1-9][0-9]{0,15}:[0-9a-f]{32}$' OR split_part(p_payload,':',2)<>p_id THEN
    RETURN jsonb_build_object('ok',false,'code','INVALID_ORDER');
  END IF;
  PERFORM pg_advisory_xact_lock(41505878,2302);
  IF NOT EXISTS (SELECT 1 FROM public.apxn_kyc_mining_control
                 WHERE singleton AND enabled AND payments_enabled AND now() >= opens_at)
  THEN RETURN jsonb_build_object('ok',false,'code','STORE_CLOSED'); END IF;
  IF EXISTS(SELECT 1 FROM public.user_badges WHERE telegram_id=p_id AND badge_code='EARLY_MINER') THEN
    RETURN jsonb_build_object('ok',false,'code','ALREADY_OWNED');
  END IF;
  IF EXISTS(SELECT 1 FROM public.apxn_badge_orders WHERE telegram_id=p_id AND fulfilled_at IS NULL AND reserved_at>now()-interval '15 minutes') THEN
    RETURN jsonb_build_object('ok',false,'code','PENDING');
  END IF;
  v_available:=public.apxn_badge_checkout_available();
  IF v_available<=0 THEN RETURN jsonb_build_object('ok',false,'code','UNAVAILABLE'); END IF;
  IF (SELECT count(*) FROM public.apxn_badge_orders WHERE telegram_id=p_id AND issued_at>now()-interval '1 minute')>=4 THEN
    RETURN jsonb_build_object('ok',false,'code','TRY_LATER');
  END IF;
  v_plan:=public.apxn_bundle_plan(p_id,true);
  if v_plan is null or not (v_plan->>'enough')::boolean then return jsonb_build_object('ok',false,'code','BUNDLE_UNAVAILABLE');end if;
  INSERT INTO public.apxn_badge_orders(payload,telegram_id,bundle_plan) VALUES(p_payload,p_id,v_plan);
  RETURN jsonb_build_object('ok',true,'plan',v_plan);
END $function$
;
revoke all on function public.apxn_badge_bundle_order(text,text) from public,anon,authenticated;grant execute on function public.apxn_badge_bundle_order(text,text) to service_role;
CREATE OR REPLACE FUNCTION public.apxn_badge_reserve(p_id text, p_payload text, p_checkout text, p_price integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE o public.apxn_badge_orders%rowtype;
BEGIN
  IF p_price IS DISTINCT FROM 300 OR p_checkout IS NULL OR length(p_checkout) NOT BETWEEN 1 AND 128 THEN RETURN false; END IF;
  IF NOT (now()>='2026-12-15T00:00:00Z'::timestamptz AND EXISTS (
    SELECT 1 FROM public.apxn_kyc_mining_control AS c
    WHERE c.singleton IS TRUE AND c.enabled IS TRUE AND c.payments_enabled IS TRUE
      AND c.opens_at IS NOT NULL AND c.opens_at<=now()
  )) THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(41505878,2302);
  IF NOT EXISTS (SELECT 1 FROM public.apxn_kyc_mining_control
                 WHERE singleton AND enabled AND payments_enabled AND now() >= opens_at)
  THEN RETURN false; END IF;
  SELECT * INTO o FROM public.apxn_badge_orders WHERE payload=p_payload AND telegram_id=p_id FOR UPDATE;
  IF NOT FOUND OR o.fulfilled_at IS NOT NULL OR o.issued_at<=now()-interval '30 minutes' OR now()<'2026-12-15T00:00:00Z'::timestamptz THEN RETURN false; END IF;
  IF EXISTS(SELECT 1 FROM public.user_badges WHERE telegram_id=p_id AND badge_code='EARLY_MINER') THEN RETURN false; END IF;
  if o.bundle_plan is not null and public.apxn_bundle_plan(p_id,true) is distinct from o.bundle_plan then return false;end if;
  IF o.checkout_id=p_checkout AND o.reserved_at>now()-interval '15 minutes' THEN RETURN true; END IF;
  IF o.checkout_id IS NOT NULL OR public.apxn_badge_checkout_available()<=0 OR
    EXISTS(SELECT 1 FROM public.apxn_badge_orders WHERE telegram_id=p_id AND fulfilled_at IS NULL AND reserved_at>now()-interval '15 minutes') THEN RETURN false; END IF;
  UPDATE public.apxn_badge_orders SET reserved_at=now(),checkout_id=p_checkout WHERE payload=p_payload;
  RETURN true;
END $function$
;
CREATE OR REPLACE FUNCTION public.apxn_badge_paid(p_id text, p_payload text, p_charge text, p_price integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE o public.apxn_badge_orders%rowtype; p public.apxn_badge_payments%rowtype; v_stock uuid; v_inserted uuid;
BEGIN
  IF p_price IS DISTINCT FROM 300 OR p_id IS NULL OR p_id !~ '^[1-9][0-9]{0,15}$' OR p_charge IS NULL OR length(p_charge) NOT BETWEEN 1 AND 256 THEN
    RETURN jsonb_build_object('outcome','invalid');
  END IF;
  PERFORM pg_advisory_xact_lock(41505878,2302);
  SELECT * INTO p FROM public.apxn_badge_payments WHERE charge_id=p_charge;
  IF FOUND THEN
    IF p.telegram_id<>p_id OR p.payload<>p_payload THEN RETURN jsonb_build_object('outcome','invalid'); END IF;
    RETURN jsonb_build_object('outcome',p.outcome);
  END IF;
  SELECT * INTO o FROM public.apxn_badge_orders WHERE payload=p_payload AND telegram_id=p_id FOR UPDATE;
  IF FOUND AND o.reserved_at IS NOT NULL AND o.fulfilled_at IS NULL AND
     (o.bundle_plan is null or (public.apxn_bundle_plan(p_id,true)=o.bundle_plan and not exists(select from public.apxn_badge_orders newer where newer.telegram_id=p_id and newer.reserved_at>o.reserved_at))) AND
     now()>='2026-12-15T00:00:00Z'::timestamptz AND
     EXISTS(SELECT 1 FROM public.users WHERE telegram_id=p_id) AND
     NOT EXISTS(SELECT 1 FROM public.user_badges WHERE telegram_id=p_id AND badge_code='EARLY_MINER') AND
     public.apxn_badge_sale_available()>0 AND
     (o.reserved_at>now()-interval '15 minutes' OR public.apxn_badge_checkout_available()>0)
  THEN
    SELECT id INTO v_stock FROM public.apxn_badge_market_stock WHERE sold_at IS NULL AND price_stars=300 ORDER BY reclaimed_at,id LIMIT 1 FOR UPDATE;
    IF v_stock IS NOT NULL THEN
      INSERT INTO public.user_badges(telegram_id,badge_code,awarded_at,note)
      VALUES(p_id,'EARLY_MINER',now(),'Early Access — purchased with 300 Telegram Stars')
      ON CONFLICT (telegram_id,badge_code) DO NOTHING RETURNING id INTO v_inserted;
      IF v_inserted IS NOT NULL THEN
        UPDATE public.apxn_badge_market_stock SET sold_at=now(),buyer_telegram_id=p_id,telegram_payment_charge_id=p_charge WHERE id=v_stock;
        UPDATE public.apxn_badge_orders SET fulfilled_at=now() WHERE payload=p_payload;
        INSERT INTO public.apxn_badge_payments(charge_id,telegram_id,payload,outcome) VALUES(p_charge,p_id,p_payload,'delivered');
        if o.bundle_plan is not null then
          if not public.apxn_kyc_paid_badge_active(p_id) then raise exception 'Missing confirmed sale';end if;
          if not (o.bundle_plan->>'completed')::boolean then
            insert into public.apxn_kyc_memberships(telegram_id) values(p_id) on conflict(telegram_id) do nothing;
            update public.users set balance=balance-(o.bundle_plan->>'cost')::int where telegram_id=p_id and balance>=(o.bundle_plan->>'cost')::int;
            if not found then raise exception 'Balance changed';end if;
            update public.apxn_kyc_memberships set burned_points=burned_points+(o.bundle_plan->>'cost')::int,
              stages=stages||array(select value::int from jsonb_array_elements_text(o.bundle_plan->'missing')),speed_stage=12
              where telegram_id=p_id and completed_at is null and cardinality(stages)+jsonb_array_length(o.bundle_plan->'missing')=6;
            if not found then raise exception 'Membership changed';end if;
            perform public.apxn_kyc_finish(p_id);
          else
            -- Existing finish has an idempotent 40-to-50 branch, no first completion awards.
            perform public.apxn_kyc_finish(p_id);
            update public.apxn_kyc_mining_periods set ends_at=now()
              where telegram_id=p_id and started_at<now() and ends_at>now();
            if exists(select from public.apxn_kyc_mining_periods where telegram_id=p_id and ends_at>now())
              then raise exception 'Retry after concurrent period';end if;
            insert into public.apxn_kyc_mining_periods(telegram_id,started_at,ends_at,rate,payment_reference)
              values(p_id,now(),now()+interval '720 hours',0.060,'badge-upgrade:'||v_stock);
            update public.apxn_kyc_memberships set speed_stage=12,speed_until=now()+interval '720 hours' where telegram_id=p_id;
          end if;
          update public.apxn_badge_orders set bundle_applied_at=now() where payload=p_payload;
        end if;
        RETURN jsonb_build_object('outcome','delivered');
      END IF;
    END IF;
  END IF;
  INSERT INTO public.apxn_badge_payments(charge_id,telegram_id,payload,outcome) VALUES(p_charge,p_id,p_payload,'refund_required');
  RETURN jsonb_build_object('outcome','refund_required');
END $function$
;
CREATE OR REPLACE FUNCTION public.apxn_kyc_stars(p_action text, p_id text, p_payload text, p_stage integer DEFAULT NULL::integer, p_amount integer DEFAULT NULL::integer, p_checkout text DEFAULT NULL::text, p_charge text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
 if exists(select from public.apxn_badge_orders where telegram_id=p_id and bundle_plan is not null and fulfilled_at is null and reserved_at>v_now-interval '15 minutes') then
   if p_action='paid' then v_open:=false;else return jsonb_build_object('outcome','unavailable');end if;
 end if;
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
end $function$
;
CREATE OR REPLACE FUNCTION public.apxn_kyc_star_quote(p_id text, p_stage integer)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare m public.apxn_kyc_memberships%rowtype; price integer; prices integer[]:=array[0,0,0,0,10,20,30,40,50,60,70,80]; n integer;
begin
 if p_stage is null or p_stage not between 5 and 12 then return null;end if;
 select * into m from public.apxn_kyc_memberships where telegram_id=p_id;
 if not found then return null;end if;
 if m.completed_at is not null and exists(select from public.apxn_kyc_mining_periods where telegram_id=p_id and payment_reference like 'badge-upgrade:%' and ends_at>now()) then return null;end if;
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
end $function$
;

CREATE OR REPLACE FUNCTION public.apxn_kyc_membership_action(p_id text, p_action text DEFAULT 'status'::text, p_stage integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare m public.apxn_kyc_memberships%rowtype; cost integer; costs integer[]:=array[5000,10000,15000,20000]; bal numeric; badge boolean; v_now timestamptz:=now(); v_open boolean; quotes jsonb;
begin
 if p_id is null or p_id!~'^[1-9][0-9]{0,15}$' or p_action not in ('status','accept','stage') then return jsonb_build_object('outcome','invalid');end if;
 select enabled and payments_enabled and v_now>=opens_at into v_open from public.apxn_kyc_mining_control where singleton;
 if not coalesce(v_open,false) then return jsonb_build_object('eligible',false,'outcome','closed','test',false);end if;
 if p_action<>'status' or public.apxn_kyc_paid_badge_active(p_id) then perform pg_catalog.pg_advisory_xact_lock(728190348::bigint);end if;
  IF NOT EXISTS (SELECT 1 FROM public.apxn_kyc_mining_control
                 WHERE singleton AND enabled AND payments_enabled AND now() >= opens_at)
  THEN RETURN jsonb_build_object('eligible',false,'outcome','closed','test',false); END IF;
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
 return jsonb_build_object('eligible',true,'outcome','ok','test',false,'acceptedAt',m.accepted_at,'expiresAt',m.expires_at,'completedAt',m.completed_at,'stages',m.stages,'miningBalance',bal,'verifiedPoints',m.verified_points,'convertedPoints',m.converted_points,'conversionPercent',m.conversion_percent,'badgeActive',badge,'previewBadgeRate',case when badge then 0.005 else 0 end,'airdrop1Reserved',m.airdrop1_reserved,'badgeAirdropPotential',case when badge and m.completed_at is not null then 200 else 0 end,'badgeWithdrawalPrivilege',badge and m.completed_at is not null,'claimsOpen',false,'verifiedReferrals',(select count(*) from public.apxn_kyc_referral_rewards where referrer_id=p_id),'referralVerifiedRewards',(select coalesce(sum(points),0) from public.apxn_kyc_referral_rewards where referrer_id=p_id),'serverNow',v_now,'speedStage',m.speed_stage,'speedUntil',m.speed_until,'firstSpeedEndsAt',m.completed_at+interval '30 days','weekly',case when m.completed_at is not null then apxn_week.progress(p_id,m.completed_at) end,'badgeIncluded',coalesce((select bundle_plan->'missing' from public.apxn_badge_orders where telegram_id=p_id and bundle_applied_at is not null and bundle_plan->>'completed'='false' order by bundle_applied_at limit 1),'[]'::jsonb),'quotes',quotes);
end $function$
;
