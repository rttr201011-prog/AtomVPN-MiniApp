const tg = window.Telegram?.WebApp;
tg?.ready();
tg?.expand();

const accountStatus = document.getElementById('account-status');
if (tg?.initData) {
  fetch('/api/me', { headers: { 'X-Telegram-Init-Data': tg.initData }, cache: 'no-store' })
    .then(response => { if (!response.ok) throw new Error('auth'); return response.json(); })
    .then(({ account }) => {
      accountStatus.textContent = account
        ? `ID: ${account.accountId} · Тариф: ${account.plan}${account.expiresAt ? ` · До: ${account.expiresAt}` : ''}`
        : 'Аккаунт пока не привязан. Получи код в личном кабинете сайта и отправь боту /link КОД.';
    })
    .catch(() => { accountStatus.textContent = 'Не удалось загрузить аккаунт. Открой приложение из бота ещё раз.'; });
} else {
  accountStatus.textContent = 'Открой приложение через Telegram, чтобы увидеть аккаунт.';
}

const downloads = {
  happ: {
    ios: 'https://apps.apple.com/by/app/happ-proxy-utility/id6504287215',
    android: 'https://play.google.com/store/apps/details?id=com.happproxy',
    macos: 'https://apps.apple.com/ru/app/happ-proxy-utility-plus/id6788279553',
    windows: 'https://github.com/Happ-proxy/happ-desktop/releases/latest/download/setup-Happ.x64.exe'
  },
  incy: {
    ios: 'https://apps.apple.com/ru/app/incy/id6756943388',
    android: 'https://play.google.com/store/apps/details?id=llc.itdev.incy'
  }
};
const labels = { ios: 'iPhone / iPad', android: 'Android', macos: 'MacBook', windows: 'Windows', tv: 'Телевизор' };

function openUrl(url) {
  if (url.startsWith('https://t.me/')) {
    if (tg?.openTelegramLink) tg.openTelegramLink(url);
    else window.open(url, '_blank', 'noopener');
  } else if (tg?.openLink) tg.openLink(url);
  else window.open(url, '_blank', 'noopener');
}

for (const [app, platforms] of Object.entries(downloads)) {
  const container = document.getElementById(`${app}-links`);
  for (const [platform, label] of Object.entries(labels)) {
    const url = platforms[platform];
    if (!url) continue;
    const link = document.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = label;
    link.addEventListener('click', event => {
      if (tg) { event.preventDefault(); openUrl(url); }
    });
    container.append(link);
  }
}

const supportLink = document.getElementById('support-link');
document.getElementById('support-title').textContent = 'Нужна помощь?';
document.querySelector('.support p').textContent = 'Напиши нам в чат Telegram. Ответ придёт туда же.';
supportLink.textContent = 'Написать в поддержку в Telegram';
supportLink.href = 'https://t.me/AtoomVPNbot?start=support';
supportLink.removeAttribute('aria-disabled');
supportLink.addEventListener('click', event => {
  if (tg) { event.preventDefault(); openUrl(supportLink.href); }
});

