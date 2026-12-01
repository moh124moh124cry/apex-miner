import { Telegraf } from 'telegraf';
import { NextResponse } from 'next/server';
import { registerStarsBoostPaymentHandlers } from '../../../lib/stars-boost-webhook';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const bot = new Telegraf(process.env.BOT_TOKEN);

// ======================================================
// Cloudflare-compatible Telegram API transport
// ======================================================
// Telegraf creates a fresh Telegram client for each incoming update, so
// changing bot.telegram.callApi alone does not reach ctx.telegram.
// Patch the shared Telegram prototype to use Workers-native fetch instead of
// node-fetch's Node HTTP ClientRequest path (processHeader failure on Workers).
// This bot currently calls Telegram's JSON methods only: getMe, sendMessage,
// getChatMember, deleteMessage and restrictChatMember. File upload methods
// require a separate multipart transport if introduced in the future.
const telegramApiPrototype = Object.getPrototypeOf(bot.telegram);

telegramApiPrototype.callApi = async function callApiWithNativeFetch(
  method,
  payload = {},
  { signal } = {}
) {
  const apiRoot = (this.options?.apiRoot || 'https://api.telegram.org')
    .replace(/\/+$/, '');
  const apiMode = this.options?.apiMode || 'bot';
  const testEnv = this.options?.testEnv ? '/test' : '';
  const apiUrl = `${apiRoot}/${apiMode}${this.token}${testEnv}/${method}`;

  // Never log apiUrl: Telegram embeds BOT_TOKEN in its API URL.
  const response = await fetch(apiUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload ?? {}),
    signal,
  });

  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error(
      `Telegram API ${method}: non-JSON response (HTTP ${response.status})`
    );
  }

  if (!response.ok || data?.ok !== true) {
    const error = new Error(
      `Telegram API ${method}: ${data?.description || `HTTP ${response.status}`}`
    );
    error.name = 'TelegramApiError';
    error.code = data?.error_code || response.status;
    error.parameters = data?.parameters;
    throw error;
  }

  return data.result;
};

// ======================================================
// Telegram Stars payment handlers
// ======================================================
// Register before the generic message moderation handler.
// This adds:
// - pre_checkout_query verification
// - successful_payment handling
// - 10 Stars -> 48H boost -> 10,000 APXN POINTS
registerStarsBoostPaymentHandlers(bot);

// ======================================================
// Moderation configuration
// ======================================================

const rawAllowedLinkPrefixes = (process.env.ALLOWED_LINK_PREFIXES || '')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean);

const extraSpamKeywords = (process.env.SPAM_KEYWORDS || '')
  .split(',')
  .map((value) => value.trim().toLowerCase())
  .filter(Boolean);

const blockOtherBots = process.env.BLOCK_OTHER_BOTS === 'true';

const FLOOD_WINDOW_MS = 10_000;
const FLOOD_MAX_MESSAGES = 6;
const REPEAT_WINDOW_MS = 60_000;
const REPEAT_MAX_SAME_MESSAGE = 3;
const VIOLATION_WINDOW_MS = 10 * 60_000;
const VIOLATIONS_BEFORE_MUTE = 3;
const MUTE_SECONDS = 10 * 60;
const ADMIN_CACHE_MS = 5 * 60_000;
const MAX_MODERATION_STATE_ENTRIES = 10_000;

// ======================================================
// Lightweight per-instance moderation state
// ======================================================

const floodState = new Map();
const repeatState = new Map();
const violationState = new Map();
const adminCache = new Map();

function now() {
  return Date.now();
}

function userKey(ctx) {
  return `${ctx.chat?.id || 'unknown'}:${ctx.from?.id || 'unknown'}`;
}

