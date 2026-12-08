import { readFileSync, existsSync } from 'node:fs';
import { backup } from 'node:sqlite';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openStore, hashPassword } from './store.js';

const args = process.argv.slice(2);
const option = name => args[args.indexOf(name) + 1];
const source = option('--source');
const kind = option('--kind');
const apply = args.includes('--apply');
if (!source || !['bot', 'site'].includes(kind)) {
  console.error('Usage: node import-legacy.js --kind bot|site --source FILE --db FILE [--apply]');
  process.exit(2);
}
const dbPath = resolve(option('--db') || './data/atomvpn.sqlite');
const input = JSON.parse(readFileSync(resolve(source), 'utf8'));
const sourceRecords = kind === 'bot' ? Object.entries(input) : (Array.isArray(input) ? input : input.accounts);
if (!Array.isArray(sourceRecords)) throw new Error('Invalid source format');
const records = kind === 'bot' ? sourceRecords.map(([key, value]) => ({ key, value }))
  : sourceRecords.map((value, i) => ({ key: String(i), value }));
const store = openStore(dbPath);
const db = store.db;
const report = { total: records.length, imported: 0, skipped: 0, conflicts: [] };
const selectLog = db.prepare('SELECT 1 FROM migration_log WHERE source=? AND source_id=?');
const byEmail = db.prepare('SELECT id FROM accounts WHERE email=?');
const byTelegram = db.prepare('SELECT id FROM accounts WHERE telegram_id=?');
const insert = db.prepare('INSERT INTO accounts (id,legacy_account_id,telegram_id,email,login,password_hash,role,plan,next_payment_at,balance_rub) VALUES (?,?,?,?,?,?,?,?,?,?)');
const log = db.prepare('INSERT INTO migration_log (source,source_id,account_id) VALUES (?,?,?)');
const sourceName = `${kind}:${resolve(source)}`;
const prepared = [];
for (const { key, value } of records) {
  if (!value || typeof value !== 'object') { report.conflicts.push({ key, reason: 'invalid_record' }); continue; }
  if (selectLog.get(sourceName, key)) { report.skipped++; continue; }
  const tg = kind === 'bot' ? key : null;
  const email = kind === 'site' ? String(value.email || '').trim().toLowerCase() : null;
  if (tg && !/^[1-9]\d{0,19}$/.test(tg)) { report.conflicts.push({ key, reason: 'invalid_telegram_id' }); continue; }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { report.conflicts.push({ key, reason: 'invalid_email' }); continue; }
  if (tg && byTelegram.get(tg) || email && byEmail.get(email)) { report.conflicts.push({ key, reason: 'existing_identity_requires_review' }); continue; }
  prepared.push({ key, tg, email, value });
}
if (apply) {
  if (existsSync(dbPath)) await backup(db, `${dbPath}.before-import-${Date.now()}`);
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const { key, tg, email, value } of prepared) {
      const id = randomUUID();
      const passwordHash = kind === 'site' && typeof value.password === 'string' && value.password.length >= 10 ? hashPassword(value.password) : null;
      const balance = Number(value.balanceRub || 0);
      if (!Number.isSafeInteger(balance) || balance < 0) throw new Error(`Invalid balance for record ${key}`);
      const plan = kind === 'site'
        ? ({ start: 'Старт', basic: 'Базовый', max: 'Максимум' }[value.tariff] || value.plan || 'Старт')
        : (value.plan || 'Старт');
      insert.run(id,typeof value.accountId === 'string' ? value.accountId.slice(0,80) : null,tg,email,String(value.login || '').slice(0,80),passwordHash,'user',String(plan).slice(0,80),value.nextPaymentAt || null,balance);
      log.run(sourceName,key,id);
      report.imported++;
    }
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}
store.close();
console.log(JSON.stringify({ dryRun: !apply, ...report }, null, 2));
