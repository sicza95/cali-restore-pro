import { createHash, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';

// Invitations and the two-device Bin tests use distinct accounts so their local vaults cannot
// compete for one server sharing identity. Tokens live only in the Playwright processes.
// The specs leave hosted projects behind, so each run needs a fresh stack.
const accounts = [
  ['M06_OWNER_SESSION', 'owner@example.test', true, 1],
  ['M06_RECIPIENT_SESSION', 'recipient@example.test', true, 1],
  ['M06_REMAINING_SESSION', 'remaining@example.test', false, 0],
  ['M06_BIN_SESSION', 'bin-owner@example.test', true, 1],
  ['M06_BIN_BULK_SESSION', 'bin-bulk@example.test', true, 8],
  ['M06_BIN_RECOVERY_SESSION', 'bin-recovery@example.test', true, 1],
  ['M06_BIN_SPLIT_SESSION', 'bin-split@example.test', true, 1],
  ['M06_BIN_SAFETY_SESSION', 'bin-safety@example.test', true, 1],
  ['M06_BIN_REPLAY_SESSION', 'bin-replay@example.test', true, 1],
  ['M06_BIN_UNHOST_SESSION', 'bin-unhost@example.test', true, 1],
  ['M06_BIN_REVOCATION_HOST_SESSION', 'bin-revocation-host@example.test', true, 1],
  ['M06_BIN_REVOCATION_ADMIN_SESSION', 'bin-revocation-admin@example.test', true, 1],
] as const;

/** Seeds the M06 sessions on a disposable development Compose project (`IDENTITY_SMOKE_DISPOSABLE=1`). */
export default function seedM06Sessions() {
  if (process.env.IDENTITY_SMOKE_DISPOSABLE !== '1') return;
  const missing = accounts.filter(([name]) => !process.env[name]);
  if (!missing.length) return;
  if (process.env.APP_ENV === 'production') throw new Error('M06 seeding is development-only');
  const sessions: Record<string, string> = {};
  let sql = 'BEGIN;\n';
  for (const [name, email, hosting, quota] of missing) {
    const token = randomBytes(32).toString('base64url');
    const digest = createHash('sha256').update(token).digest('hex');
    sql += `WITH account AS (
  INSERT INTO accounts (email, password_hash, state, server_features, quota_mib)
  VALUES ('${email}', 'synthetic-only', 'active', ${hosting}, ${quota})
  RETURNING id
)
INSERT INTO sessions (account_id, token_digest) SELECT id, decode('${digest}', 'hex') FROM account;
`;
    sessions[name] = token;
  }
  sql += 'COMMIT;\n';
  const psql = ['exec', '-T', 'db', 'psql', '-U', 'calirestore_migrator', '-d', 'calirestore'];
  const result = spawnSync('docker', ['compose', ...psql, '-q', '-v', 'ON_ERROR_STOP=1'], {
    input: sql,
    stdio: ['pipe', 'ignore', 'inherit'],
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error('M06 seeding failed; the accounts may exist already: use a fresh stack');
  Object.assign(process.env, sessions);
}
