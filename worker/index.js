import handler from 'vinext/server/fetch-handler';
import { handleChannelRelay } from './channel-relay.js';
export { APXNChannelRelay } from './channel-relay.js';
import { photoMiddleware } from './apxn-photo.js';
import { processTelegramNotifications } from '../lib/telegram-notifications.js';

// Dedicated public PNG download; do not change the original logo URL.
async function downloadAPXNLogo(request, env) {
  const headers = new Headers({
    'Access-Control-Allow-Origin': 'https://web.telegram.org',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Expose-Headers': 'Content-Disposition, Content-Length',
  });
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    headers.set('Allow', 'GET, HEAD, OPTIONS');
    return new Response('Method not allowed', { status: 405, headers });
  }
  try {
    const url = new URL('/logo2.png', request.url);
    const asset = await env.ASSETS.fetch(new Request(url, { method: request.method }));
    if (!asset.ok || !/^image\/png(?:;|$)/i.test(asset.headers.get('Content-Type') || '')) {
      return new Response('Logo unavailable', { status: 503, headers });
    }
    headers.set('Content-Type', 'image/png');
    headers.set('Content-Disposition', 'attachment; filename="APXN-logo.png"');
    headers.set('Cache-Control', 'public, max-age=300');
    headers.set('X-Content-Type-Options', 'nosniff');
    const size = asset.headers.get('Content-Length');
    if (size !== null) headers.set('Content-Length', size);
    return new Response(request.method === 'HEAD' ? null : asset.body, { status: 200, headers });
  } catch {
    return new Response('Logo temporarily unavailable', { status: 503, headers });
  }
}

export default {
  async fetch(request, env, ctx) {
    const relay = await handleChannelRelay(request, env);
    if (relay) return relay;
    if (new URL(request.url).pathname === '/api/apxn-logo-download') {
      return downloadAPXNLogo(request, env);
    }
    return photoMiddleware(request, env, ctx, handler);
  },

  async scheduled() {
    await processTelegramNotifications();
  },
};