function setBoundedMapEntry(map, key, value) {
  map.delete(key);
  map.set(key, value);

  while (map.size > MAX_MODERATION_STATE_ENTRIES) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

function cleanupMap(map, maxAgeMs) {
  const cutoff = now() - maxAgeMs;

  for (const [key, value] of map.entries()) {
    const timestamp =
      typeof value === 'number'
        ? value
        : value?.updatedAt || value?.expiresAt || 0;

    if (timestamp < cutoff) {
      map.delete(key);
    }
  }
}

// ======================================================
// Text helpers
// ======================================================

function getMessageText(message) {
  return (message?.text || message?.caption || '').trim();
}

function getMessageEntities(message) {
  return [
    ...(message?.entities || []),
    ...(message?.caption_entities || []),
  ];
}

function normalizeText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

// ======================================================
// URL helpers
// ======================================================

function normalizeHostname(hostname) {
  return String(hostname || '')
    .trim()
    .toLowerCase()
    .replace(/^www\./, '')
    .replace(/\.$/, '');
}

function normalizeUrl(rawUrl) {
  const value = String(rawUrl || '').trim();
  if (!value) return null;

  if (value.toLowerCase().startsWith('tg://')) {
    return value.toLowerCase();
  }

  try {
    const normalized = /^https?:\/\//i.test(value)
      ? value
      : `https://${value}`;

    return new URL(normalized);
  } catch {
    return null;
  }
}

function normalizeAllowedDomain(rawDomain) {
  const value = String(rawDomain || '').trim();
  if (!value) return null;

  try {
    const parsed = new URL(
      /^https?:\/\//i.test(value) ? value : `https://${value}`
    );

    return normalizeHostname(parsed.hostname) || null;
  } catch {
    return null;
  }
}

const allowedLinkDomains = (process.env.ALLOWED_LINK_DOMAINS || '')
  .split(',')
  .map(normalizeAllowedDomain)
  .filter(Boolean);

function createAllowedPrefixRule(rawPrefix) {
  const value = String(rawPrefix || '').trim();
  if (!value) return null;

  if (value.toLowerCase().startsWith('tg://')) {
    return {
      type: 'telegram-deep-link',
      value: value.toLowerCase(),
    };
  }

  const parsed = normalizeUrl(value);
  if (!parsed || typeof parsed === 'string') return null;

  const hostname = normalizeHostname(parsed.hostname);
  if (!hostname) return null;

  let pathname = (parsed.pathname || '/').toLowerCase();

  if (pathname.length > 1 && pathname.endsWith('/')) {
    pathname = pathname.replace(/\/+$/, '');
  }

  return {
    type: 'http',
    protocol: parsed.protocol.toLowerCase(),
    hostname,
    port: parsed.port || '',
    pathname,
  };
}

// Identify the official public Indonesian group by its Telegram username.
// No new environment variables or webhook are required.
function isIndonesiaCommunity(ctx) {
  return ['group', 'supergroup'].includes(ctx?.chat?.type) &&
    String(ctx.chat.username || '').toLowerCase() === 'apexnetworkindonesia';
}

const indonesiaOfficialLinkRules = [
  'https://apxn.network',
  'https://t.me/ApxMinerBot',
  'https://t.me/ApexMiner_Official',
  'https://t.me/ApexMinerGroup',
  'https://t.me/ApexNetworkIndonesia',
  'https://t.me/apxnbsc',
  'https://x.com/ApexNetworkApp',
  'https://x.com/apxnbsc',
  'https://twitter.com/ApexNetworkApp',
  'https://twitter.com/apxnbsc',
  'https://youtube.com/@apexnetworkapxn',
].map(createAllowedPrefixRule).filter(Boolean);

const allowedLinkPrefixRules = [
  ...rawAllowedLinkPrefixes,
  'https://t.me/ApexNetworkIndonesia',
]
  .map(createAllowedPrefixRule)
  .filter(Boolean);

function pathMatchesPrefix(candidatePath, allowedPath) {
  const candidate = (candidatePath || '/').toLowerCase();
  const prefix = (allowedPath || '/').toLowerCase();

  if (prefix === '/') return true;
  if (candidate === prefix) return true;

  return candidate.startsWith(`${prefix}/`);
}

function telegramDeepLinkMatches(rawUrl, ruleValue) {
  const candidate = String(rawUrl || '').trim().toLowerCase();

  if (candidate === ruleValue) return true;
  if (!candidate.startsWith(ruleValue)) return false;

  const nextCharacter = candidate[ruleValue.length];
  return ['/', '?', '#', '&'].includes(nextCharacter);
}

function matchesAllowedPrefix(rawUrl, rule) {
  if (rule.type === 'telegram-deep-link') {
    return telegramDeepLinkMatches(rawUrl, rule.value);
  }

  const parsed = normalizeUrl(rawUrl);
  if (!parsed || typeof parsed === 'string') return false;

  const hostname = normalizeHostname(parsed.hostname);

  if (parsed.protocol.toLowerCase() !== rule.protocol) return false;
  if (hostname !== rule.hostname) return false;
  if ((parsed.port || '') !== rule.port) return false;

  return pathMatchesPrefix(parsed.pathname, rule.pathname);
}

// ======================================================
// Extract links from all supported Telegram surfaces
// ======================================================

function extractUrls(message) {
  const found = new Set();

  const sources = [
    {
      text: message?.text || '',
      entities: message?.entities || [],
    },
    {
      text: message?.caption || '',
      entities: message?.caption_entities || [],
    },
  ];

  const patterns = [
    /https?:\/\/[^\s<>()]+/gi,
    /www\.[^\s<>()]+/gi,
    /(?:t\.me|telegram\.me)\/[^\s<>()]+/gi,
    /tg:\/\/[^\s<>()]+/gi,
    /\b(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s<>()]*)?/gi,
  ];

  for (const source of sources) {
    const text = source.text;

    for (const pattern of patterns) {
      const matches = text.match(pattern) || [];

      for (const match of matches) {
        found.add(match.replace(/[),.;!?]+$/g, ''));
      }
    }

    for (const entity of source.entities) {
      if (entity.type === 'text_link' && entity.url) {
        found.add(entity.url);
      }

      if (
        entity.type === 'url' &&
        Number.isInteger(entity.offset) &&
        Number.isInteger(entity.length)
      ) {
        const entityUrl = text.slice(
          entity.offset,
          entity.offset + entity.length
        );

        if (entityUrl) {
          found.add(entityUrl);
        }
      }
    }
  }

  const inlineKeyboard = message?.reply_markup?.inline_keyboard || [];

  for (const row of inlineKeyboard) {
    if (!Array.isArray(row)) continue;

    for (const button of row) {
      if (!button) continue;

      if (button.url) {
        found.add(button.url);
      }

      if (button.login_url?.url) {
        found.add(button.login_url.url);
      }

      if (button.web_app?.url) {
        found.add(button.web_app.url);
      }
    }
  }

  return [...found].filter(Boolean);
}

