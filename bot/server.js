import 'node:process';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyInitData } from './auth.js';
import { accountMessage, demoAccount } from './account-card.js';
import { openStore } from './store.js';

const root = fileURLToPath(new URL('.', import.meta.url));
const publicRoot = resolve(root, 'public');
const defaultDownloads = {
  HAPP_ANDROID_URL: 'https://play.google.com/store/apps/details?id=com.happproxy',
  HAPP_IOS_URL: 'https://apps.apple.com/by/app/happ-proxy-utility/id6504287215',
  HAPP_MACOS_URL: 'https://apps.apple.com/ru/app/happ-proxy-utility-plus/id6788279553',
  HAPP_WINDOWS_URL: 'https://github.com/Happ-proxy/happ-desktop/releases/latest/download/setup-Happ.x64.exe',
  INCY_ANDROID_URL: 'https://play.google.com/store/apps/details?id=llc.itdev.incy',
  INCY_IOS_URL: 'https://apps.apple.com/ru/app/incy/id6756943388'
};

// Node не читает .env автоматически. Без библиотек загружаем простой KEY=VALUE.
try {
  const env = await readFile(resolve(root, '.env'), 'utf8');
  for (const line of env.split(/\r?\n/)) {
    const match = line.match(/^([A-Z][A-Z0-9_]*)=(.*)$/);
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^(["'])(.*)\1$/, '$2');
  }
} catch (error) { if (error.code !== 'ENOENT') throw error; }

const config = {
  token: process.env.BOT_TOKEN || '',
  botUsername: process.env.BOT_USERNAME || 'AtoomVPNbot',
  appUrl: process.env.APP_URL || '',
  publicSiteUrl: process.env.PUBLIC_SITE_URL || process.env.APP_URL || '',
  supportUrl: process.env.SUPPORT_URL || `https://t.me/${process.env.BOT_USERNAME || 'AtoomVPNbot'}?start=support`,
  supportChatId: String(process.env.SUPPORT_CHAT_ID || ''),
  downloads: Object.fromEntries(['HAPP_ANDROID_URL', 'HAPP_IOS_URL', 'HAPP_MACOS_URL', 'HAPP_WINDOWS_URL', 'HAPP_TV_URL', 'INCY_ANDROID_URL', 'INCY_IOS_URL', 'INCY_MACOS_URL', 'INCY_WINDOWS_URL', 'INCY_TV_URL'].map(key => [key.toLowerCase(), process.env[key] ?? defaultDownloads[key] ?? ''])),
  subscriptionsFile: resolve(root, process.env.SUBSCRIPTIONS_FILE || './subscriptions.json'),
  accountsFile: resolve(root, process.env.ACCOUNTS_FILE || './accounts.json')
};
const store = openStore(resolve(root, process.env.DB_PATH || './data/atomvpn.sqlite'));

function safeHttps(value) {
  try { const url = new URL(value); return url.protocol === 'https:' ? url.href : ''; }
  catch { return ''; }
}

function publicPageUrl(file) {
  const siteUrl = safeHttps(config.publicSiteUrl);
  if (!siteUrl) return '';
  const route = { 'privacy.html': 'privacy', 'terms.html': 'terms', 'tariffs.html': 'pricing' }[file];
  if (!route) return '';
  const url = new URL(siteUrl);
  url.hash = '/' + route;
  return url.href;
}

function documentButtons() {
  const privacy = publicPageUrl('privacy.html');
  if (!privacy) return [];
  return [
    [{ text: 'Политика конфиденциальности', url: privacy }],
    [{ text: 'Пользовательское соглашение', url: publicPageUrl('terms.html') }],
    [{ text: 'Тарифы и цены', url: publicPageUrl('tariffs.html') }]
  ];
}

async function subscriptionFor(userId) {
  try {
    const data = JSON.parse(await readFile(config.subscriptionsFile, 'utf8'));
    const record = data[String(userId)];
    if (!record || !safeHttps(record.url)) return null;
    return {
      url: safeHttps(record.url),
      expiresAt: typeof record.expiresAt === 'string' ? record.expiresAt : null,
      trafficUsedBytes: Number.isFinite(record.trafficUsedBytes) ? Math.max(0, record.trafficUsedBytes) : null,
      trafficLimitBytes: Number.isFinite(record.trafficLimitBytes) ? Math.max(0, record.trafficLimitBytes) : null
    };
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    console.error('Ошибка чтения подписок:', error.message);
    throw error;
  }
}

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(data));
}

