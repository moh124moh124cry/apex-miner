# APXN Telegram shortcut
Live target: https://app.apxn.network/ (Cloudflare Worker apxn-pwa-beta, static assets only).
Install the official APXN icon using Chrome or Safari. The installed standalone page opens the existing Telegram Mini App through a direct user-initiated link. The page has no Monetag ads, login endpoints, database access, account storage, mining operations or payment processing. Mining, points and Telegram Stars payments remain in the existing Mini App.
The PWA manifest identity (/) and icons are unchanged so existing installations remain compatible. Keep static-only deployment separate from the live miner worker. To update through Wrangler, use the public-install-preview/wrangler.jsonc config, not the parent project config.

The installation control remains visible in browsers, in-app browsers and standalone mode. When the browser does not provide the PWA installation prompt, tap Install APXN to show platform-specific installation instructions. The launcher has all 31 APXN Mini App languages with local preference storage and RTL support for Arabic, Persian and Urdu.
