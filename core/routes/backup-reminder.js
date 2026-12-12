// The backup-overdue reminder, shared by the phone and the dev server (step 1.4 A6; Phase 15).
//
// last_encrypted_export_at is stamped only by a VERIFIED encrypted full backup (see saveFile() in
// data-backup.html, gated on the encrypted file name). A JSON backup never touches it: the storage
// move needs an encrypted backup (core/storage-move.js deleteOldCopy, which gets this time as GET's
// lastExportAt from public/storage-move-ui.js). backup_reminder_days is the user's overdue
// threshold: unset = the default (7), the literal string 'off' = disabled, otherwise a whole number
// of days.
//
// The owner's decision of 2026-12-06: any successful backup (JSON or encrypted) resets the backup
// reminder. So last_backup_at is stamped by every backup Data Backup records (POST mark-exported,
// kind 'json' or 'encrypted'), and the reminder counts from the LATER of last_backup_at and
// last_encrypted_export_at (an install from before this change has only the second; a restored
// encrypted backup brings both back as they were in that file). A CSV export is never recorded.
// last_backup_at belongs to this install, not to the data: backup-format.js leaves it out of a JSON
// backup, and a JSON restore never writes it (DEVICE_SETTINGS_KEYS there). last_encrypted_export_at
// is in a JSON backup, and a JSON restore writes it from the file, as before #23: so a restored file's
// time counts here as a backup too (the CHANGELOG's Known limitations; the owner decides in #23).
//
// The time comes from ctx.host.now() (core/host.js), never from the platform or from SQLite's
// datetime('now'), so a test can fix the clock. The settings are read and written through ctx.adapter,
// the async database interface (step 1.4 B14).

// The storage move's own record (the owner's decision of 2026-12-12 in #23): when an encrypted backup
// was last saved on THIS install. Stamped only by mark-exported (kind 'encrypted'). A JSON backup
// leaves it out and a JSON restore ignores it (backup-format.js DEVICE_SETTINGS_KEYS), and every
// encrypted restore clears it (forgetInstallBackupTime: core/routes/backup.js, and the recovery
// screen's restore in public/storage-recovery.js), so a time that came back with a restore never lets
// the storage move delete the old copy (core/storage-move.js deleteOldCopy, through GET's
// installEncryptedBackupAt in public/storage-move-ui.js). last_encrypted_export_at stays the
// reminder's: an encrypted restore brings it back as it was in the file (confirmed by the owner on
// 2026-12-12).
export const INSTALL_ENCRYPTED_BACKUP_KEY = 'install_encrypted_backup_at';

/** After an encrypted restore: the restored database's record of an encrypted backup saved on this
 *  install is not this install's, so it is removed. */
export async function forgetInstallBackupTime(adapter) {
  await adapter.run('DELETE FROM settings WHERE key = ?', [INSTALL_ENCRYPTED_BACKUP_KEY]);
}

export const BACKUP_REMINDER_DEFAULT_DAYS = 7;
export const BACKUP_REMINDER_MIN_DAYS = 1;
export const BACKUP_REMINDER_MAX_DAYS = 365;

const DAY_MS = 86400000;