const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml' };
const cookieName = 'atomvpn_session';
function sessionToken(req) {
  return (req.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith(cookieName + '='))?.slice(cookieName.length + 1) || '';
}
function issueSession(res, account) {
  const token = store.createSession(account.id);
  res.setHeader('Set-Cookie', `${cookieName}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=2592000`);
}
async function bodyJson(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 8192) throw new Error('body_too_large');
  }
  return JSON.parse(raw);
}
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return false;
  const expected = process.env.PUBLIC_ORIGIN || `${req.socket.encrypted ? 'https' : 'http'}://${req.headers.host}`;
  return origin === expected;
}
const server = createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (req.method === 'POST' && path.startsWith('/api/')) {
      if (!sameOrigin(req)) return json(res, 403, { error: 'origin_required' });
      if (path === '/api/register' || path === '/api/login') {
        const body = await bodyJson(req);
        try {
          const account = path === '/api/register' ? store.register(body) : store.login(body.email, body.password);
          if (!account) return json(res, 401, { error: 'invalid_credentials' });
          issueSession(res, account);
          return json(res, 200, { account });
        } catch (error) {
          if (error.code === 'ERR_SQLITE_CONSTRAINT_UNIQUE') return json(res, 409, { error: 'email_exists' });
          if (['invalid_account','invalid_password'].includes(error.message)) return json(res, 400, { error: error.message });
          throw error;
        }
      }
      if (path === '/api/logout') {
        store.removeSession(sessionToken(req));
        res.setHeader('Set-Cookie', `${cookieName}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`);
        return json(res, 200, { ok: true });
      }
      if (path === '/api/link-telegram') {
        const account = store.session(sessionToken(req));
        if (!account) return json(res, 401, { error: 'login_required' });
        const user = verifyInitData((await bodyJson(req)).initData, config.token);
        if (!user) return json(res, 401, { error: 'telegram_auth_required' });
        try { return json(res, 200, { account: store.linkTelegram(account.id, user.id) }); }
        catch (error) { return json(res, 409, { error: error.message }); }
      }
      if (path === '/api/link-code') {
        const account = store.session(sessionToken(req));
        if (!account) return json(res, 401, { error: 'login_required' });
        try { return json(res, 200, { code: store.issueLinkCode(account.id), expiresIn: 600 }); }
        catch (error) { return json(res, 409, { error: error.message }); }
      }
      if (path === '/api/profile') {
        const account = store.session(sessionToken(req));
        if (!account) return json(res, 401, { error: 'login_required' });
        try { return json(res, 200, { account: store.rename(account.id, (await bodyJson(req)).login) }); }
        catch (error) { return json(res, 400, { error: error.message }); }
      }
      return json(res, 404, { error: 'not_found' });
    }
    if (req.method !== 'GET') return json(res, 405, { error: 'method_not_allowed' });
    if (path === '/api/public') return json(res, 200, {
      supportUrl: safeHttps(config.supportUrl),
      downloads: Object.fromEntries(Object.entries(config.downloads).map(([key, value]) => [key, safeHttps(value)]))
    });
    if (path === '/api/me') {
      const user = verifyInitData(req.headers['x-telegram-init-data'], config.token);
      const account = user ? store.telegramAccount(user.id, user.firstName) : store.session(sessionToken(req));
      if (!account) return json(res, 401, { error: 'login_required' });
      return json(res, 200, { account, subscription: account.telegramId ? await subscriptionFor(account.telegramId) : null });
    }
    const requested = resolve(publicRoot, `.${decodeURIComponent(path === '/' ? '/index.html' : path)}`);
    if (!requested.startsWith(publicRoot + sep)) return json(res, 404, { error: 'not_found' });
    const type = mime[extname(requested)];
    if (!type) return json(res, 404, { error: 'not_found' });
    try {
      const file = await readFile(requested);
      res.writeHead(200, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'self'; script-src 'self' https://telegram.org; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'" });
      res.end(file);
    } catch (error) {
      if (error.code === 'ENOENT') return json(res, 404, { error: 'not_found' });
      throw error;
    }
  } catch (error) {
    console.error(error);
    json(res, 500, { error: 'server_error' });
  }
});

