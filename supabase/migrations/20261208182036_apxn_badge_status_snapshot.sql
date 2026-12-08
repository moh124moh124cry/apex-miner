
-- Bundle dashboard badge reads into one authenticated service-only PostgREST request.
-- Checkout and payment fulfillment continue to use their existing endpoints.
CREATE OR REPLACE FUNCTION public.apxn_badge_status_snapshot(p_id text)
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path TO ''
AS $$
  SELECT pg_catalog.jsonb_build_object(
    'user', pg_catalog.jsonb_build_object(
      'last_claim', u.last_claim,
      'last_ad_reward_at', u.last_ad_reward_at,
      'last_telegram_task_at', u.last_telegram_task_at,
      'last_twitter_task_at', u.last_twitter_task_at,
      'last_telegram_task', u.last_telegram_task,
      'last_twitter_task', u.last_twitter_task,
      'last_checkin_date', u.last_checkin_date,
      'youtube_video_last_claim_date', u.youtube_video_last_claim_date,
      'article_last_claim_date', u.article_last_claim_date
    ),
    'awarded_at', b.awarded_at,
    'has_badge', COALESCE(b.present, false),
    'claimed_at', a.claimed_at,
    'staked_at', s.created_at,
    'inventory', public.apxn_badge_order(p_id, NULL::text)
  )
  FROM public.users AS u
  LEFT JOIN LATERAL (
    SELECT ub.awarded_at, true AS present FROM public.user_badges AS ub
    WHERE ub.telegram_id = p_id AND ub.badge_code = 'EARLY_MINER'
    ORDER BY ub.awarded_at DESC LIMIT 1
  ) AS b ON true
  LEFT JOIN LATERAL (
    SELECT w.claimed_at FROM public.website_task_claims AS w
    WHERE w.telegram_id = p_id ORDER BY w.claimed_at DESC LIMIT 1
  ) AS a ON true
  LEFT JOIN LATERAL (
    SELECT e.created_at FROM public.apxn_staking_events AS e
    WHERE e.telegram_id = p_id ORDER BY e.created_at DESC LIMIT 1
  ) AS s ON true
  WHERE u.telegram_id = p_id;
$$;
REVOKE ALL ON FUNCTION public.apxn_badge_status_snapshot(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apxn_badge_status_snapshot(text) TO service_role;
