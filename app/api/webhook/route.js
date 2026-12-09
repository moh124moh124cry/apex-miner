import { handleBadgePayment } from '../../../lib/badge-stars';
import { handleKycStarsPayment } from '../../../lib/kyc-stars';
import { handleAuto7Payment } from '../../../lib/auto7';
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
bot.command('paysupport', (ctx) => ctx.reply('For APXN Stars payment support, contact contact@apxn.network. Never share your Telegram password or wallet recovery phrase.'));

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

// ======================================================
// Multilingual local communities (no external translation API)
// ======================================================
// Group usernames: ApexNetworkIndonesia, ApexNetworkNigeria, etc.
// Optional language override: ApexNetworkIndiaHindi, ApexNetworkIndia_hi,
// or a language tag [hi] in a local group's title. Global group stays English.
// Unknown/unsupported languages fall back to English.
const COMMUNITY_TEXT = Object.freeze({
  "en": [
    "Welcome",
    "Welcome to the Apex Network community",
    "Apex Network Community Rules",
    "No spam or repeated messages.",
    "No unauthorized links or advertisements.",
    "Never share seed phrases or private keys.",
    "Respect members and moderators.",
    "Official admins will never ask for your wallet private key.",
    "Unauthorized links, advertising, and spam are automatically removed.",
    "Use /rules to view the community rules."
  ],
  "id": [
    "Selamat datang",
    "Selamat datang di komunitas resmi Apex Network Indonesia",
    "Peraturan Komunitas Apex Network Indonesia",
    "Dilarang spam atau mengirim pesan berulang.",
    "Dilarang membagikan tautan atau iklan yang tidak resmi.",
    "Jangan pernah membagikan seed phrase atau private key.",
    "Hormati anggota dan moderator.",
    "Admin resmi tidak akan pernah meminta private key dompet Anda.",
    "Tautan tidak resmi, iklan, dan spam akan dihapus secara otomatis.",
    "Gunakan /rules untuk melihat peraturan komunitas."
  ],
  "vi": [
    "Chào mừng",
    "Chào mừng đến với cộng đồng Apex Network",
    "Quy định cộng đồng Apex Network",
    "Không spam hoặc gửi tin nhắn lặp lại.",
    "Không đăng liên kết hoặc quảng cáo trái phép.",
    "Không bao giờ chia sẻ cụm từ khôi phục hoặc khóa riêng tư.",
    "Tôn trọng thành viên và quản trị viên.",
    "Quản trị viên chính thức không bao giờ yêu cầu khóa riêng tư của ví.",
    "Liên kết trái phép, quảng cáo và spam sẽ tự động bị xóa.",
    "Dùng /rules để xem quy định cộng đồng."
  ],
  "hi": [
    "स्वागत है",
    "Apex Network समुदाय में आपका स्वागत है",
    "Apex Network समुदाय के नियम",
    "स्पैम या बार-बार संदेश न भेजें।",
    "अनधिकृत लिंक या विज्ञापन न भेजें।",
    "अपना सीड फ़्रेज़ या निजी कुंजी कभी साझा न करें।",
    "सदस्यों और मॉडरेटर का सम्मान करें।",
    "आधिकारिक एडमिन कभी आपकी वॉलेट की निजी कुंजी नहीं माँगेंगे।",
    "अनधिकृत लिंक, विज्ञापन और स्पैम स्वतः हटाए जाते हैं।",
    "नियम देखने के लिए /rules का उपयोग करें।"
  ],
  "ar": [
    "مرحبًا",
    "مرحبًا بك في مجتمع Apex Network",
    "قوانين مجتمع Apex Network",
    "يُمنع السبام والرسائل المتكررة.",
    "يُمنع نشر الروابط والإعلانات غير المصرح بها.",
    "لا تشارك عبارة الاسترداد أو المفتاح الخاص أبدًا.",
    "احترم الأعضاء والمشرفين.",
    "لن يطلب المشرفون الرسميون مفتاح محفظتك الخاص أبدًا.",
    "تُحذف الروابط غير المصرح بها والإعلانات والرسائل المزعجة تلقائيًا.",
    "استخدم /rules لعرض قوانين المجتمع."
  ],
  "fr": [
    "Bienvenue",
    "Bienvenue dans la communauté Apex Network",
    "Règles de la communauté Apex Network",
    "Pas de spam ni de messages répétitifs.",
    "Pas de liens ni de publicités non autorisés.",
    "Ne partagez jamais votre phrase de récupération ou votre clé privée.",
    "Respectez les membres et les modérateurs.",
    "Les administrateurs officiels ne demanderont jamais la clé privée de votre portefeuille.",
    "Les liens non autorisés, la publicité et le spam sont supprimés automatiquement.",
    "Utilisez /rules pour consulter les règles."
  ],
  "es": [
    "Bienvenido/a",
    "Te damos la bienvenida a la comunidad Apex Network",
    "Reglas de la comunidad Apex Network",
    "No envíes spam ni mensajes repetidos.",
    "No publiques enlaces ni anuncios no autorizados.",
    "Nunca compartas tu frase de recuperación ni tu clave privada.",
    "Respeta a los miembros y moderadores.",
    "Los administradores oficiales nunca pedirán la clave privada de tu cartera.",
    "Los enlaces no autorizados, la publicidad y el spam se eliminan automáticamente.",
    "Usa /rules para consultar las reglas."
  ],
  "pt": [
    "Boas-vindas",
    "Bem-vindo à comunidade Apex Network",
    "Regras da comunidade Apex Network",
    "Não envie spam nem mensagens repetidas.",
    "Não publique links ou anúncios não autorizados.",
    "Nunca compartilhe sua frase de recuperação ou chave privada.",
    "Respeite os membros e moderadores.",
    "Os administradores oficiais nunca pedirão a chave privada da sua carteira.",
    "Links não autorizados, publicidade e spam são removidos automaticamente.",
    "Use /rules para consultar as regras."
  ],
  "ru": [
    "Добро пожаловать",
    "Добро пожаловать в сообщество Apex Network",
    "Правила сообщества Apex Network",
    "Запрещены спам и повторяющиеся сообщения.",
    "Запрещены неразрешённые ссылки и реклама.",
    "Никогда не сообщайте сид-фразу или приватный ключ.",
    "Уважайте участников и модераторов.",
    "Официальные администраторы никогда не запрашивают приватный ключ кошелька.",
    "Неразрешённые ссылки, реклама и спам удаляются автоматически.",
    "Введите /rules для просмотра правил."
  ],
  "uk": [
    "Вітаємо",
    "Ласкаво просимо до спільноти Apex Network",
    "Правила спільноти Apex Network",
    "Не надсилайте спам чи повторювані повідомлення.",
    "Заборонено несанкціоновані посилання та рекламу.",
    "Ніколи не діліться фразою відновлення чи приватним ключем.",
    "Поважайте учасників і модераторів.",
    "Офіційні адміністратори ніколи не запитують приватний ключ гаманця.",
    "Несанкціоновані посилання, реклама та спам видаляються автоматично.",
    "Використовуйте /rules для перегляду правил."
  ],
  "bn": [
    "স্বাগতম",
    "Apex Network কমিউনিটিতে স্বাগতম",
    "Apex Network কমিউনিটির নিয়ম",
    "স্প্যাম বা একই বার্তা বারবার পাঠাবেন না।",
    "অননুমোদিত লিংক বা বিজ্ঞাপন দেবেন না।",
    "সিড ফ্রেজ বা প্রাইভেট কী কখনো শেয়ার করবেন না।",
    "সদস্য ও মডারেটরদের সম্মান করুন।",
    "অফিসিয়াল অ্যাডমিন কখনো আপনার ওয়ালেটের প্রাইভেট কী চাইবেন না।",
    "অননুমোদিত লিংক, বিজ্ঞাপন ও স্প্যাম স্বয়ংক্রিয়ভাবে মুছে ফেলা হয়।",
    "নিয়ম দেখতে /rules ব্যবহার করুন।"
  ],
  "ur": [
    "خوش آمدید",
    "Apex Network کمیونٹی میں خوش آمدید",
    "Apex Network کمیونٹی کے قواعد",
    "اسپام یا بار بار پیغامات نہ بھیجیں۔",
    "غیر مجاز لنکس یا اشتہارات نہ بھیجیں۔",
    "اپنی سیڈ فریز یا نجی کلید کبھی شیئر نہ کریں۔",
    "اراکین اور منتظمین کا احترام کریں۔",
    "سرکاری منتظمین کبھی آپ کے والیٹ کی نجی کلید نہیں مانگیں گے۔",
    "غیر مجاز لنکس، اشتہارات اور اسپام خودکار طور پر حذف ہوتے ہیں۔",
    "قواعد دیکھنے کے لیے /rules استعمال کریں۔"
  ],
  "fa": [
    "خوش آمدید",
    "به جامعه Apex Network خوش آمدید",
    "قوانین جامعه Apex Network",
    "ارسال اسپم و پیام تکراری ممنوع است.",
    "ارسال لینک و تبلیغات غیرمجاز ممنوع است.",
    "هرگز عبارت بازیابی یا کلید خصوصی خود را به اشتراک نگذارید.",
    "به اعضا و مدیران احترام بگذارید.",
    "مدیران رسمی هرگز کلید خصوصی کیف پول شما را درخواست نمی‌کنند.",
    "لینک‌های غیرمجاز، تبلیغات و اسپم به‌طور خودکار حذف می‌شوند.",
    "برای مشاهده قوانین از /rules استفاده کنید."
  ],
  "tr": [
    "Hoş geldiniz",
    "Apex Network topluluğuna hoş geldiniz",
    "Apex Network Topluluk Kuralları",
    "Spam veya tekrarlanan mesajlar göndermeyin.",
    "İzinsiz bağlantı veya reklam paylaşmayın.",
    "Kurtarma ifadenizi veya özel anahtarınızı asla paylaşmayın.",
    "Üyelere ve moderatörlere saygı gösterin.",
    "Resmî yöneticiler cüzdanınızın özel anahtarını asla istemez.",
    "İzinsiz bağlantılar, reklamlar ve spam otomatik olarak silinir.",
    "Kuralları görmek için /rules yazın."
  ],
  "zh": [
    "欢迎",
    "欢迎加入 Apex Network 社区",
    "Apex Network 社区规则",
    "禁止垃圾信息和重复消息。",
    "禁止未经授权的链接或广告。",
    "切勿分享助记词或私钥。",
    "尊重成员和管理员。",
    "官方管理员绝不会索要你的钱包私钥。",
    "未经授权的链接、广告和垃圾信息将自动删除。",
    "使用 /rules 查看社区规则。"
  ],
  "ja": [
    "ようこそ",
    "Apex Network コミュニティへようこそ",
    "Apex Network コミュニティルール",
    "スパムや同じメッセージの連投は禁止です。",
    "無許可のリンクや広告は禁止です。",
    "シードフレーズや秘密鍵は絶対に共有しないでください。",
    "メンバーとモデレーターを尊重してください。",
    "公式管理者がウォレットの秘密鍵を求めることはありません。",
    "無許可のリンク、広告、スパムは自動的に削除されます。",
    "/rules でルールを確認できます。"
  ],
  "ko": [
    "환영합니다",
    "Apex Network 커뮤니티에 오신 것을 환영합니다",
    "Apex Network 커뮤니티 규칙",
    "스팸 또는 반복 메시지를 보내지 마세요.",
    "허가되지 않은 링크나 광고를 게시하지 마세요.",
    "시드 문구나 개인 키를 절대 공유하지 마세요.",
    "회원과 운영자를 존중해 주세요.",
    "공식 관리자는 지갑의 개인 키를 절대 요청하지 않습니다.",
    "허가되지 않은 링크, 광고, 스팸은 자동으로 삭제됩니다.",
    "/rules 명령으로 규칙을 확인하세요."
  ],
  "th": [
    "ยินดีต้อนรับ",
    "ยินดีต้อนรับสู่ชุมชน Apex Network",
    "กฎชุมชน Apex Network",
    "ห้ามส่งสแปมหรือข้อความซ้ำ",
    "ห้ามโพสต์ลิงก์หรือโฆษณาที่ไม่ได้รับอนุญาต",
    "อย่าเปิดเผยวลีกู้คืนหรือคีย์ส่วนตัวเด็ดขาด",
    "เคารพสมาชิกและผู้ดูแล",
    "ผู้ดูแลอย่างเป็นทางการจะไม่ขอคีย์ส่วนตัวของกระเป๋าเงินคุณ",
    "ลิงก์ที่ไม่ได้รับอนุญาต โฆษณา และสแปมจะถูกลบโดยอัตโนมัติ",
    "ใช้ /rules เพื่อดูกฎชุมชน"
  ],
  "ms": [
    "Selamat datang",
    "Selamat datang ke komuniti Apex Network",
    "Peraturan komuniti Apex Network",
    "Jangan hantar spam atau mesej berulang.",
    "Jangan kongsi pautan atau iklan tanpa kebenaran.",
    "Jangan sekali-kali kongsi frasa pemulihan atau kunci peribadi.",
    "Hormati ahli dan moderator.",
    "Admin rasmi tidak akan meminta kunci peribadi dompet anda.",
    "Pautan tanpa kebenaran, iklan dan spam dipadam secara automatik.",
    "Gunakan /rules untuk melihat peraturan."
  ],
  "tl": [
    "Maligayang pagdating",
    "Maligayang pagdating sa komunidad ng Apex Network",
    "Mga panuntunan ng komunidad ng Apex Network",
    "Bawal ang spam at paulit-ulit na mensahe.",
    "Bawal ang hindi awtorisadong link o advertisement.",
    "Huwag ibahagi ang seed phrase o private key.",
    "Igalang ang mga miyembro at moderator.",
    "Hindi kailanman hihingin ng opisyal na admin ang private key ng iyong wallet.",
    "Awtomatikong binubura ang hindi awtorisadong link, advertisement at spam.",
    "Gamitin ang /rules para makita ang mga panuntunan."
  ],
  "de": [
    "Willkommen",
    "Willkommen in der Apex Network Community",
    "Regeln der Apex Network Community",
    "Kein Spam oder wiederholte Nachrichten.",
    "Keine unerlaubten Links oder Werbung.",
    "Teile niemals deine Wiederherstellungsphrase oder deinen privaten Schlüssel.",
    "Respektiere Mitglieder und Moderatoren.",
    "Offizielle Admins fragen niemals nach dem privaten Schlüssel deiner Wallet.",
    "Unerlaubte Links, Werbung und Spam werden automatisch gelöscht.",
    "Mit /rules kannst du die Regeln ansehen."
  ],
  "it": [
    "Benvenuto/a",
    "Benvenuto nella comunità Apex Network",
    "Regole della comunità Apex Network",
    "Niente spam o messaggi ripetuti.",
    "Niente link o pubblicità non autorizzati.",
    "Non condividere mai la frase di recupero o la chiave privata.",
    "Rispetta i membri e i moderatori.",
    "Gli amministratori ufficiali non chiederanno mai la chiave privata del tuo wallet.",
    "Link non autorizzati, pubblicità e spam vengono rimossi automaticamente.",
    "Usa /rules per leggere le regole."
  ],
  "sw": [
    "Karibu",
    "Karibu katika jumuiya ya Apex Network",
    "Sheria za jumuiya ya Apex Network",
    "Usitume spam au ujumbe unaorudiwa.",
    "Usichapishe viungo au matangazo yasiyoidhinishwa.",
    "Usishiriki kamwe maneno ya urejeshaji au ufunguo wa faragha.",
    "Heshimu wanachama na wasimamizi.",
    "Wasimamizi rasmi hawataomba ufunguo wa faragha wa pochi yako.",
    "Viungo visivyoidhinishwa, matangazo na spam huondolewa kiotomatiki.",
    "Tumia /rules kuona sheria."
  ],
  "ha": [
    "Barka da zuwa",
    "Barka da zuwa al’ummar Apex Network",
    "Dokokin al’ummar Apex Network",
    "Kada a aika saƙonnin banza ko maimaita saƙonni.",
    "Kada a aika hanyoyin haɗi ko tallace-tallace marasa izini.",
    "Kada ka taɓa raba kalmomin dawo da walat ko maɓalli na sirri.",
    "A girmama mambobi da masu gudanarwa.",
    "Masu gudanarwa na hukuma ba za su taɓa neman maɓallin sirrin walat ɗinka ba.",
    "Ana share hanyoyin haɗi marasa izini, talla da spam kai tsaye.",
    "Yi amfani da /rules don duba dokoki."
  ],
  "ne": [
    "स्वागत छ",
    "Apex Network समुदायमा स्वागत छ",
    "Apex Network समुदायका नियम",
    "स्प्याम वा दोहोरिएका सन्देश नपठाउनुहोस्।",
    "अनधिकृत लिङ्क वा विज्ञापन नपठाउनुहोस्।",
    "सिड फ्रेज वा निजी कुञ्जी कहिल्यै साझा नगर्नुहोस्।",
    "सदस्य र व्यवस्थापकको सम्मान गर्नुहोस्।",
    "आधिकारिक व्यवस्थापकले तपाईंको वालेटको निजी कुञ्जी कहिल्यै माग्ने छैनन्।",
    "अनधिकृत लिङ्क, विज्ञापन र स्प्याम स्वतः हटाइन्छन्।",
    "नियम हेर्न /rules प्रयोग गर्नुहोस्।"
  ],
  "pl": [
    "Witaj",
    "Witaj w społeczności Apex Network",
    "Zasady społeczności Apex Network",
    "Zakaz spamu i powtarzających się wiadomości.",
    "Zakaz nieautoryzowanych linków i reklam.",
    "Nigdy nie udostępniaj frazy odzyskiwania ani klucza prywatnego.",
    "Szanuj członków i moderatorów.",
    "Oficjalni administratorzy nigdy nie poproszą o klucz prywatny portfela.",
    "Nieautoryzowane linki, reklamy i spam są automatycznie usuwane.",
    "Użyj /rules, aby zobaczyć zasady."
  ],
  "nl": [
    "Welkom",
    "Welkom bij de Apex Network-community",
    "Regels van de Apex Network-community",
    "Geen spam of herhaalde berichten.",
    "Geen ongeautoriseerde links of advertenties.",
    "Deel nooit je herstelzin of privésleutel.",
    "Respecteer leden en moderators.",
    "Officiële beheerders vragen nooit om de privésleutel van je wallet.",
    "Ongeautoriseerde links, reclame en spam worden automatisch verwijderd.",
    "Gebruik /rules om de regels te bekijken."
  ],
  "ro": [
    "Bun venit",
    "Bun venit în comunitatea Apex Network",
    "Regulile comunității Apex Network",
    "Fără spam sau mesaje repetate.",
    "Fără linkuri sau reclame neautorizate.",
    "Nu divulga niciodată fraza de recuperare sau cheia privată.",
    "Respectă membrii și moderatorii.",
    "Administratorii oficiali nu îți vor cere niciodată cheia privată a portofelului.",
    "Linkurile neautorizate, reclamele și spamul sunt eliminate automat.",
    "Folosește /rules pentru a vedea regulile."
  ],
  "el": [
    "Καλώς ήρθες",
    "Καλώς ήρθες στην κοινότητα Apex Network",
    "Κανόνες κοινότητας Apex Network",
    "Απαγορεύονται τα ανεπιθύμητα ή επαναλαμβανόμενα μηνύματα.",
    "Απαγορεύονται μη εγκεκριμένοι σύνδεσμοι και διαφημίσεις.",
    "Μην κοινοποιείς ποτέ τη φράση ανάκτησης ή το ιδιωτικό κλειδί σου.",
    "Σεβάσου τα μέλη και τους συντονιστές.",
    "Οι επίσημοι διαχειριστές δεν θα ζητήσουν ποτέ το ιδιωτικό κλειδί του πορτοφολιού σου.",
    "Μη εγκεκριμένοι σύνδεσμοι, διαφημίσεις και spam διαγράφονται αυτόματα.",
    "Χρησιμοποίησε /rules για να δεις τους κανόνες."
  ],
  "ta": [
    "வரவேற்கிறோம்",
    "Apex Network சமூகத்திற்கு வரவேற்கிறோம்",
    "Apex Network சமூக விதிகள்",
    "ஸ்பேம் அல்லது மீண்டும் மீண்டும் செய்திகளை அனுப்ப வேண்டாம்.",
    "அங்கீகரிக்கப்படாத இணைப்புகள் அல்லது விளம்பரங்களைப் பகிர வேண்டாம்.",
    "மீட்பு சொற்றொடர் அல்லது தனிப்பட்ட விசையை ஒருபோதும் பகிர வேண்டாம்.",
    "உறுப்பினர்களையும் நிர்வாகிகளையும் மதிக்கவும்.",
    "அதிகாரப்பூர்வ நிர்வாகிகள் உங்கள் வாலட்டின் தனிப்பட்ட விசையை ஒருபோதும் கேட்க மாட்டார்கள்.",
    "அங்கீகரிக்கப்படாத இணைப்புகள், விளம்பரங்கள் மற்றும் ஸ்பேம் தானாக நீக்கப்படும்.",
    "விதிகளைக் காண /rules பயன்படுத்தவும்."
  ],
  "my": [
    "ကြိုဆိုပါတယ်",
    "Apex Network အသိုင်းအဝိုင်းမှ ကြိုဆိုပါတယ်",
    "Apex Network အသိုင်းအဝိုင်း စည်းမျဉ်းများ",
    "စပမ်း သို့မဟုတ် ထပ်ခါတလဲလဲ မက်ဆေ့ခ်ျ မပို့ပါနှင့်။",
    "ခွင့်မပြုသော လင့်ခ်များ သို့မဟုတ် ကြော်ငြာများ မတင်ပါနှင့်။",
    "Seed phrase သို့မဟုတ် private key ကို ဘယ်တော့မှ မမျှဝေပါနှင့်။",
    "အဖွဲ့ဝင်များနှင့် စီမံသူများကို လေးစားပါ။",
    "တရားဝင် စီမံသူများက သင့် wallet private key ကို ဘယ်တော့မှ မတောင်းပါ။",
    "ခွင့်မပြုသော လင့်ခ်များ၊ ကြော်ငြာများနှင့် စပမ်းများကို အလိုအလျောက် ဖျက်ပါသည်။",
    "စည်းမျဉ်းများကြည့်ရန် /rules ကို အသုံးပြုပါ။"
  ],
  "km": [
    "សូមស្វាគមន៍",
    "សូមស្វាគមន៍មកកាន់សហគមន៍ Apex Network",
    "ច្បាប់សហគមន៍ Apex Network",
    "កុំផ្ញើសារឥតបានការឬសារដដែលៗ។",
    "កុំចែករំលែកតំណឬការផ្សាយពាណិជ្ជកម្មដែលគ្មានការអនុញ្ញាត។",
    "កុំចែករំលែក seed phrase ឬ private key របស់អ្នក។",
    "គោរពសមាជិកនិងអ្នកគ្រប់គ្រង។",
    "អ្នកគ្រប់គ្រងផ្លូវការនឹងមិនស្នើសុំ private key នៃកាបូបរបស់អ្នកឡើយ។",
    "តំណដែលគ្មានការអនុញ្ញាត ការផ្សាយពាណិជ្ជកម្ម និងសារឥតបានការត្រូវបានលុបដោយស្វ័យប្រវត្តិ។",
    "ប្រើ /rules ដើម្បីមើលច្បាប់។"
  ]
});
const COMMUNITY_COUNTRIES = Object.freeze({
  "global": "en",
  "official": "en",
  "group": "en",
  "international": "en",
  "world": "en",
  "nigeria": "en",
  "ghana": "en",
  "southafrica": "en",
  "liberia": "en",
  "sierraleone": "en",
  "gambia": "en",
  "uganda": "en",
  "zambia": "en",
  "zimbabwe": "en",
  "botswana": "en",
  "namibia": "en",
  "malawi": "en",
  "lesotho": "en",
  "eswatini": "en",
  "usa": "en",
  "unitedstates": "en",
  "uk": "en",
  "unitedkingdom": "en",
  "canada": "en",
  "australia": "en",
  "newzealand": "en",
  "ireland": "en",
  "singapore": "en",
  "jamaica": "en",
  "trinidadandtobago": "en",
  "guyana": "en",
  "barbados": "en",
  "fiji": "en",
  "indonesia": "id",
  "indonesian": "id",
  "vietnam": "vi",
  "vietnamese": "vi",
  "india": "hi",
  "indian": "hi",
  "bharat": "hi",
  "hindi": "hi",
  "arab": "ar",
  "arabic": "ar",
  "algeria": "ar",
  "egypt": "ar",
  "morocco": "ar",
  "tunisia": "ar",
  "libya": "ar",
  "mauritania": "ar",
  "sudan": "ar",
  "saudiarabia": "ar",
  "ksa": "ar",
  "uae": "ar",
  "unitedarabemirates": "ar",
  "oman": "ar",
  "qatar": "ar",
  "kuwait": "ar",
  "bahrain": "ar",
  "iraq": "ar",
  "jordan": "ar",
  "palestine": "ar",
  "syria": "ar",
  "lebanon": "ar",
  "yemen": "ar",
  "france": "fr",
  "francophone": "fr",
  "senegal": "fr",
  "ivorycoast": "fr",
  "cotedivoire": "fr",
  "cameroun": "fr",
  "cameroon": "fr",
  "benin": "fr",
  "togo": "fr",
  "burkinafaso": "fr",
  "mali": "fr",
  "niger": "fr",
  "guinea": "fr",
  "gabon": "fr",
  "congo": "fr",
  "drcongo": "fr",
  "chad": "fr",
  "centralafricanrepublic": "fr",
  "djibouti": "fr",
  "madagascar": "fr",
  "haiti": "fr",
  "monaco": "fr",
  "spain": "es",
  "mexico": "es",
  "colombia": "es",
  "argentina": "es",
  "peru": "es",
  "chile": "es",
  "ecuador": "es",
  "venezuela": "es",
  "bolivia": "es",
  "paraguay": "es",
  "uruguay": "es",
  "guatemala": "es",
  "honduras": "es",
  "elsalvador": "es",
  "nicaragua": "es",
  "costarica": "es",
  "panama": "es",
  "cuba": "es",
  "dominicanrepublic": "es",
  "puertorico": "es",
  "equatorialguinea": "es",
  "latam": "es",
  "latinamerica": "es",
  "brazil": "pt",
  "brasil": "pt",
  "portugal": "pt",
  "angola": "pt",
  "mozambique": "pt",
  "caboverde": "pt",
  "capeverde": "pt",
  "guineabissau": "pt",
  "saotomeandprincipe": "pt",
  "russia": "ru",
  "russian": "ru",
  "ukraine": "uk",
  "bangladesh": "bn",
  "bengali": "bn",
  "pakistan": "ur",
  "iran": "fa",
  "afghanistan": "fa",
  "persian": "fa",
  "turkey": "tr",
  "turkiye": "tr",
  "china": "zh",
  "chinese": "zh",
  "taiwan": "zh",
  "japan": "ja",
  "korea": "ko",
  "southkorea": "ko",
  "thailand": "th",
  "malaysia": "ms",
  "brunei": "ms",
  "philippines": "tl",
  "filipino": "tl",
  "tagalog": "tl",
  "germany": "de",
  "austria": "de",
  "italy": "it",
  "kenya": "sw",
  "tanzania": "sw",
  "swahili": "sw",
  "hausa": "ha",
  "nepal": "ne",
  "poland": "pl",
  "netherlands": "nl",
  "holland": "nl",
  "suriname": "nl",
  "romania": "ro",
  "moldova": "ro",
  "greece": "el",
  "cyprus": "el",
  "tamil": "ta",
  "myanmar": "my",
  "burma": "my",
  "cambodia": "km"
});