async function telegram(method, body) {
  const response = await fetch(`https://api.telegram.org/bot${config.token}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(35000)
  });
  const result = await response.json();
  if (!result.ok) throw new Error(`Telegram ${method}: ${result.description}`);
  return result.result;
}

async function sendAccountCard(chatId, caption, replyMarkup) {
  const image = await readFile(resolve(publicRoot, 'account-banner.png'));
  const form = new FormData();
  form.set('chat_id', String(chatId));
  form.set('caption', caption);
  if (replyMarkup) form.set('reply_markup', JSON.stringify(replyMarkup));
  form.set('photo', new Blob([image], { type: 'image/png' }), 'account-banner.png');

  const response = await fetch(`https://api.telegram.org/bot${config.token}/sendPhoto`, {
    method: 'POST', body: form, signal: AbortSignal.timeout(35000)
  });
  const result = await response.json();
  if (!result.ok) throw new Error(`Telegram sendPhoto: ${result.description}`);
  return result.result;
}

async function botLoop() {
  let offset = 0;
  let replyTarget = null;
  if (safeHttps(config.appUrl)) {
    try {
      await telegram('setChatMenuButton', {
        menu_button: { type: 'web_app', text: 'Открыть AtomVPN', web_app: { url: config.appUrl } }
      });
    } catch (error) { console.error(error.message); }
  }

  while (true) {
    try {
      const updates = await telegram('getUpdates', {
        offset, timeout: 25, allowed_updates: ['message', 'callback_query']
      });
      for (const update of updates) {
        offset = update.update_id + 1;
        if (update.callback_query) {
          const query = update.callback_query;
          const target = query.data?.match(/^reply:(\d+)$/)?.[1];
          const admin = config.supportChatId &&
            String(query.from.id) === config.supportChatId &&
            String(query.message?.chat.id) === config.supportChatId;
          if (target && admin) {
            replyTarget = target;
            await telegram('answerCallbackQuery', { callback_query_id: query.id, text: 'Напиши ответ следующим сообщением' });
            await telegram('sendMessage', {
              chat_id: config.supportChatId,
              text: 'Ответ для пользователя ' + target + '. Напиши следующим сообщением или отправь /cancel.'
            });
          } else {
            await telegram('answerCallbackQuery', {
              callback_query_id: query.id, text: 'Кнопка доступна только оператору.', show_alert: true
            });
          }
          continue;
        }

        const message = update.message;
        if (!message || message.chat.type !== 'private' || !message.text) continue;
        const admin = config.supportChatId && String(message.chat.id) === config.supportChatId;

        if (admin && message.text === '/cancel' && replyTarget) {
          replyTarget = null;
          await telegram('sendMessage', { chat_id: message.chat.id, text: 'Ответ отменён.' });
          continue;
        }

        const repliedTicketId = admin && message.reply_to_message?.from?.is_bot
          ? message.reply_to_message.text?.match(/\(ID (\d+)\):/)?.[1]
          : null;
        if (admin && !message.text.startsWith('/')) {
          const target = repliedTicketId || replyTarget;
          if (!target) continue;
          try {
            await telegram('sendMessage', {
              chat_id: target, text: 'Ответ поддержки AtomVPN:\n' + message.text.slice(0, 3000)
            });
            if (!repliedTicketId) replyTarget = null;
            await telegram('sendMessage', { chat_id: message.chat.id, text: 'Ответ отправлен.' });
          } catch (error) {
            console.error('Ответ поддержки:', error.message);
            await telegram('sendMessage', { chat_id: message.chat.id, text: 'Не удалось отправить ответ. Проверь ID.' });
          }
          continue;
        }
        if (admin && message.text === '/reply') {
          await telegram('sendMessage', {
            chat_id: message.chat.id, text: 'Ответь на сообщение с заявкой или отправь /reply ID текст.'
          });
          continue;
        }
        if (admin && message.text.startsWith('/reply ')) {
          const reply = message.text.match(/^\/reply\s+(\d+)\s+([\s\S]{1,3000})$/);
          if (!reply) {
            await telegram('sendMessage', { chat_id: message.chat.id, text: 'Формат: /reply ID сообщение' });
            continue;
          }
          try {
            await telegram('sendMessage', { chat_id: reply[1], text: 'Ответ поддержки AtomVPN:\n' + reply[2] });
            await telegram('sendMessage', { chat_id: message.chat.id, text: 'Ответ отправлен.' });
          } catch (error) {
            console.error('Ответ поддержки:', error.message);
            await telegram('sendMessage', { chat_id: message.chat.id, text: 'Не удалось отправить ответ. Проверь ID.' });
          }
          continue;
        }

        if (!message.text.startsWith('/')) {
          if (!config.supportChatId) {
            await telegram('sendMessage', { chat_id: message.chat.id, text: 'Поддержка пока не настроена.' });
            continue;
          }
          try {
            await telegram('sendMessage', {
              chat_id: config.supportChatId,
              text: 'Заявка AtomVPN от ' + (message.from.first_name || 'пользователя') +
                ' (ID ' + message.from.id + '):\n\n' + message.text.slice(0, 3000),
              reply_markup: { inline_keyboard: [[{
                text: 'Ответить', callback_data: 'reply:' + message.from.id
              }]] }
            });
            await telegram('sendMessage', {
              chat_id: message.chat.id, text: 'Сообщение передано поддержке. Ответ придёт сюда.'
            });
          } catch (error) {
            console.error('Поддержка:', error.message);
            await telegram('sendMessage', {
              chat_id: message.chat.id, text: 'Не удалось доставить сообщение. Попробуй позже.'
            });
          }
          continue;
        }

        const command = message.text.split(/\s/)[0].split('@')[0];
        if (command === '/link' && message.chat.type === 'private') {
          try {
            const code = message.text.trim().split(/\s+/)[1];
            const linked = store.redeemLinkCode(code, message.from.id);
            await telegram('sendMessage', { chat_id: message.chat.id, text: `Аккаунт ${linked.accountId} привязан. Данные сайта и бота теперь относятся к одному ID.` });
          } catch {
            await telegram('sendMessage', { chat_id: message.chat.id, text: 'Не удалось привязать аккаунт. Проверь код и срок его действия. Если аккаунт уже привязан, обратись в поддержку.' });
          }
          continue;
        }
        if (['/start', '/app', '/account', '/preview'].includes(command)
            && !(command === '/start' && message.text.includes('support'))) {
          if (command === '/preview' && !admin) continue;
          const demo = command === '/preview';
          let account = demo ? demoAccount : null;
          if (!demo) {
            try { account = store.telegramAccount(message.from.id, message.from.first_name); }
            catch (error) { console.error('Чтение аккаунта:', error.message); }
          }
          const buttons = [];
          const appUrl = safeHttps(config.appUrl);
          const supportUrl = safeHttps(config.supportUrl);
          if (appUrl) buttons.push([{ text: 'Открыть мини-приложение', web_app: { url: appUrl } }]);
          if (supportUrl) buttons.push([{ text: 'Написать в поддержку', url: supportUrl }]);
          buttons.push(...documentButtons());
          await sendAccountCard(message.chat.id, accountMessage(message.from.id, account, { demo }),
            buttons.length ? { inline_keyboard: buttons } : undefined);
          continue;
        }

        const keyboard = safeHttps(config.appUrl)
          ? { inline_keyboard: [[{ text: 'Открыть AtomVPN', web_app: { url: config.appUrl } }]] }
          : undefined;
        if (command === '/docs') {
          const buttons = documentButtons();
          await telegram('sendMessage', {
            chat_id: message.chat.id,
            text: buttons.length ? 'Документы и тарифы AtomVPN:' : 'Ссылки на документы пока не настроены.',
            reply_markup: buttons.length ? { inline_keyboard: buttons } : undefined
          });
          continue;
        }
        let reply;
        if (command === '/config') reply = 'Ссылка на конфигурацию пока не подключена.';
        else if (command === '/id') reply = 'Твой Telegram ID: ' + message.from.id;
        else if (command === '/support' || (command === '/start' && message.text.includes('support')))
          reply = config.supportChatId
            ? 'Напиши свой вопрос следующим сообщением. Ответ поддержки придёт в этот чат.'
            : 'Поддержка пока не настроена.';
        else if (['/start', '/app', '/help'].includes(command))
          reply = 'Напиши /support и свой вопрос следующим сообщением. Для приложения нажми кнопку ниже.';
        else continue;
        await telegram('sendMessage', { chat_id: message.chat.id, text: reply, reply_markup: keyboard });
      }
    } catch (error) {
      console.error('Бот:', error.message);
      await new Promise(resolve => setTimeout(resolve, 3000));
    }
  }
}

const port = Number(process.env.PORT || 3000);
server.listen(port, () => console.log(`AtomVPN Mini App: http://localhost:${port}`));
if (config.token) botLoop();
else console.log('Бот выключен: укажи BOT_TOKEN в .env');
