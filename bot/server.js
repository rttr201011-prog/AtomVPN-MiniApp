import 'node:process';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyInitData } from './auth.js';
import { accountMessage, demoAccount } from './account-card.js';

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
  downloads: Object.fromEntries(['HAPP_ANDROID_URL', 'HAPP_IOS_URL', 'HAPP_MACOS_URL', 'HAPP_WINDOWS_URL', 'HAPP_TV_URL', 'INCY_ANDROID_URL', 'INCY_IOS_URL', 'INCY_MACOS_URL', 'INCY_WINDOWS_URL', 'INCY_TV_URL'].map(key => [key.toLowerCase(), process.env[key] ?? defaultDownloads[key] ?? '']))
};
const authApiUrl = process.env.ATOM_AUTH_API_URL || 'http://127.0.0.1:8092';
const authSecret = process.env.ATOM_BOT_SECRET || '';

async function authApi(path, body) {
  if (!authSecret) throw new Error('ATOM_BOT_SECRET is not configured');
  const response = await fetch(new URL(path, authApiUrl), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Bot-Secret': authSecret },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000)
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'account API unavailable');
  return data;
}

async function linkedAccount(telegramId) {
  const { user } = await authApi('/api/bot/account', { telegram_id: String(telegramId) });
  return user && { accountId: user.id, plan: user.tariff, expiresAt: user.expires_at };
}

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

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(data));
}

const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml' };
const server = createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (req.method !== 'GET') return json(res, 405, { error: 'method_not_allowed' });
    if (path === '/api/public') return json(res, 200, {
      supportUrl: safeHttps(config.supportUrl),
      downloads: Object.fromEntries(Object.entries(config.downloads).map(([key, value]) => [key, safeHttps(value)]))
    });
    if (path === '/api/me') {
      const user = verifyInitData(req.headers['x-telegram-init-data'], config.token);
      if (!user) return json(res, 401, { error: 'telegram_auth_required' });
      const account = await linkedAccount(user.id);
      return json(res, 200, { user, account });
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
  let image;
  try { image = await readFile(resolve(publicRoot, 'account-banner.png')); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return telegram('sendMessage', { chat_id: chatId, text: caption, reply_markup: replyMarkup });
  }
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
        if (command === '/link') {
          if (message.chat.type !== 'private') {
            await telegram('sendMessage', { chat_id: message.chat.id, text: 'Привязку аккаунта выполняй только в личном чате с ботом.' });
            continue;
          }
          const code = message.text.trim().split(/\s+/)[1];
          try {
            if (!code) throw new Error('missing code');
            const result = await authApi('/api/bot/link', { code, telegram_id: String(message.from.id) });
            await telegram('sendMessage', { chat_id: message.chat.id, text: `Аккаунт ${result.user.id} привязан к Telegram.` });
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
            try { account = await linkedAccount(message.from.id); }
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