function knownLanguage(value) {
  const code = String(value || '').toLowerCase().replace(/_/g, '-').split('-')[0];
  const normalized = ({ in: 'id', fil: 'tl' })[code] || code;
  return Object.hasOwn(COMMUNITY_TEXT, normalized) ? normalized : null;
}

function compactCommunityName(value) {
  return String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]/g, '');
}

function communityInfo(ctx) {
  const chat = ctx?.chat;
  if (!['group', 'supergroup'].includes(chat?.type)) return { local: false, language: 'en' };
  const username = String(chat.username || '').toLowerCase();
  // Keep the original official global discussion group in English.
  if (['apexminergroup', 'apexnetworkofficial', 'apexnetworkgroup'].includes(username)) {
    return { local: false, language: 'en' };
  }
  const title = String(chat.title || '');
  const name = compactCommunityName(username || title);
  if (!name.startsWith('apexnetwork')) return { local: false, language: 'en' };
  let suffix = name.slice('apexnetwork'.length).replace(/(?:apxn|community|official|group)+$/g, '');
  if (!suffix || ['global', 'international', 'world', 'official', 'group'].includes(suffix)) {
    return { local: false, language: 'en' };
  }
  // The owner can select a specific supported language without editing code.
  const tagged = title.match(/\[([a-z]{2,3}(?:[-_][a-z]{2})?)\]/i);
  const explicit = knownLanguage(username.match(/_([a-z]{2,3})$/i)?.[1]) || knownLanguage(tagged?.[1]);
  const country = Object.hasOwn(COMMUNITY_COUNTRIES, suffix) ? COMMUNITY_COUNTRIES[suffix] : null;
  const direct = knownLanguage(suffix);
  // Language names and country+language variants, e.g. IndiaHindi.
  const named = Object.keys(COMMUNITY_COUNTRIES).sort((a,b)=>b.length-a.length)
    .find(alias => suffix.endsWith(alias) && Object.hasOwn(COMMUNITY_COUNTRIES, suffix.slice(0, -alias.length)));
  return { local: true, language: explicit || country || direct || (named && COMMUNITY_COUNTRIES[named]) || 'en' };
}

