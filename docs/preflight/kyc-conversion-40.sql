-- One-time pre-launch patch. Never replay the archived KYC bootstrap scripts.
DO $conversion$
DECLARE
  old_tick constant text := '907b86cd3e1d160c6c9af0e908ca180b';
  new_tick constant text := '31377034c81a24cb10381ea15ecc5e54';
  plan text;
  launch_id bigint;
  f record;
  fn oid;
  ddl text;
BEGIN
  PERFORM set_config('lock_timeout','3s',true);
  SELECT jobid,command INTO STRICT launch_id,plan FROM cron.job
    WHERE jobname='apxn_launch_20270101_utc' AND active AND schedule='* 0 1 1 *'
      AND md5(command)='cbec4ba3b5a7ad45552d1ce0a9c1abee';
  IF NOT EXISTS (SELECT FROM public.apxn_kyc_mining_control WHERE singleton
       AND NOT enabled AND NOT payments_enabled AND now()<opens_at
       AND opens_at=timestamptz '2027-01-01 00:00:00+00'
       AND position(xmin::text in plan)>0)
     OR EXISTS (SELECT FROM public.apxn_kyc_memberships)
     OR EXISTS (SELECT FROM public.apxn_kyc_preview WHERE completed_at IS NOT NULL AND premium IS NOT TRUE)
     OR EXISTS (SELECT FROM public.apxn_kyc_invitation_batches)
  THEN RAISE EXCEPTION 'Recheck launch and prior conversions'; END IF;
  ALTER TABLE public.apxn_kyc_memberships DROP CONSTRAINT apxn_kyc_memberships_conversion_percent_check,
    ADD CONSTRAINT apxn_kyc_memberships_conversion_percent_check CHECK(conversion_percent IN (40,50));
  FOR f IN SELECT * FROM (VALUES
    ('apxn_kyc_finish','a28193e3bb608dafd6c1e00f31677e83','5e558f04fbdfb1447f97755adc68ca59'),
    ('apxn_kyc_preview_action','2ed443b33f1e02bca9020b77053842e4','d0627518134f61871d15eb1d21dde4b6'),
    ('apxn_kyc_invitation_tick',old_tick,new_tick)
  ) AS versions(name,original,revised) LOOP
    SELECT oid,pg_get_functiondef(oid) INTO STRICT fn,ddl FROM pg_proc
      WHERE pronamespace='public'::regnamespace AND proname=f.name AND md5(prosrc)=f.original;
    ddl:=replace(ddl,'then 50 else 20','then 50 else 40');
    ddl:=replace(ddl,'0.5 else 0.2 end','0.5 else 0.4 end');
    ddl:=replace(ddl,'conversion_percent=20','conversion_percent=40');
    -- Later badge upgrade adds 10% of the original basis, capped by available balance.
    ddl:=replace(ddl,'converted_points*1.5','converted_points*0.25');
    ddl:=replace(ddl,'original 20%','original 40%');
    EXECUTE ddl;
    IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=fn) IS DISTINCT FROM f.revised
    THEN RAISE EXCEPTION 'Unexpected function drift %',f.name; END IF;
  END LOOP;
  -- Only rotate the expected function checksum. Keep time, cohort and override guards intact.
  PERFORM cron.alter_job(launch_id,command:=replace(plan,old_tick,new_tick));
  IF (SELECT command FROM cron.job WHERE jobid=launch_id) IS DISTINCT FROM replace(plan,old_tick,new_tick)
  THEN RAISE EXCEPTION 'Launch checksum mismatch'; END IF;
END $conversion$;