// `date` as 'YYYY-MM-DD HH:MM:SS' in UTC, the shape of every other *_at column (SQLite's
// datetime('now'), which this route used before A6).
export function toUtcStamp(date) {
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

// Whole days from `utc` ('YYYY-MM-DD HH:MM:SS') to `now` (a Date), floored, so "6 days and 23 hours"
// reads as 6 rather than rounding up to a false "7 days ago". A stamp in the future reads as 0.
export function daysSinceUtc(utc, now) {
  const then = new Date(String(utc).replace(' ', 'T') + 'Z').getTime();
  return Math.max(0, Math.floor((now.getTime() - then) / DAY_MS));
}

// The later of two stamps ('YYYY-MM-DD HH:MM:SS', UTC, or null). With only one set, that one as it
// is (so an install with only last_encrypted_export_at reads exactly as before); with neither, null.
// With both set, one that does not read as a time loses to the other.
export function laterStamp(a, b) {
  if (!a || !b) return a || b || null;
  const t = (s) => new Date(String(s).replace(' ', 'T') + 'Z').getTime();
  if (Number.isNaN(t(b))) return a;
  if (Number.isNaN(t(a))) return b;
  return t(b) > t(a) ? b : a;
}

// What POST /api/backup/mark-exported stamps, by `kind`. No kind is 'encrypted', as before the
// decision of 2026-12-06 (the only kind there was).
const MARK_KINDS = {
  encrypted: ['last_encrypted_export_at', 'last_backup_at', INSTALL_ENCRYPTED_BACKUP_KEY],
  json: ['last_backup_at'],
};

export function register(app, ctx) {
  const { auth, adapter, host } = ctx;

  const setSetting = (key, value) => adapter.run(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  [key, value]);

  async function getSetting(key) {
    const r = await adapter.get('SELECT value FROM settings WHERE key = ?', [key]);
    return (r && r.value) ? r.value : null;
  }

  // A backup time, with a time in the future counted as now (the owner's decision of 2026-12-12 in
  // #23): the first read that finds one stores now in its place, so the reminder counts from that
  // moment, as after a backup made then. A time that does not read as a time is left as it is.
  async function getBackupTime(key) {
    const value = await getSetting(key);
    if (!value) return null;
    const then = new Date(String(value).replace(' ', 'T') + 'Z').getTime();
    const now = host.now();
    if (!(then > now.getTime())) return value;
    const stamp = toUtcStamp(now);
    await setSetting(key, stamp);
    return stamp;
  }

  async function getBackupReminderDays() {
    const r = await adapter.get("SELECT value FROM settings WHERE key = 'backup_reminder_days'");
    if (!r || r.value == null) return BACKUP_REMINDER_DEFAULT_DAYS;
    if (r.value === 'off') return null;
    const n = Number(r.value);
    return Number.isInteger(n) && n >= BACKUP_REMINDER_MIN_DAYS && n <= BACKUP_REMINDER_MAX_DAYS ? n : BACKUP_REMINDER_DEFAULT_DAYS;
  }

  // lastExportAt: the last encrypted backup (its meaning is unchanged).
  // lastBackupAt: the last backup of either kind, the later of the two; daysSince and overdue count
  // from it.
  // installEncryptedBackupAt: the last encrypted backup saved on this install, never a restored time;
  // the storage move reads it.
  async function getBackupReminderStatus() {
    const lastExportAt = await getBackupTime('last_encrypted_export_at');
    const lastBackupAt = laterStamp(await getBackupTime('last_backup_at'), lastExportAt);
    const reminderDays = await getBackupReminderDays();
    const since = lastBackupAt ? daysSinceUtc(lastBackupAt, host.now()) : null;
    const overdue = reminderDays != null && (since === null || since > reminderDays);
    const installEncryptedBackupAt = await getBackupTime(INSTALL_ENCRYPTED_BACKUP_KEY);
    return { lastExportAt, lastBackupAt, reminderDays, daysSince: since, overdue, installEncryptedBackupAt };
  }

  app.get('/api/backup/reminder', auth, async (req, res) => { res.json(await getBackupReminderStatus()); });

  app.put('/api/backup/reminder', auth, async (req, res) => {
    const raw = req.body.days;
    if (raw === null || raw === 'off') {
      await setSetting('backup_reminder_days', 'off');
      return res.json(await getBackupReminderStatus());
    }
    const n = Number(raw);
    if (!Number.isInteger(n) || n < BACKUP_REMINDER_MIN_DAYS || n > BACKUP_REMINDER_MAX_DAYS) {
      return res.status(400).json({ error: `Enter a whole number of days between ${BACKUP_REMINDER_MIN_DAYS} and ${BACKUP_REMINDER_MAX_DAYS}, or turn it off.` });
    }
    await setSetting('backup_reminder_days', String(n));
    res.json(await getBackupReminderStatus());
  });

  // Called only once a backup file is handed over (after Share.share() resolves on native, once the
  // download is triggered in a browser): see saveFiles() in data-backup.html. Body { kind }:
  // 'encrypted' (the default) for a verified encrypted full backup, 'json' for a JSON backup.
  // Anything else is refused and stamps nothing.
  app.post('/api/backup/mark-exported', auth, async (req, res) => {
    const kind = req.body && req.body.kind !== undefined ? req.body.kind : 'encrypted';
    const keys = typeof kind === 'string' && Object.prototype.hasOwnProperty.call(MARK_KINDS, kind) ? MARK_KINDS[kind] : null;
    if (!keys) return res.status(400).json({ error: 'The backup kind must be "json" or "encrypted".' });
    const at = toUtcStamp(host.now());
    for (const key of keys) await setSetting(key, at);
    res.json(await getBackupReminderStatus());
  });
}