function isAllowedUrl(rawUrl) {
  if (
    allowedLinkPrefixRules.some((rule) =>
      matchesAllowedPrefix(rawUrl, rule)
    )
  ) {
    return true;
  }

  const parsed = normalizeUrl(rawUrl);
  if (!parsed || typeof parsed === 'string') return false;

  const hostname = normalizeHostname(parsed.hostname);

  return allowedLinkDomains.some(
    (domain) => hostname === domain || hostname.endsWith(`.${domain}`)
  );
}

function containsUnauthorizedLink(message, ctx) {
  const urls = extractUrls(message);

  if (urls.length === 0) return false;

  // Keep the existing environment-based rules for the main group.
  // In Indonesia, only the official APXN links above are permitted.
  if (isIndonesiaCommunity(ctx)) {
    return urls.some((url) => !indonesiaOfficialLinkRules.some(
      (rule) => matchesAllowedPrefix(url, rule)
    ));
  }

  if (
    allowedLinkPrefixRules.length === 0 &&
    allowedLinkDomains.length === 0
  ) {
    return true;
  }

  return urls.some((url) => !isAllowedUrl(url));
}

// ======================================================
// Spam heuristics
// ======================================================

const defaultSpamKeywords = [
  'guaranteed profit',
  'guaranteed returns',
  'double your money',
  'double your crypto',
  'investment opportunity',
  'send crypto',
  'send usdt',
  'send bnb',
  'dm me for profit',
  'contact me privately',
  'claim free crypto',
  'free usdt',
  'free bnb',
  'wallet recovery',
  'seed phrase',
  'private key',
  'ارباح مضمونة',
  'أرباح مضمونة',
  'ضاعف اموالك',
  'ضاعف أموالك',
  'ارسل usdt',
  'أرسل usdt',
  'ارسل bnb',
  'أرسل bnb',
  'تواصل معي خاص',
  'راسلني خاص',
];

