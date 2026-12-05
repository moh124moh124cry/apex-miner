-- Auto 7D: paid convenience, separate from every existing product.
create schema if not exists private;
create table if not exists private.apxn_auto7_invoice (
  payload text primary key, telegram_id bigint not null, issued_at timestamptz not null default now(),
  reserved_at timestamptz, checkout_id text, charge_id text unique, paid_at timestamptz,
  service_starts_at timestamptz, service_ends_at timestamptz
);
create index if not exists apxn_auto7_invoice_user_idx on private.apxn_auto7_invoice(telegram_id, issued_at desc);
create table if not exists private.apxn_auto7_pass (
  telegram_id bigint primary key, starts_at timestamptz not null, ends_at timestamptz not null,
  mining_due timestamptz, checkin_due timestamptz, runs smallint not null default 0, restarts integer not null default 0,
  next_due timestamptz generated always as (least(mining_due,checkin_due)) stored,
  last_automation_activity timestamptz
);
create index if not exists apxn_auto7_pass_due_idx on private.apxn_auto7_pass(next_due) where next_due is not null;
create table if not exists private.apxn_auto7_heartbeat (id boolean primary key default true check(id), checked_at timestamptz not null);
revoke all on private.apxn_auto7_invoice, private.apxn_auto7_pass, private.apxn_auto7_heartbeat from public, anon, authenticated;

create or replace function public.apxn_auto7_order(p_telegram_id bigint, p_payload text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p private.apxn_auto7_pass%rowtype; ready boolean;
begin
  if not exists (select 1 from public.users where telegram_id=p_telegram_id::text) then
    return jsonb_build_object('ok',false,'code','USER_NOT_FOUND');
  end if;
  if p_payload is not null then
    if p_payload !~ '^apxnauto7:[1-9][0-9]{0,15}:[0-9a-f]{32}$' or split_part(p_payload,':',2)<>p_telegram_id::text then
      return jsonb_build_object('ok',false,'code','INVALID_ORDER');
    end if;
    perform pg_advisory_xact_lock(hashtextextended('apxnauto7:'||p_telegram_id,0));
  end if;
  select * into p from private.apxn_auto7_pass where telegram_id=p_telegram_id;
  select exists(select 1 from private.apxn_auto7_heartbeat where id and checked_at>=now()-interval '5 minutes') into ready;
  if p_payload is null then
    return jsonb_build_object('ok',true,'available',ready,'active',coalesce(p.ends_at>now(),false),
      'endsAt',p.ends_at,'lastActivityAt',p.last_automation_activity);
  end if;
  if not ready then return jsonb_build_object('ok',false,'code','UNAVAILABLE'); end if;
  if p.ends_at>now() then return jsonb_build_object('ok',false,'code','ALREADY_ACTIVE'); end if;
  if (select count(*) from private.apxn_auto7_invoice where telegram_id=p_telegram_id and issued_at>now()-interval '1 minute') >= 4 then
    return jsonb_build_object('ok',false,'code','TRY_LATER');
  end if;
  insert into private.apxn_auto7_invoice(payload,telegram_id) values(p_payload,p_telegram_id);
  return jsonb_build_object('ok',true);
end $$;

create or replace function public.apxn_auto7_reserve(p_telegram_id bigint,p_payload text,p_checkout_id text,p_price integer)
returns boolean language plpgsql security definer set search_path='' as $$
declare i private.apxn_auto7_invoice%rowtype;
begin
  if p_price is distinct from 20 or p_checkout_id is null or length(p_checkout_id) not between 1 and 128 then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('apxnauto7:'||p_telegram_id,0));
  select * into i from private.apxn_auto7_invoice where payload=p_payload and telegram_id=p_telegram_id for update;
  if not found or i.paid_at is not null or i.issued_at<=now()-interval '30 minutes' then return false; end if;
  if i.checkout_id=p_checkout_id then return true; end if;
  if i.checkout_id is not null then return false; end if;
  if not exists(select 1 from private.apxn_auto7_heartbeat where id and checked_at>=now()-interval '5 minutes') or
     exists(select 1 from private.apxn_auto7_pass where telegram_id=p_telegram_id and ends_at>now()) or
     exists(select 1 from private.apxn_auto7_invoice where telegram_id=p_telegram_id and paid_at is null
       and reserved_at>now()-interval '10 minutes') then return false; end if;
  update private.apxn_auto7_invoice set checkout_id=p_checkout_id,reserved_at=now() where payload=p_payload;
  return true;
end $$;

