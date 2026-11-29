// Cross-platform plan, step 1.3 — the reminder times on Home: up to 5 "HH:MM" times, each with the
// PDF its reminder sends, stored as one settings row. The phone schedules the reminders itself (public/notifications.js); these routes only
// store the list. The only copy: server.js and public/local-api.js both call register(app, ctx).
// See core/routes/people.js for what `app` and `ctx` are. The row is read and written through ctx.adapter,
// the async database interface (step 1.4 B14).

export function register(app, ctx) {
  const { adapter, auth } = ctx;

  // Phase 6b — up to 5 daily local-notification times ("HH:MM", 24h), replacing the deleted
  // scheduled-email report (Phase 1.3 removed daily-report.js, nodemailer, and its scheduling UI).
  // Reuses the old daily_report_times settings key; its old rows are inert (unread by any code before
  // this), so no format migration is needed. Actual notification scheduling is client-side
  // (public/notifications.js) — this is just persistence, like the budget (core/routes/budget.js).
  //
  // Each reminder also says which Overview PDF its "Send PDF" button builds
  // (docs/share-and-reminder-pdf-plan.md, section 3): the row holds a list of { time, part, theme },
  // part and theme as GET /api/overview/pdf takes them (core/overview-pdf.js). A plain "HH:MM" string,
  // the format saved before, reads as { time, part: 'full', theme: 'light' }: old settings and old
  // JSON backups keep working with no migration. GET answers both `reminders` (the full list) and
  // `times` (the plain times, the answer's shape before), so a caller that only knows times still works.
  const NOTIF_TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
  const REPORT_PARTS = ['full', 'pie', 'table', 'ledger'];
  const REPORT_THEMES = ['light', 'dark'];
  const MAX_REMINDERS = 5;
  const TIMES_ERROR = `Send up to ${MAX_REMINDERS} unique times as "HH:MM" (24h).`;
  const PART_ERROR = 'Choose which PDF each reminder sends: full, pie, table or ledger.';
  const THEME_ERROR = 'Choose a light or dark PDF for each reminder.';

  // One reminder: a "HH:MM" string or { time, part?, theme? } -> { time, part, theme }, or { error }.
  // A missing part or theme is Full or Light. `lenient` (reading the stored row) turns an unknown part
  // or theme into the default instead of refusing it, so one odd value never hides every reminder.
  function normalizeReminder(item, lenient) {
    const obj = item !== null && typeof item === 'object' && !Array.isArray(item);
    if (typeof item !== 'string' && !obj) return { error: TIMES_ERROR };
    const time = String((obj ? item.time : item) ?? '').trim();
    if (!NOTIF_TIME_RE.test(time)) return { error: TIMES_ERROR };
    let part = obj && item.part !== undefined ? item.part : 'full';
    let theme = obj && item.theme !== undefined ? item.theme : 'light';
    if (!REPORT_PARTS.includes(part)) { if (!lenient) return { error: PART_ERROR }; part = 'full'; }
    if (!REPORT_THEMES.includes(theme)) { if (!lenient) return { error: THEME_ERROR }; theme = 'light'; }
    return { time, part, theme };
  }
  // A list -> { reminders } sorted by time (a repeated time keeps its first entry), or { error }.
  function normalizeReminders(raw, lenient = false) {
    if (!Array.isArray(raw) || raw.length > MAX_REMINDERS) return { error: TIMES_ERROR };
    const seen = new Set(); const out = [];
    for (const item of raw) {
      const r = normalizeReminder(item, lenient);
      if (r.error) return r;
      if (!seen.has(r.time)) { seen.add(r.time); out.push(r); }
    }
    return { reminders: out.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0)) };
  }
  async function getReminders() {
    const r = await adapter.get("SELECT value FROM settings WHERE key = 'daily_report_times'");
    if (!r || r.value == null) return [];
    try { return normalizeReminders(JSON.parse(r.value), true).reminders || []; } catch { return []; }
  }
  const answer = (reminders) => ({ times: reminders.map((x) => x.time), reminders });

  app.get('/api/notification-times', auth, async (req, res) => {
    res.json(answer(await getReminders()));
  });

  // Body: { reminders: [...] }, or the older { times: [...] }; each item a "HH:MM" string or an object.
  app.put('/api/notification-times', auth, async (req, res) => {
    const body = req.body || {};
    const n = normalizeReminders(body.reminders !== undefined ? body.reminders : body.times);
    if (n.error) return res.status(400).json({ error: n.error });
    await adapter.run("INSERT INTO settings (key, value) VALUES ('daily_report_times', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [JSON.stringify(n.reminders)]);
    res.json(answer(n.reminders));
  });

  // Share settings for "send the PDF to WhatsApp or email" (docs/share-and-reminder-pdf-plan.md,
  // section 3). Kept here, next to the reminder times, because both hosts already call this register().
  // New keys only: the retired daily_report_recipients / daily_report_whatsapp rows are never read, so
  // no address is used that was not typed here. share_email_to is contact data (backup-format.js
  // CONTACT_SETTINGS_KEYS). No WhatsApp number is stored: WhatsApp opens on its own contact picker.
  const SHARE_TARGETS = ['whatsapp', 'email', 'ask'];
  const SHARE_DEFAULTS = { target: 'ask', emailTo: [], emailSubject: 'Plannr report – {date}' };
  const MAX_RECIPIENTS = 5;
  const MAX_SUBJECT = 120;
  const EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>".]+(\.[^\s@,;<>".]+)+$/;
  // A list or comma-separated text -> trimmed addresses without repeats (any case); null when invalid.
  function normalizeRecipients(raw) {
    const list = typeof raw === 'string' ? raw.split(',') : raw;
    if (!Array.isArray(list)) return null;
    const seen = new Set(); const out = [];
    for (const a of list) {
      if (typeof a !== 'string') return null;
      const s = a.trim();
      if (!s) continue;
      if (s.length > 254 || !EMAIL_RE.test(s)) return null;
      if (!seen.has(s.toLowerCase())) { seen.add(s.toLowerCase()); out.push(s); }
    }
    return out.length > MAX_RECIPIENTS ? null : out;
  }
  async function readSetting(key) {
    const r = await adapter.get('SELECT value FROM settings WHERE key = ?', [key]);
    return r && r.value != null ? String(r.value) : null;
  }
  async function getShareSettings() {
    const target = await readSetting('share_target');
    let emailTo = [];
    try { emailTo = normalizeRecipients(JSON.parse(await readSetting('share_email_to'))) || []; } catch { emailTo = []; }
    const subject = (await readSetting('share_email_subject')) || '';
    return {
      target: SHARE_TARGETS.includes(target) ? target : SHARE_DEFAULTS.target,
      emailTo,
      emailSubject: subject.trim() && subject.length <= MAX_SUBJECT ? subject.trim() : SHARE_DEFAULTS.emailSubject,
    };
  }
  const putSetting = (key, value) => adapter.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [key, value]);

  app.get('/api/share-settings', auth, async (req, res) => {
    res.json(await getShareSettings());
  });

  app.put('/api/share-settings', auth, async (req, res) => {
    const body = req.body || {};
    if (!SHARE_TARGETS.includes(body.target)) return res.status(400).json({ error: 'Choose where PDFs go: WhatsApp, email, or ask each time.' });
    const emailTo = normalizeRecipients(body.emailTo ?? []);
    if (emailTo === null) return res.status(400).json({ error: `Give up to ${MAX_RECIPIENTS} email addresses, separated by commas.` });
    if (body.emailSubject != null && typeof body.emailSubject !== 'string') return res.status(400).json({ error: 'The email subject must be text.' });
    const subject = (body.emailSubject || '').trim();
    if (subject.length > MAX_SUBJECT) return res.status(400).json({ error: `Keep the email subject to ${MAX_SUBJECT} characters.` });
    await putSetting('share_target', body.target);
    await putSetting('share_email_to', JSON.stringify(emailTo));
    await putSetting('share_email_subject', subject);
    res.json(await getShareSettings());
  });
}