const spamKeywords = [...defaultSpamKeywords, ...extraSpamKeywords];

function countMentions(message) {
  return getMessageEntities(message).filter(
    (entity) =>
      entity.type === 'mention' || entity.type === 'text_mention'
  ).length;
}

function looksLikeSpam(message) {
  const text = normalizeText(getMessageText(message));
  if (!text) return false;

  if (spamKeywords.some((keyword) => text.includes(keyword))) {
    return true;
  }

  if (countMentions(message) >= 5) {
    return true;
  }

  if (/(.)\1{14,}/u.test(text)) {
    return true;
  }

  return false;
}

// ======================================================
// Flood / duplicate detection
// ======================================================

function isFlooding(ctx) {
  const key = userKey(ctx);
  const timestamp = now();

  const current = floodState.get(key) || {
    timestamps: [],
    updatedAt: timestamp,
  };

  current.timestamps = current.timestamps.filter(
    (item) => timestamp - item <= FLOOD_WINDOW_MS
  );

  current.timestamps.push(timestamp);
  current.updatedAt = timestamp;

  setBoundedMapEntry(floodState, key, current);

  return current.timestamps.length > FLOOD_MAX_MESSAGES;
}

function isRepeatedMessage(ctx) {
  const text = normalizeText(getMessageText(ctx.message));

  if (text.length < 8) return false;

  const key = userKey(ctx);
  const timestamp = now();

  const current = repeatState.get(key) || {
    text,
    count: 0,
    firstAt: timestamp,
    updatedAt: timestamp,
  };

  if (
    current.text !== text ||
    timestamp - current.firstAt > REPEAT_WINDOW_MS
  ) {
    setBoundedMapEntry(repeatState, key, {
      text,
      count: 1,
      firstAt: timestamp,
      updatedAt: timestamp,
    });

    return false;
  }

  current.count += 1;
  current.updatedAt = timestamp;

  setBoundedMapEntry(repeatState, key, current);

  return current.count >= REPEAT_MAX_SAME_MESSAGE;
}

// ======================================================
// Admin check
// ======================================================

async function isAdmin(ctx) {
  try {
    if (!ctx.chat?.id || !ctx.from?.id) {
      return false;
    }

    const key = userKey(ctx);
    const cached = adminCache.get(key);

    if (cached && cached.expiresAt > now()) {
      return cached.isAdmin;
    }

    const member = await ctx.telegram.getChatMember(
      ctx.chat.id,
      ctx.from.id
    );

    const result =
      member.status === 'creator' || member.status === 'administrator';

    setBoundedMapEntry(adminCache, key, {
      isAdmin: result,
      expiresAt: now() + ADMIN_CACHE_MS,
    });

    return result;
  } catch (error) {
    console.error('Admin check error:', error);

    
    // Do not exempt suspicious messages when admin verification fails.
    return false;
    
  }
}

// ======================================================
// Moderation actions
// ======================================================

async function safeDelete(ctx) {
  try {
    await ctx.deleteMessage();
    return true;
  } catch (error) {
    console.error('Delete message error:', error);
    return false;
  }
}

async function muteUser(ctx, seconds = MUTE_SECONDS) {
  try {
    if (!ctx.chat?.id || !ctx.from?.id) {
      return false;
    }

    const untilDate = Math.floor(Date.now() / 1000) + seconds;

    await ctx.telegram.callApi('restrictChatMember', {
      chat_id: ctx.chat.id,
      user_id: ctx.from.id,
      permissions: {
        can_send_messages: false,
        can_send_audios: false,
        can_send_documents: false,
        can_send_photos: false,
        can_send_videos: false,
        can_send_video_notes: false,
        can_send_voice_notes: false,
        can_send_polls: false,
        can_send_other_messages: false,
        can_add_web_page_previews: false,
        can_change_info: false,
        can_invite_users: false,
        can_pin_messages: false,
        can_manage_topics: false,
      },
      use_independent_chat_permissions: true,
      until_date: untilDate,
    });

    return true;
  } catch (error) {
    console.error('Mute user error:', error);
    return false;
  }
}

