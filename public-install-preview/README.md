# APXN Telegram shortcut
Live target: https://app.apxn.network/ (Cloudflare Worker apxn-pwa-beta, static assets only).
Install the official APXN icon using Chrome or Safari. The installed standalone page opens the existing Telegram Mini App through a direct user-initiated link. The page has no Monetag ads, login endpoints, database access, account storage, mining operations or payment processing. Mining, points and Telegram Stars payments remain in the existing Mini App.
The PWA manifest identity (/) and icons are unchanged so existing installations remain compatible. Keep static-only deployment separate from the live miner worker. To update through Wrangler, use the public-install-preview/wrangler.jsonc config, not the parent project config.
