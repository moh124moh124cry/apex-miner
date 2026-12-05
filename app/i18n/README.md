# APXN interface localization

English is the original source and first-open default. The globe control selects
one of 31 languages. Only the chosen locale file is downloaded, and the choice
is stored on the device. No user or translation text is sent to a translation API.
Arabic, Persian and Urdu use right-to-left layout; the approved top-control
order is kept by the header.

Use `apText('English source')` for a display string, or
`apFormat('Example {v0}', [value], 'Example {v0}')` for a display string with
dynamic values. Render each locale-aware React component with
`useAPXNLanguage()`. New translations belong in all the JSON catalogs in
`public/i18n`. Keys are normalized English source text; retain placeholder
names, supported symbols, and the exact meaning of prices, periods and rules.
Do not localize event names, account fields, security keys, or logic branches.
Use semantic data attributes instead of testing translated DOM labels.

This change is display-only. Telegram's own dialogs are controlled by Telegram;
third-party links, names, and token symbols do not change. Call
`node scripts/check-apxn-i18n.mjs` to validate catalog coverage and placeholders.