function recordViolation(ctx) {
  const key = userKey(ctx);
  const timestamp = now();

  const current = violationState.get(key) || {
    timestamps: [],
    updatedAt: timestamp,
  };

  current.timestamps = current.timestamps.filter(
    (item) => timestamp - item <= VIOLATION_WINDOW_MS
  );

  current.timestamps.push(timestamp);
  current.updatedAt = timestamp;

  setBoundedMapEntry(violationState, key, current);

  return current.timestamps.length;
}

async function moderateViolation(ctx, reason, forceMute = false) {
  if (await isAdmin(ctx)) {
    return;
  }

  await safeDelete(ctx);

  const violations = recordViolation(ctx);

  if (forceMute || violations >= VIOLATIONS_BEFORE_MUTE) {
    await muteUser(ctx);
  }

  console.log(
    `Moderation: ${reason}; chat=${ctx.chat?.id}; user=${ctx.from?.id}; violations=${violations}`
  );
}

// ======================================================
// Bot commands
// ======================================================

bot.command('start', async (ctx) => {
  try {
    const appUrl = process.env.NEXT_PUBLIC_APP_URL;

    if (!appUrl) {
      await ctx.reply('Welcome to ApexMiner! 🚀');
      return;
    }

    await ctx.reply(
      'Welcome to ApexMiner! 🚀\n\n' +
        'Start mining APXN points directly from Telegram. ' +
        'Click below to open your mining dashboard.',
      {
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: 'Start Mining ⛏️',
                web_app: {
                  url: appUrl,
                },
              },
            ],
          ],
        },
      }
    );
  } catch (error) {
    console.error('Start command error:', error);
  }
});

bot.command('rules', async (ctx) => {
  try {
    if (isIndonesiaCommunity(ctx)) {
      await ctx.reply(
        '📌 Peraturan Komunitas Apex Network Indonesia\n\n' +
        '1. Dilarang spam atau mengirim pesan berulang.\n' +
        '2. Dilarang membagikan tautan atau iklan yang tidak resmi.\n' +
        '3. Jangan pernah membagikan seed phrase atau private key.\n' +
        '4. Hormati anggota dan moderator.\n' +
        '5. Admin resmi tidak akan pernah meminta private key dompet Anda.'
      );
      return;
    }
    await ctx.reply(
      '📌 Apex Network Community Rules\n\n' +
        '1. No spam or repeated messages.\n' +
        '2. No unauthorized links or advertisements.\n' +
        '3. Never share seed phrases or private keys.\n' +
        '4. Respect members and moderators.\n' +
        '5. Official admins will never ask for your wallet private key.'
    );
  } catch (error) {
    console.error('Rules command error:', error);
  }
});

// ======================================================
// Welcome new members
// ======================================================

