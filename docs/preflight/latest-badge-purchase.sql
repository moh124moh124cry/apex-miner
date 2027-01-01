-- Read-only projection for the authenticated shop. No table grants or policy changes.
create function public.apxn_latest_badge_purchase() returns jsonb
language sql stable security invoker set search_path='' as $$
  select jsonb_build_object(
    'account',case when p.telegram_id ~ '^[1-9][0-9]{8,15}$'
      then left(p.telegram_id,2)||'****'||right(p.telegram_id,3) else '****' end,
    'date',to_char(s.sold_at at time zone 'UTC','Mon FMDD, YYYY'),
    'priceStars',s.price_stars)
  from public.apxn_badge_market_stock s
  join public.apxn_badge_payments p
    on p.charge_id=s.telegram_payment_charge_id and p.telegram_id=s.buyer_telegram_id
  join public.apxn_badge_orders o on o.payload=p.payload and o.telegram_id=p.telegram_id
  where s.sold_at is not null and s.sold_at<=now() and s.price_stars=300
    and p.outcome='delivered' and p.refunded_at is null and length(trim(p.charge_id))>0
    and p.payload ~ '^apxnbadge:[1-9][0-9]{0,15}:[0-9a-f]{32}$'
    and split_part(p.payload,':',2)=p.telegram_id
    and o.reserved_at is not null and o.fulfilled_at is not null
  order by s.sold_at desc,s.id desc limit 1
$$;
revoke all on function public.apxn_latest_badge_purchase() from public,anon,authenticated;
grant execute on function public.apxn_latest_badge_purchase() to service_role;
