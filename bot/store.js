import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID, randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';

const schema = [
  `CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY, telegram_id TEXT UNIQUE, email TEXT UNIQUE,
    login TEXT, password_hash TEXT, role TEXT NOT NULL DEFAULT 'user',
    plan TEXT NOT NULL DEFAULT 'Старт', next_payment_at TEXT,
    balance_rub INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id),
    expires_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS migration_log (
    source TEXT NOT NULL, source_id TEXT NOT NULL, account_id TEXT NOT NULL,
    PRIMARY KEY (source, source_id)
  )`
];

export function hashPassword(password) {
  if (typeof password !== 'string' || password.length < 10 || password.length > 1024) throw new Error('invalid_password');
  const salt = randomBytes(16);
  return `scrypt:${salt.toString('hex')}:${scryptSync(password, salt, 64).toString('hex')}`;
}

export function verifyPassword(password, stored) {
  if (!stored || typeof password !== 'string') return false;
  const [kind, salt, hash] = stored.split(':');
  if (kind !== 'scrypt' || !/^[a-f0-9]{32}$/.test(salt || '') || !/^[a-f0-9]{128}$/.test(hash || '')) return false;
  const actual = scryptSync(password, Buffer.from(salt, 'hex'), 64);
  return timingSafeEqual(actual, Buffer.from(hash, 'hex'));
}

const tokenHash = token => createHash('sha256').update(token).digest('hex');
const publicAccount = row => row && ({
  id: row.id, accountId: row.legacy_account_id || row.id,
  telegramId: row.telegram_id, email: row.email, login: row.login,
  role: row.role, plan: row.plan, nextPaymentAt: row.next_payment_at,
  balanceRub: row.balance_rub
});

export function openStore(path) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000');
  const version = db.prepare('PRAGMA user_version').get().user_version;
  if (version > 3) throw new Error('Database schema is newer than this server');
  if (version === 0) {
    db.exec('BEGIN IMMEDIATE');
    try { schema.forEach(sql => db.exec(sql)); db.exec('PRAGMA user_version=1; COMMIT'); }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  if (version <= 1) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(`ALTER TABLE accounts ADD COLUMN legacy_account_id TEXT;
        CREATE TABLE link_codes (
          code_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id),
          expires_at INTEGER NOT NULL
        );
        PRAGMA user_version=2; COMMIT`);
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  if (version <= 2) {
    db.exec('BEGIN IMMEDIATE');
    try { db.exec('ALTER TABLE accounts ADD COLUMN merged_into TEXT REFERENCES accounts(id); PRAGMA user_version=3; COMMIT'); }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  const getById = db.prepare('SELECT * FROM accounts WHERE id=?');
  const getByTelegram = db.prepare('SELECT * FROM accounts WHERE telegram_id=?');
  const getByEmail = db.prepare('SELECT * FROM accounts WHERE email=?');

  return {
    db,
    close: () => db.close(),
    byTelegram(id) { return publicAccount(getByTelegram.get(String(id))); },
    byId(id) { return publicAccount(getById.get(id)); },
    login(email, password) {
      const row = getByEmail.get(String(email || '').trim().toLowerCase());
      return row && verifyPassword(password, row.password_hash) ? publicAccount(row) : null;
    },
    register({ email, login, password }) {
      email = String(email || '').trim().toLowerCase();
      login = String(login || '').trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || login.length < 2 || login.length > 80) throw new Error('invalid_account');
      const hash = hashPassword(password);
      const id = randomUUID();
      db.prepare('INSERT INTO accounts (id,email,login,password_hash) VALUES (?,?,?,?)').run(id,email,login,hash);
      return publicAccount(getById.get(id));
    },
    rename(accountId, login) {
      login = String(login || '').trim();
      if (login.length < 2 || login.length > 80) throw new Error('invalid_login');
      db.prepare('UPDATE accounts SET login=? WHERE id=?').run(login,accountId);
      return publicAccount(getById.get(accountId));
    },
    telegramAccount(telegramId, firstName = '') {
      const idString = String(telegramId);
      if (!/^[1-9]\d{0,19}$/.test(idString)) throw new Error('invalid_telegram_id');
      let row = getByTelegram.get(idString);
      if (!row) {
        const id = randomUUID();
        db.prepare('INSERT OR IGNORE INTO accounts (id,telegram_id,login) VALUES (?,?,?)').run(id,idString,String(firstName).slice(0,80));
        row = getByTelegram.get(idString);
      }
      return publicAccount(row);
    },
    linkTelegram(accountId, telegramId) {
      const idString = String(telegramId);
      if (!/^[1-9]\d{0,19}$/.test(idString)) throw new Error('invalid_telegram_id');
      const existing = getByTelegram.get(idString);
      const current = getById.get(accountId);
      if (!current) throw new Error('account_not_found');
      if (current.telegram_id && current.telegram_id !== idString) throw new Error('account_already_linked');
      if (existing && existing.id !== accountId) {
        const emptyBotAccount = !existing.email && !existing.password_hash && !existing.legacy_account_id
          && existing.plan === 'Старт' && existing.balance_rub === 0 && !existing.next_payment_at && !existing.merged_into;
        if (!emptyBotAccount) throw new Error('telegram_already_linked');
        db.exec('SAVEPOINT link_transfer');
        try {
          db.prepare('UPDATE accounts SET telegram_id=NULL,merged_into=? WHERE id=?').run(accountId,existing.id);
          db.prepare('UPDATE accounts SET telegram_id=? WHERE id=?').run(idString,accountId);
          db.exec('RELEASE link_transfer');
        } catch (error) { db.exec('ROLLBACK TO link_transfer; RELEASE link_transfer'); throw error; }
      } else {
        db.prepare('UPDATE accounts SET telegram_id=? WHERE id=?').run(idString,accountId);
      }
      return publicAccount(getById.get(accountId));
    },
    issueLinkCode(accountId) {
      const current = getById.get(accountId);
      if (!current || current.telegram_id) throw new Error('account_already_linked');
      const code = randomBytes(9).toString('base64url');
      db.prepare('DELETE FROM link_codes WHERE account_id=? OR expires_at<?').run(accountId, Date.now());
      db.prepare('INSERT INTO link_codes (code_hash,account_id,expires_at) VALUES (?,?,?)').run(tokenHash(code),accountId,Date.now()+600000);
      return code;
    },
    redeemLinkCode(code, telegramId) {
      if (!/^[A-Za-z0-9_-]{12}$/.test(code || '')) throw new Error('invalid_link_code');
      const row = db.prepare('SELECT account_id FROM link_codes WHERE code_hash=? AND expires_at>?').get(tokenHash(code),Date.now());
      if (!row) throw new Error('invalid_link_code');
      db.exec('BEGIN IMMEDIATE');
      try {
        const account = this.linkTelegram(row.account_id, telegramId);
        db.prepare('DELETE FROM link_codes WHERE code_hash=?').run(tokenHash(code));
        db.exec('COMMIT');
        return account;
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    createSession(accountId) {
      const token = randomBytes(32).toString('base64url');
      db.prepare('INSERT INTO sessions (token_hash,account_id,expires_at) VALUES (?,?,?)').run(tokenHash(token),accountId,Date.now()+30*86400000);
      return token;
    },
    session(token) {
      if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
      const row = db.prepare('SELECT a.* FROM sessions s JOIN accounts a ON a.id=s.account_id WHERE s.token_hash=? AND s.expires_at>?').get(tokenHash(token),Date.now());
      return publicAccount(row);
    },
    removeSession(token) { if (token) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(tokenHash(token)); }
  };
}
