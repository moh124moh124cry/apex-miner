-- Manual review only. Run in an exclusive release window with no concurrent DDL.
-- Reject source drift. Preserve signatures, privileges, ownership and unrelated logic.
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='10s';
SET LOCAL search_path=pg_catalog;
DO $gate$
DECLARE r record; f oid; src text; ddl text;
BEGIN
 FOR r IN SELECT * FROM (VALUES
('apxn_badge_order','7c9e430d3401011811bb4eeaa48a7e63','96e1b484aac114c74edf7e68de4f0853',$a$PERFORM pg_advisory_xact_lock(41505878,2302);$a$,$b$
  IF NOT EXISTS (SELECT 1 FROM public.apxn_kyc_mining_control
                 WHERE singleton AND enabled AND payments_enabled AND now() >= opens_at)
  THEN RETURN jsonb_build_object('ok',false,'code','STORE_CLOSED'); END IF;$b$),
('apxn_badge_reserve','44357020e4ec9105f622544f53b8375d','06a4200311b8787e7f7dffda9b7bbe02',$a$PERFORM pg_advisory_xact_lock(41505878,2302);$a$,$b$
  IF NOT EXISTS (SELECT 1 FROM public.apxn_kyc_mining_control
                 WHERE singleton AND enabled AND payments_enabled AND now() >= opens_at)
  THEN RETURN false; END IF;$b$),
('apxn_kyc_invitation_tick','bbc275daadeb44adefa71d39823dcd55','218a36375f1a51cb12392dd26cfb2e52',$a$perform pg_catalog.pg_advisory_xact_lock(728190348::bigint);$a$,$b$
  IF NOT EXISTS (SELECT 1 FROM public.apxn_kyc_mining_control
                 WHERE singleton AND enabled AND payments_enabled AND now() >= opens_at)
  THEN RETURN jsonb_build_object('outcome','closed'); END IF;$b$),
('apxn_kyc_membership_action','ebfc5bbe0475a71408928a104482b633','0a36d8d2e27b8d76371c8b7faa6d422c',$a$if p_action<>'status' or public.apxn_kyc_paid_badge_active(p_id) then perform pg_catalog.pg_advisory_xact_lock(728190348::bigint);end if;$a$,$b$
  IF NOT EXISTS (SELECT 1 FROM public.apxn_kyc_mining_control
                 WHERE singleton AND enabled AND payments_enabled AND now() >= opens_at)
  THEN RETURN jsonb_build_object('eligible',false,'outcome','closed','test',false); END IF;$b$)
 ) AS changes(fn,base,patched,anchor,extra) LOOP
   SELECT oid, prosrc INTO STRICT f,src FROM pg_proc
     WHERE pronamespace='public'::regnamespace AND proname=r.fn AND prokind='f';
   IF md5(src)=r.patched THEN CONTINUE; END IF;
   IF md5(src)<>r.base THEN RAISE EXCEPTION 'Review changed function %',r.fn; END IF;
   ddl:=pg_get_functiondef(f);
   EXECUTE replace(ddl,r.anchor,r.anchor||r.extra);
   IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=f) IS DISTINCT FROM r.patched
   THEN RAISE EXCEPTION 'Unexpected change %',r.fn; END IF;
 END LOOP;
END $gate$;
COMMIT;
