create or replace function public.apxn_kyc_preview_action(p_id text,p_action text,p_stage integer default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare r public.apxn_kyc_preview%rowtype; v_level integer; v_stage_level integer; v_cost integer; v_rate numeric; v_balance numeric; v_premium boolean; v_badge_now boolean; v_paid_badge boolean; v_was_completed boolean; v_extra numeric; v_first_end timestamptz; v_active boolean; v_now timestamptz:=now(); v_rates numeric[]:=array[0,0,0,0,0.006,0.007,0.008,0.010,0.030,0.040,0.050,0.060]; v_prices integer[]:=array[5000,10000,15000,20000,10,20,30,40,50,60,70,80];
begin
 -- Serialize preview stage completions so two linked members completing together cannot miss a reward.
 if not exists(select 1 from public.apxn_kyc_preview where telegram_id=p_id) then return jsonb_build_object('eligible',false); end if;
 perform pg_catalog.pg_advisory_xact_lock(728190347::bigint);
 select * into r from public.apxn_kyc_preview where telegram_id=p_id for update;
 if not found then return jsonb_build_object('eligible',false); end if;
 v_badge_now:=exists(select 1 from public.user_badges where telegram_id=p_id and badge_code='EARLY_MINER');
 v_was_completed:=r.completed_at is not null;
 -- Only the server-side delivered payment for the currently active badge qualifies.
 v_paid_badge:=v_badge_now and exists(
   select 1 from public.user_badges b
   join public.apxn_badge_market_stock s on s.buyer_telegram_id=b.telegram_id and s.sold_at=b.awarded_at and s.price_stars=300
   join public.apxn_badge_payments p on p.charge_id=s.telegram_payment_charge_id and p.telegram_id=b.telegram_id and p.outcome='delivered' and p.refunded_at is null
   where b.telegram_id=p_id and b.badge_code='EARLY_MINER'
 );
 -- This simulation action is service-only; the public preview API does not allow it.
 if p_action='test_badge_purchase' and not v_badge_now then raise exception 'Active badge required for simulation'; end if;
 if (p_action='test_badge_purchase' or (v_paid_badge and v_now>='2027-01-01T00:00:00+01:00'::timestamptz))
     and (not v_was_completed or not r.premium) then
   if not v_was_completed then
     select greatest(coalesce(balance,0),0) into v_balance from public.users where telegram_id=p_id;
     v_balance:=coalesce(r.test_balance,v_balance);
     if v_balance is null then raise exception 'Preview user missing';end if;
     update public.apxn_kyc_preview set accepted_at=coalesce(accepted_at,v_now),initial_balance=coalesce(initial_balance,v_balance),completed_at=v_now,
       premium=true,converted_points=v_balance*0.5,verified_points=20000+v_balance*0.5,test_balance=v_balance*0.5,
       speed_until=case when speed_stage>=5 then v_now+interval '30 days' else null end
       where telegram_id=p_id returning * into r;
   else
     -- Top up the original 20% conversion to 50%, not a second initial reward.
     v_extra:=least(greatest(coalesce(r.test_balance,0),0),r.converted_points*1.5);
     update public.apxn_kyc_preview set premium=true,converted_points=converted_points+v_extra,
       verified_points=verified_points+v_extra,test_balance=test_balance-v_extra where telegram_id=p_id returning * into r;
   end if;
 elsif p_action='accept' and r.accepted_at is null then
   select greatest(coalesce(balance,0),0) into v_balance from public.users where telegram_id=p_id;
   v_premium:=v_badge_now;
   update public.apxn_kyc_preview set accepted_at=v_now,expires_at=v_now+interval '7 days',initial_balance=v_balance,test_balance=v_balance,premium=v_premium where telegram_id=p_id returning * into r;
 elsif p_action='stage' then
   if p_stage is null or p_stage<1 or p_stage>12 then raise exception 'Invalid stage'; end if;
   v_cost=v_prices[p_stage];
   if r.completed_at is not null then
     if p_stage<5 then raise exception 'Mining stages are closed'; end if;
     v_first_end=r.completed_at+interval '30 days';
     v_active=coalesce(r.speed_until>v_now,false) and r.speed_stage>=5;
     if v_now<v_first_end then
       update public.apxn_kyc_preview set speed_stage=greatest(speed_stage,p_stage),speed_until=v_first_end,simulated_stars=simulated_stars+v_cost,last_speed_charge=v_cost where telegram_id=p_id returning * into r;
     else
       if v_active and p_stage<r.speed_stage then raise exception 'A higher weekly speed is already active'; end if;
       if v_active and p_stage>r.speed_stage then v_cost=v_cost-v_prices[r.speed_stage]; end if;
       update public.apxn_kyc_preview set speed_stage=p_stage,speed_until=v_now+interval '7 days',simulated_stars=simulated_stars+v_cost,last_speed_charge=v_cost where telegram_id=p_id returning * into r;
     end if;
   elsif r.accepted_at is null or r.expires_at<=v_now then raise exception 'Invitation is not active';
   else
     v_level=1+cardinality(r.stages)/2;
     v_stage_level=1+(p_stage-1)/4;
     if v_stage_level>v_level then raise exception 'Level is locked'; end if;
     if p_stage>=5 and (p_stage=any(r.stages) or v_stage_level<v_level) then
       update public.apxn_kyc_preview set simulated_stars=simulated_stars+v_cost,speed_stage=greatest(speed_stage,p_stage),last_speed_charge=v_cost where telegram_id=p_id returning * into r;
     elsif p_stage=any(r.stages) then null;
     elsif v_stage_level<>v_level then raise exception 'Level is locked';
     else
       if v_level=1 and r.test_balance<v_cost then raise exception 'Insufficient test balance'; end if;
       update public.apxn_kyc_preview set stages=array_append(stages,p_stage),test_balance=test_balance-case when v_level=1 then v_cost else 0 end,simulated_stars=simulated_stars+case when v_level>1 then v_cost else 0 end,speed_stage=case when p_stage>=5 then greatest(speed_stage,p_stage) else speed_stage end,last_speed_charge=case when p_stage>=5 then v_cost else last_speed_charge end where telegram_id=p_id returning * into r;
       if cardinality(r.stages)=6 then
         v_rate=case when v_badge_now then 0.5 else 0.2 end;
         update public.apxn_kyc_preview set premium=v_badge_now,converted_points=test_balance*v_rate,verified_points=20000+test_balance*v_rate,test_balance=test_balance*(1-v_rate),completed_at=v_now,speed_until=v_now+interval '30 days' where telegram_id=p_id returning * into r;
       end if;
     end if;
   end if;
 elsif p_action not in ('status','accept','test_badge_purchase') then raise exception 'Unknown action';
 end if;
 if not v_was_completed and r.completed_at is not null then
         -- Reward direct referrals only once, when both members have completed.
         with earned as (
           insert into public.apxn_kyc_preview_referral_rewards(referrer_id,referral_id)
           select referrer.telegram_id, child.telegram_id
           from public.users u
           join public.apxn_kyc_preview child on child.telegram_id=u.telegram_id and child.completed_at is not null
           join public.apxn_kyc_preview referrer on referrer.telegram_id=u.referred_by::text and referrer.completed_at is not null
           where (child.telegram_id=p_id or referrer.telegram_id=p_id) and child.telegram_id<>referrer.telegram_id
           on conflict (referral_id) do nothing
           returning referrer_id,points
         ), totals as (select referrer_id,sum(points) as reward from earned group by referrer_id)
         update public.apxn_kyc_preview p set verified_points=p.verified_points+t.reward from totals t where p.telegram_id=t.referrer_id;
         select * into r from public.apxn_kyc_preview where telegram_id=p_id;
 end if;
 return jsonb_build_object('eligible',true,'test',true,'acceptedAt',r.accepted_at,'expiresAt',r.expires_at,'completedAt',r.completed_at,'stages',r.stages,'testBalance',r.test_balance,'simulatedStars',r.simulated_stars,'verifiedPoints',r.verified_points,'convertedPoints',r.converted_points,'premium',v_badge_now,'conversionPercent',case when r.completed_at is not null then case when r.premium then 50 else 20 end else null end,'badgeActive',v_badge_now,'paidBadgeActive',v_paid_badge,'badgeAutoActivationPending',v_paid_badge and r.completed_at is null,'previewBadgeRate',case when v_badge_now then 0.005 else 0 end,'badgeAirdropPotential',case when v_badge_now and r.completed_at is not null then 200 else 0 end,'badgeWithdrawalPrivilege',v_badge_now and r.completed_at is not null,'claimsOpen',false,'verifiedReferrals',(select count(*) from public.apxn_kyc_preview_referral_rewards where referrer_id=p_id),'referralVerifiedRewards',(select coalesce(sum(points),0) from public.apxn_kyc_preview_referral_rewards where referrer_id=p_id),'serverNow',v_now,'speedStage',r.speed_stage,'speedUntil',r.speed_until,'firstSpeedEndsAt',r.completed_at+interval '30 days','speedRate',case when r.completed_at is not null and r.speed_until>v_now then coalesce(v_rates[r.speed_stage],0) else 0 end,'lastSpeedCharge',r.last_speed_charge);
end $$;
revoke all on function public.apxn_kyc_preview_action(text,text,integer) from public,anon,authenticated;
grant execute on function public.apxn_kyc_preview_action(text,text,integer) to service_role;