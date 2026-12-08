create table if not exists public.apxn_kyc_preview (
 telegram_id text primary key references public.users(telegram_id) on delete cascade,
 accepted_at timestamptz,
 expires_at timestamptz,
 completed_at timestamptz,
 stages integer[] not null default '{}',
 test_balance numeric,
 initial_balance numeric,
 simulated_stars integer not null default 0,
 verified_points numeric not null default 0,
 converted_points numeric not null default 0,
 premium boolean not null default false,
 check (cardinality(stages)<=6)
);
alter table public.apxn_kyc_preview enable row level security;
revoke all on public.apxn_kyc_preview from public, anon, authenticated;
grant select,insert,update,delete on public.apxn_kyc_preview to service_role;
create or replace function public.apxn_kyc_preview_action(p_id text,p_action text,p_stage integer default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare r public.apxn_kyc_preview%rowtype; v_level integer; v_stage_level integer; v_cost integer; v_count integer; v_rate numeric; v_balance numeric; v_premium boolean;
begin
 select * into r from public.apxn_kyc_preview where telegram_id=p_id for update;
 if not found then return jsonb_build_object('eligible',false); end if;
 if p_action='accept' and r.accepted_at is null then
   select greatest(coalesce(balance,0),0) into v_balance from public.users where telegram_id=p_id;
   select exists(select 1 from public.user_badges where telegram_id=p_id) into v_premium;
   update public.apxn_kyc_preview set accepted_at=now(),expires_at=now()+interval '7 days',initial_balance=v_balance,test_balance=v_balance,premium=v_premium where telegram_id=p_id returning * into r;
 elsif p_action='stage' then
   if p_stage is null or p_stage<1 or p_stage>12 then raise exception 'Invalid stage'; end if;
   if p_stage>=5 and r.accepted_at is not null and (r.completed_at is not null or r.expires_at>now()) and (1+(p_stage-1)/4)<=1+cardinality(r.stages)/2 and (p_stage=any(r.stages) or (1+(p_stage-1)/4)<1+cardinality(r.stages)/2 or r.completed_at is not null) then
     v_cost=(array[5000,10000,15000,20000,10,20,30,40,50,60,70,80])[p_stage];
     update public.apxn_kyc_preview set simulated_stars=simulated_stars+v_cost where telegram_id=p_id returning * into r;
   elsif p_stage=any(r.stages) then null;
   elsif r.accepted_at is null or r.expires_at<=now() or r.completed_at is not null then raise exception 'Invitation is not active';
   else
     v_level=1+cardinality(r.stages)/2;
     v_stage_level=1+(p_stage-1)/4;
     if v_level<>v_stage_level then raise exception 'Level is locked'; end if;
     v_cost=(array[5000,10000,15000,20000,10,20,30,40,50,60,70,80])[p_stage];
     if v_level=1 and r.test_balance<v_cost then raise exception 'Insufficient test balance'; end if;
     update public.apxn_kyc_preview set stages=array_append(stages,p_stage),test_balance=test_balance-case when v_level=1 then v_cost else 0 end,simulated_stars=simulated_stars+case when v_level>1 then v_cost else 0 end where telegram_id=p_id returning * into r;
     if cardinality(r.stages)=6 then
       v_rate=case when r.premium then 0.5 else 0.2 end;
       update public.apxn_kyc_preview set converted_points=test_balance*v_rate,verified_points=20000+test_balance*v_rate,test_balance=test_balance*(1-v_rate),completed_at=now() where telegram_id=p_id returning * into r;
     end if;
   end if;
 elsif p_action not in ('status','accept') then raise exception 'Unknown action';
 end if;
 return jsonb_build_object('eligible',true,'test',true,'acceptedAt',r.accepted_at,'expiresAt',r.expires_at,'completedAt',r.completed_at,'stages',r.stages,'testBalance',r.test_balance,'simulatedStars',r.simulated_stars,'verifiedPoints',r.verified_points,'convertedPoints',r.converted_points,'premium',r.premium,'serverNow',now());
end $$;
revoke all on function public.apxn_kyc_preview_action(text,text,integer) from public,anon,authenticated;
grant execute on function public.apxn_kyc_preview_action(text,text,integer) to service_role;