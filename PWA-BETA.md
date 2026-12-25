# APXN standalone PWA — beta only

This branch prepares a browser-installed APXN using the same existing Telegram account. It is not an APK, not a separate mining economy, and not enabled by default.

- **Existing Mini App:** native Telegram initData validation, registration/referral flow, payment webhook, rewards, and database schema remain unchanged.
- **PWA authentication:** Telegram's OpenID Connect authorization-code flow (PKCE + state), signed JWT verification against Telegram JWKS, exact audience/issuer, fresh timestamps, and lookup of an existing Telegram ID. A signed host-only HttpOnly Secure SameSite=Lax session lasts 12 hours. Browser API POSTs require the exact configured same origin. No auth credentials or account cache are persisted to localStorage by the PWA. New registration remains in Telegram during beta.
- **Stars only:** the existing invoice endpoints and payment webhook are unchanged apart from authentication acceptance. Browser users receive the real Telegram invoice link and can return to check server status. Client status never credits a purchase. No BNB or other payment provider.
- **Installation:** manifest, real 192/512 px icons derived from the original APXN logo, and browser installation button. The service worker only supplies a generic offline page; private account data and market/API responses are never cached.
- **Safety:** official HTTPS URL, no APK needed; do not claim absolute security or request a Telegram password, recovery phrase, or private key.

## Before any public release

1. Create an isolated preview deployment with a **test Supabase project** and **test Telegram bot**, distinct from production resources, without background scheduled jobs. Existing apxn-miner-preview and apxn-miner-live currently deploy from the same cloudflare-migration branch; do not push this branch into it until review.
2. Choose the HTTPS PWA origin (proposed: https://app.apxn.network). Add that origin and /api/pwa/session as an authorized Telegram Login callback in BotFather for the intended test bot. Use official [Telegram Login documentation](https://core.telegram.org/bots/telegram-login).
3. Configure runtime environment only: APXN_PWA_ENABLED=true, APXN_PWA_ORIGIN, APXN_PWA_SESSION_KEY (independent randomly generated 256-bit or stronger base64url key), APXN_PWA_TELEGRAM_CLIENT_ID, APXN_PWA_TELEGRAM_CLIENT_SECRET. Never commit values. When disabled or incomplete the web session fails closed.
4. Run npm ci, npm run build:vinext, node --test scripts/pwa-session.test.mjs using the project's locked dependencies. Check routing and content types for the manifest, icons, service worker, /install and /api/pwa/session. Exercise Android installation, Safari add to home screen, OAuth cancellation/expiration/logout, and native Mini App regression.
5. With isolated test accounts, verify every mining operation and every Stars product (Auto 7D, paid boost, badge, KYC) end-to-end including canceled and pending invoices, mismatched payer identity and duplicate Telegram webhook updates. Verify balances, cache isolation, referrals and wallet operations. Do not use real Stars or production balances in testing.
6. Confirm the canonical app hostname and production secrets before releasing. Add the official website download CTA only after the production application is available and the full test matrix passes.

Security review is mandatory before live deployment; successful unit tests alone do not establish that the whole app is secure.
