# AtomVPN Telegram bot

This is the bot source recovered from the local project. It uses the existing
Python auth API and SQLite account store; the website is the production mini
app URL. No bot token, server secret, account JSON, subscription JSON, or live
database belongs in this repository.

Requires Node.js 20 or newer. Run `npm test` locally. At deployment, configure
`BOT_TOKEN`, `BOT_USERNAME`, `APP_URL`, `ATOM_AUTH_API_URL` (normally
`http://127.0.0.1:8092`), and `ATOM_BOT_SECRET` in the service environment.
`ATOM_BOT_SECRET` must match the value configured for the Python auth service.
The Python auth service also needs `ATOM_TG_BOT_TOKEN` for mini app login.

The `/link CODE` command works only in a private chat. The bot gets account
details through `/api/bot/account`; it no longer reads user subscription JSON
for account cards. Do not deploy independently from the companion auth and
site changes in the private AtomVPN repository.

