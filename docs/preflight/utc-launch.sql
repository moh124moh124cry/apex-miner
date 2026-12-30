-- Approved once only. The reviewed row revision must be supplied explicitly.
DO $install$
DECLARE
  rev text;
  v_job text := 'apxn_launch_20270101_utc';
  target timestamptz := timestamptz '2027-01-01 00:00:00+00';
  f oid := 'public.apxn_kyc_preview_action(text,text,integer)'::regprocedure;
BEGIN
  IF clock_timestamp() >= target OR current_setting('cron.timezone') NOT IN ('GMT','UTC')
     OR EXISTS (SELECT FROM cron.job WHERE jobname=v_job OR command ILIKE '%apxn_kyc_mining_control%')
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid=f) IS DISTINCT FROM 'f4506b5ce9cbfe28d0f7cc6fd99541cb'
  THEN RAISE EXCEPTION 'Review launch settings'; END IF;

  UPDATE public.apxn_kyc_mining_control SET opens_at=target
  WHERE singleton AND NOT enabled AND NOT payments_enabled
    AND opens_at=timestamptz '2026-12-31 23:00:00+00'
    AND xmin::text='<APPROVED_REVISION>'
  RETURNING xmin::text INTO STRICT rev;

  ALTER TABLE public.apxn_kyc_mining_control ALTER COLUMN opens_at
    SET DEFAULT timestamptz '2027-01-01 00:00:00+00';
  EXECUTE replace(pg_get_functiondef(f),'2027-01-01T00:00:00+01:00','2027-01-01T00:00:00Z');

  -- First tick at 00:00 GMT. Retry only on transaction failure within the hour.
  PERFORM cron.schedule(v_job,'* 0 1 1 *',format($command$
DO $once$
DECLARE deadline timestamptz := timestamptz '2027-01-01 00:00:00+00';
BEGIN
  IF now() < deadline THEN RETURN; END IF;
  UPDATE public.apxn_kyc_mining_control
     SET enabled=true,payments_enabled=true
   WHERE singleton AND NOT enabled AND NOT payments_enabled
     AND opens_at=deadline AND xmin::text=%L
     AND clock_timestamp() < deadline + interval '1 hour';
  PERFORM cron.unschedule(%L::text);
END $once$;
$command$,rev,v_job));
END $install$;