create or replace function public.apxn_auto7_paid(p_telegram_id bigint,p_payload text,p_charge_id text,p_price integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare i private.apxn_auto7_invoice%rowtype; p private.apxn_auto7_pass%rowtype; t timestamptz:=now(); start_at timestamptz; end_at timestamptz;
begin
  if p_price is distinct from 20 or p_charge_id is null or length(p_charge_id) not between 1 and 256 then
    return jsonb_build_object('ok',false,'code','INVALID_PAYMENT');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('apxnauto7:'||p_telegram_id,0));
  select * into i from private.apxn_auto7_invoice where payload=p_payload and telegram_id=p_telegram_id for update;
  if not found or i.reserved_at is null then return jsonb_build_object('ok',false,'code','NOT_RESERVED'); end if;
  if i.charge_id is not null then
    return jsonb_build_object('ok',i.charge_id=p_charge_id,'duplicate',true,'endsAt',i.service_ends_at);
  end if;
  select * into p from private.apxn_auto7_pass where telegram_id=p_telegram_id for update;
  start_at:=greatest(t,p.ends_at);
  end_at:=start_at+interval '168 hours';
  update private.apxn_auto7_invoice set charge_id=p_charge_id,paid_at=t,
    service_starts_at=start_at,service_ends_at=end_at where payload=p_payload;
  if p.ends_at>t then
    -- Defensive only: honor two genuinely charged orders rather than losing the second payment.
    update private.apxn_auto7_pass set ends_at=end_at, checkin_due=coalesce(checkin_due,t) where telegram_id=p_telegram_id;
  else
    insert into private.apxn_auto7_pass(telegram_id,starts_at,ends_at,mining_due,checkin_due)
    values(p_telegram_id,start_at,end_at,t,t)
    on conflict(telegram_id) do update set starts_at=excluded.starts_at,ends_at=excluded.ends_at,
      mining_due=excluded.mining_due,checkin_due=excluded.checkin_due,runs=0,restarts=0,last_automation_activity=null;
  end if;
  return jsonb_build_object('ok',true,'endsAt',end_at);
end $$;

create or replace function private.apxn_auto7_tick(p_limit integer default 80)
returns integer language plpgsql security definer set search_path='' set statement_timeout='45s' as $$
declare p private.apxn_auto7_pass%rowtype; u record; result record; t timestamptz; next_night timestamptz; n integer:=0; max_days integer;
begin
  perform set_config('TimeZone','UTC',true);
  for p in
    select * from private.apxn_auto7_pass where next_due<=now() and ends_at>now()
    order by next_due limit greatest(1,least(coalesce(p_limit,80),200)) for update skip locked
  loop
    begin
      t:=clock_timestamp();
      if p.ends_at<=t then continue; end if;
      select last_claim,mining_session_ends_at,daily_checkin_v2_enabled into u
      from public.users where telegram_id=p.telegram_id::text;
      if not found then
        update private.apxn_auto7_pass set mining_due=null,checkin_due=null where telegram_id=p.telegram_id;
        continue;
      end if;
      if p.mining_due<=t then
        p.mining_due:=coalesce(u.mining_session_ends_at,u.last_claim+interval '24 hours', t);
        if p.mining_due<=t then
          select * into result from public.apex_restart_mining_session(p.telegram_id);
          if result.success then
            p.restarts:=p.restarts+1; p.last_automation_activity:=t;
            select mining_session_ends_at into p.mining_due from public.users where telegram_id=p.telegram_id::text;
          elsif result.error_code='SESSION_ACTIVE' then
            p.mining_due:=t+make_interval(secs=>greatest(1,coalesce(result.retry_after,60)));
          else
            p.mining_due:=t+interval '5 minutes';
          end if;
        end if;
      end if;
      max_days:=floor(extract(epoch from (p.ends_at-p.starts_at))/86400)::integer;
      if p.checkin_due<=t and p.runs<max_days then
        select * into result from public.apex_daily_checkin_client_rollout(p.telegram_id,coalesce(u.daily_checkin_v2_enabled,false));
        if result.success or result.error_code='ALREADY_CLAIMED' then
          if result.success then p.last_automation_activity:=t; end if;
          p.runs:=p.runs+1;
          next_night:=date_trunc('day',t)+interval '1 day';
          p.checkin_due:=case when p.runs<max_days then next_night else null end;
        else
          p.checkin_due:=t+interval '5 minutes';
        end if;
      end if;
      update private.apxn_auto7_pass set mining_due=p.mining_due,checkin_due=p.checkin_due,runs=p.runs,
        restarts=p.restarts,last_automation_activity=p.last_automation_activity where telegram_id=p.telegram_id;
      n:=n+1;
    exception when others then
      -- A broken record must not stop the paid service for other users. Retry later.
      update private.apxn_auto7_pass set
        mining_due=case when mining_due<=clock_timestamp() then now()+interval '5 minutes' else mining_due end,
        checkin_due=case when checkin_due<=clock_timestamp() then now()+interval '5 minutes' else checkin_due end
      where telegram_id=p.telegram_id;
      raise warning 'APXN Auto7 record failed: %', sqlstate;
    end;
  end loop;
  insert into private.apxn_auto7_heartbeat(id,checked_at) values(true,clock_timestamp())
    on conflict(id) do update set checked_at=excluded.checked_at;
  return n;
end $$;

revoke execute on function public.apxn_auto7_order(bigint,text), public.apxn_auto7_reserve(bigint,text,text,integer),
 public.apxn_auto7_paid(bigint,text,text,integer), private.apxn_auto7_tick(integer) from public, anon, authenticated;
grant execute on function public.apxn_auto7_order(bigint,text), public.apxn_auto7_reserve(bigint,text,text,integer),
 public.apxn_auto7_paid(bigint,text,text,integer) to service_role;

-- Top-level schedule is split for local tests; production Supabase has pg_cron.
select cron.schedule('apxn-auto7', '* * * * *', 'select private.apxn_auto7_tick(80);');