bot.on('new_chat_members', async (ctx) => {
  try {
    const chatType = ctx.chat?.type;
    if (chatType !== 'group' && chatType !== 'supergroup') return;

    const members = ctx.message?.new_chat_members || [];
    const humanMembers = members.filter((member) => !member.is_bot);
    if (humanMembers.length === 0) return;

    const names = [];
    const offenders = [];
    let hasUnsafeName = false;

    for (const member of humanMembers) {
      const rawName = [member.first_name, member.last_name]
        .filter((part) => typeof part === 'string')
        .join(' ')
        .normalize('NFKC');

      // Never copy links, referral codes or @handles from a user's name
      // into an official welcome message.
      const hasLink = extractUrls({ text: rawName }).length > 0;
      const handles = rawName.match(/@[a-z0-9_]{5,}/gi) || [];
      const unsafe = hasLink || handles.length > 0;

      if (unsafe) {
        hasUnsafeName = true;
        // Auto-ban only obvious advertising, not a single harmless @handle.
        if (hasLink || handles.length >= 2) offenders.push(member);
        continue;
      }

      const cleanName = rawName
        .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\ufeff]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 60);
      names.push(cleanName || 'new member');
    }

    // Remove the join notification if the name itself contains advertising.
    if (hasUnsafeName) {
      await safeDelete(ctx);
    }

    // Always ban the joining account, never the member who invited them.
    for (const member of offenders) {
      try {
        await ctx.telegram.callApi('banChatMember', {
          chat_id: ctx.chat.id,
          user_id: member.id,
          revoke_messages: true,
        });
        console.log(
          'Moderation: ADVERTISING_JOIN_NAME_BANNED; chat=' + ctx.chat.id +
          '; user=' + member.id
        );
      } catch (error) {
        console.error('Ban advertising new member error:', error);
      }
    }

    if (names.length === 0) return;

    if (isIndonesiaCommunity(ctx)) {
      await ctx.reply(
        '👋 Selamat datang, ' + names.join(' dan ') + '!\n\n' +
        'Selamat datang di komunitas resmi Apex Network Indonesia 🇮🇩🚀\n' +
        'Mohon patuhi peraturan komunitas.\n\n' +
        '🔒 Jangan pernah membagikan seed phrase atau private key.\n' +
        '📌 Tautan tidak resmi, iklan, dan spam akan dihapus secara otomatis.\n\n' +
        'Gunakan /rules untuk melihat peraturan komunitas.',
        { link_preview_options: { is_disabled: true } }
      );
      return;
    }

    await ctx.reply(
      '👋 Welcome ' + names.join(' and ') + '!\n\n' +
        'Welcome to the Apex Network community 🚀\n' +
        'Please respect the community rules.\n\n' +
        '🔒 Never share your seed phrase or private key.\n' +
        '📌 Unauthorized links, advertising, and spam are automatically removed.\n\n' +
        'Use /rules to view the community rules.',
      { link_preview_options: { is_disabled: true } }
    );
  } catch (error) {
    console.error('Welcome message error:', error);
  }
});

// ======================================================
// Group moderation
// ======================================================

bot.on('message', async (ctx) => {
  try {
    const chatType = ctx.chat?.type;

    if (chatType !== 'group' && chatType !== 'supergroup') {
      return;
    }

    const message = ctx.message;

    // Posts sent automatically from the linked channel must be preserved.
    // Deleting the group's copy removes the Comments button in the channel.
    // Manually forwarded messages, links and member spam stay moderated.
    if (message?.is_automatic_forward === true) {
      return;
    }

    if (!message || !ctx.from) {
      return;
    
    }
    
        
    if (blockOtherBots && ctx.from.is_bot) {
      await moderateViolation(ctx, 'OTHER_BOT', true);
      return;
    }

    // Unauthorized links: DELETE ONLY. No mute, no ban,
    // and no violation counter.
    if (containsUnauthorizedLink(message, ctx)) {
      if (!(await isAdmin(ctx))) {
        await safeDelete(ctx);

        console.log(
          `Moderation: UNAUTHORIZED_LINK_DELETED_ONLY; chat=${ctx.chat?.id}; user=${ctx.from?.id}`
        );
      }

      return;
    }

    
    const isForwarded = Boolean(
      message.forward_origin ||
      message.forward_from ||
      message.forward_from_chat ||
      message.forward_sender_name ||
      message.is_automatic_forward
    );

    const isAdultAd =
      /free\s+(hot\s+)?girls?\s+videos?|18\+\s*only|live\s*cam|no\s*blur|watch\s+all\s+videos|onlyfans|porn|sex\s*videos?|buy\s*followers|crypto\s*signals?|vip\s*signals?/i.test(
        getMessageText(message)
      );

    if (isForwarded || isAdultAd || looksLikeSpam(message)) {
      await moderateViolation(ctx, 'SPAM_OR_FORWARDED');
      return;
}
    

    if (isRepeatedMessage(ctx)) {
      await moderateViolation(ctx, 'REPEATED_MESSAGE', true);
      return;
    }

    if (isFlooding(ctx)) {
      await moderateViolation(ctx, 'FLOOD', true);
    }
  } catch (error) {
    console.error('Moderation error:', error);
  } finally {
    if (Math.random() < 0.02) {
      cleanupMap(floodState, FLOOD_WINDOW_MS * 3);
      cleanupMap(repeatState, REPEAT_WINDOW_MS * 3);
      cleanupMap(violationState, VIOLATION_WINDOW_MS * 2);

      const timestamp = now();

      for (const [key, value] of adminCache.entries()) {
        if (value.expiresAt < timestamp) {
          adminCache.delete(key);
        }
      }
    }
  }
});

