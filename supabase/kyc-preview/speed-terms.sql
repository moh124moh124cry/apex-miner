alter table public.apxn_kyc_preview add column if not exists speed_stage integer not null default 0 check(speed_stage=0 or speed_stage between 5 and 12), add column if not exists speed_until timestamptz, add column if not exists last_speed_charge integer not null default 0;
update public.apxn_kyc_preview p set speed_stage=coalesce((select max(s) from unnest(p.stages) s where s>=5),0), speed_until=case when completed_at is not null then completed_at+interval '30 days' end where speed_stage=0;
create or replace function public.apxn_kyc_preview_action(p_id text,p_action text,p_stage integer default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare r public.apxn_kyc_preview%rowtype; v_level integer; v_stage_level integer; v_cost integer; v_rate numeric; v_balance numeric; v_premium boolean; v_first_end timestamptz; v_active boolean; v_now timestamptz:=now(); v_rates numeric[]:=array[0,0,0,0,0.006,0.007,0.008,0.010,0.030,0.040,0.050,0.060]; v_prices integer[]:=array[5000,10000,15000,20000,10,20,30,40,50,60,70,80];
begin
 select * into r from public.apxn_kyc_preview where telegram_id=p_id for update;
 if not found then return jsonb_build_object('eligible',false); end if;
 if p_action='accept' and r.accepted_at is null then
   select greatest(coalesce(balance,0),0) into v_balance from public.users where telegram_id=p_id;
   select exists(select 1 from public.user_badges where telegram_id=p_id) into v_premium;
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
         v_rate=case when r.premium then 0.5 else 0.2 end;
         update public.apxn_kyc_preview set converted_points=test_balance*v_rate,verified_points=20000+test_balance*v_rate,test_balance=test_balance*(1-v_rate),completed_at=v_now,speed_until=v_now+interval '30 days' where telegram_id=p_id returning * into r;
       end if;
     end if;
   end if;
 elsif p_action not in ('status','accept') then raise exception 'Unknown action';
 end if;
 return jsonb_build_object('eligible',true,'test',true,'acceptedAt',r.accepted_at,'expiresAt',r.expires_at,'completedAt',r.completed_at,'stages',r.stages,'testBalance',r.test_balance,'simulatedStars',r.simulated_stars,'verifiedPoints',r.verified_points,'convertedPoints',r.converted_points,'premium',r.premium,'serverNow',v_now,'speedStage',r.speed_stage,'speedUntil',r.speed_until,'firstSpeedEndsAt',r.completed_at+interval '30 days','speedRate',case when r.completed_at is not null and r.speed_until>v_now then coalesce(v_rates[r.speed_stage],0) else 0 end,'lastSpeedCharge',r.last_speed_charge);
end $$;
revoke all on function public.apxn_kyc_preview_action(text,text,integer) from public,anon,authenticated;
grant execute on function public.apxn_kyc_preview_action(text,text,integer) to service_role;