const communityOfficialLinkRules = [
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
].map(createAllowedPrefixRule).filter(Boolean);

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

// Bot usernames are clickable Telegram destinations, even without t.me.
// Keep this separate from extractUrls so welcome-name moderation is unchanged.
function containsUnauthorizedBotMention(message) {
  const officialBot = 'apxminerbot';
  const isUnauthorizedBotHandle = (handle) => {
    const username = String(handle || '').replace(/^@/, '').toLowerCase();
    return /^[a-z0-9_]{5,32}$/.test(username) &&
      username.endsWith('bot') && username !== officialBot;
  };

  const sources = [
    { text: message?.text || '', entities: message?.entities || [] },
    { text: message?.caption || '', entities: message?.caption_entities || [] },
  ];

  for (const { text, entities } of sources) {
    for (const entity of entities) {
      if (entity.type === 'mention' &&
          Number.isInteger(entity.offset) && Number.isInteger(entity.length) &&
          isUnauthorizedBotHandle(text.slice(entity.offset, entity.offset + entity.length))) {
        return true;
      }
      if (entity.type === 'text_mention' && entity.user?.is_bot === true &&
          String(entity.user.username || '').toLowerCase() !== officialBot) {
        return true;
      }
    }

    // Fallback for plain text without Telegram mention metadata.
    // Avoid matching email addresses and URL path segments.
    const handles = /(?:^|[\s([{<"'“‘:;,!?])@([A-Za-z0-9_]{5,32})(?![A-Za-z0-9_])/gu;
    for (const match of text.matchAll(handles)) {
      if (isUnauthorizedBotHandle(match[1])) return true;
    }
  }
  return false;
}

function containsUnauthorizedLink(message, ctx) {
  if (containsUnauthorizedBotMention(message)) return true;
  const urls = extractUrls(message);

  if (urls.length === 0) return false;

  // Keep the main group's original configuration; local groups use the
  // official list and their own current public group link (if any).
  if (communityInfo(ctx).local) {
    const username = String(ctx?.chat?.username || '');
    const ownRule = /^[A-Za-z0-9_]{5,32}$/.test(username)
      ? createAllowedPrefixRule('https://t.me/' + username) : null;
    return urls.some(url => !communityOfficialLinkRules.some(rule => matchesAllowedPrefix(url, rule)) &&
      !(ownRule && matchesAllowedPrefix(url, ownRule)));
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
    const locale = communityInfo(ctx).language;
    // /rules hi (etc.) provides an optional one-off translation in any group.
    const requested = knownLanguage(String(ctx.message?.text || '').trim().split(/\s+/)[1]);
    const t = COMMUNITY_TEXT[requested || locale];
    await ctx.reply('📌 ' + t[2] + '\n\n' +
      t.slice(3, 8).map((rule, index) => `${index + 1}. ${rule}`).join('\n'));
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

    const { language } = communityInfo(ctx);
    const t = COMMUNITY_TEXT[language];
    const joining = language === 'id' ? ' dan ' : language === 'en' ? ' and ' : ', ';
    const comma = language === 'en' ? ' ' : ', ';
    const flag = language === 'id' ? ' 🇮🇩' : '';
    const respect = language === 'en' ? 'Please respect the community rules.' :
      language === 'id' ? 'Mohon patuhi peraturan komunitas.' : t[6];
    await ctx.reply(
      '👋 ' + t[0] + comma + names.join(joining) + '!\n\n' +
      t[1] + flag + ' 🚀\n' + respect + '\n\n' +
      '🔒 ' + t[5] + '\n' +
      '📌 ' + t[8] + '\n\n' + t[9],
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

// In the main group and every local community, check edits too.
// This prevents an unauthorized link being added after a message is sent.
bot.on('edited_message', async (ctx) => {
  try {
    if (!['group', 'supergroup'].includes(ctx.chat?.type)) return;
    const message = ctx.editedMessage;
    if (!message || !ctx.from || message.is_automatic_forward === true) return;
    if (containsUnauthorizedLink(message, ctx) && !(await isAdmin(ctx))) {
      await ctx.telegram.callApi('deleteMessage', {
        chat_id: ctx.chat.id,
        message_id: message.message_id,
      });
    }
  } catch (error) {
    console.error('Group edited message moderation error:', error);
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
    if (!(await handleKycStarsPayment(body, bot.telegram)) && !(await handleBadgePayment(body, bot.telegram)) && !(await handleAuto7Payment(body, bot.telegram))) await bot.handleUpdate(body);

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