// In the Indonesian community, check edits as well as new messages.
// This prevents an unauthorized link being added after a message is sent.
bot.on('edited_message', async (ctx) => {
  try {
    if (!isIndonesiaCommunity(ctx)) return;
    const message = ctx.editedMessage;
    if (!message || !ctx.from || message.is_automatic_forward === true) return;
    if (containsUnauthorizedLink(message, ctx) && !(await isAdmin(ctx))) {
      await ctx.telegram.callApi('deleteMessage', {
        chat_id: ctx.chat.id,
        message_id: message.message_id,
      });
    }
  } catch (error) {
    console.error('Indonesia edited message moderation error:', error);
  }
});

// ======================================================
// Global Telegraf error handler
// ======================================================

bot.catch((error, ctx) => {
  console.error(
    'Telegram bot error:',
    error,
    'update:',
    ctx?.update?.update_id
  );
});

// ======================================================
// Webhook security
// ======================================================

function safeEqualSecret(received, expected) {
  if (!received || !expected) {
    return false;
  }

  // Telegram secret_token is ASCII. Avoid Node Buffer/crypto reliance in
  // the Cloudflare request path while comparing every character.
  if (received.length !== expected.length) {
    return false;
  }

  let mismatch = 0;
  for (let index = 0; index < expected.length; index += 1) {
    mismatch |= received.charCodeAt(index) ^ expected.charCodeAt(index);
  }

  return mismatch === 0;
}

// ======================================================
// Telegram Webhook
// ======================================================

export async function POST(req) {
  let stage = 'configuration';

  try {
    const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET || '';

    // Fail closed: if the server-side secret disappears,
    // the webhook never becomes publicly writable.
    if (!webhookSecret) {
      console.error('Webhook security configuration missing');

      return NextResponse.json(
        { error: 'Service unavailable' },
        { status: 503 }
      );
    }

    const receivedSecret =
      req.headers.get('x-telegram-bot-api-secret-token') || '';

    stage = 'secret_validation';
    if (!safeEqualSecret(receivedSecret, webhookSecret)) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401 }
      );
    }

    stage = 'parse_update';
    const body = await req.json();

    stage = 'telegraf_handle_update';
    await bot.handleUpdate(body);

    return NextResponse.json(
      { message: 'Success' },
      { status: 200 }
    );
  } catch (error) {
    // Never print bot tokens, webhook secrets, or incoming messages.
    // Telegram API URLs can contain the bot token.
    const rawMessage = error instanceof Error ? error.message : String(error);
    const sanitizedMessage = rawMessage
      .replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot[REDACTED]')
      .replaceAll(process.env.BOT_TOKEN || '[missing_token]', '[REDACTED]')
      .replaceAll(process.env.TELEGRAM_WEBHOOK_SECRET || '[missing_secret]', '[REDACTED]');

    console.error(JSON.stringify({
      tag: 'APXN_WEBHOOK_FAILURE',
      stage,
      errorName: error instanceof Error ? error.name : 'UnknownError',
      message: sanitizedMessage,
    }));

    return NextResponse.json(
      { error: 'Failed to process request' },
      { status: 500 }
    );
  }
}

// ======================================================
// Health check
// ======================================================

export async function GET() {
  return NextResponse.json({
    ok: true,
    service: 'Apex Telegram Bot',
    moderation: true,
  });
}



