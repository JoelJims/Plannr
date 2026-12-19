// F16 (review 2026-11-21): the Recycle Bin's row buttons could be pressed twice while the first
// request was still on its way. A double "Restore" sent two requests: the first restored the item,
// the second answered 404 and the page showed "That deleted item was not found." after the success.
// Now a row's buttons are disabled from the first press until its answer is in (and while the
// "Delete permanently?" question is open).
//
// Runs the PHONE code path, like test-ui/backup-roundtrip.js: local-server.js serves public/ with no
// API, and every /api call goes through the phone's shim (public/local-api.js).
// Run: npm run test:recycle-bin-double (also part of the full suite and CI, like every test:* script)
const path = require('path');
const { spawn } = require('child_process');
const { chromium } = require('playwright');

const PORT = 8141; // its own port: no other test-ui suite uses it
const BASE = `http://127.0.0.1:${PORT}`;
let failures = 0;
const check = (name, ok, detail) => { console.log(`  ${ok ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`); if (!ok) failures++; };

(async () => {
  const server = spawn(process.execPath, ['local-server.js', String(PORT)], { cwd: path.join(__dirname, '..'), stdio: 'inherit' });
  await new Promise((r) => setTimeout(r, 500));
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext()).newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const open = async () => {
      await page.goto(`${BASE}/data-backup.html`, { waitUntil: 'networkidle' });
      await page.evaluate(() => import('/local-bootstrap.js'));
    };
    const api = (method, url, body) => page.evaluate(async ([m, u, b]) => {
      const r = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json' }, body: b === undefined ? undefined : JSON.stringify(b) });
      return { status: r.status, json: await r.json().catch(() => ({})) };
    }, [method, url, body]);
    // A cash-in entry, then moved to the Recycle Bin. Returns its id.
    const binned = async (reason) => {
      const c = await api('POST', '/api/cash-in', { amountRupees: '10.00', txDate: '2026-11-19', byType: 'relative', byLabel: 'F16', reason });
      if (c.status !== 201) throw new Error(`cash-in: ${c.status} ${JSON.stringify(c.json)}`);
      const id = c.json.entry.id;
      const d = await api('DELETE', `/api/cash-in/${id}`);
      if (d.status !== 200) throw new Error(`delete: ${d.status} ${JSON.stringify(d.json)}`);
      return id;
    };
    // Every Recycle Bin write is counted and held until released, so a second press lands while the
    // first request is still open (as on a slow phone). Wraps whatever fetch the page has now.
    const holdTrashWrites = () => page.evaluate(() => {
      window.__sent = [];
      window.__held = new Promise((r) => { window.__release = r; });
      if (window.__holding) return; // wrap only once: a second wrapper would count each request twice
      window.__holding = true;
      const inner = window.fetch;
      window.fetch = async (u, init) => {
        const url = String(u && u.url ? u.url : u);
        const method = (init && init.method) || 'GET';
        if (/\/api\/trash\/[^/]+\/\d+(\/restore)?$/.test(url)) { window.__sent.push(`${method} ${url}`); await window.__held; }
        return inner(u, init);
      };
    });
    const sent = () => page.evaluate(() => window.__sent);
    const release = () => page.evaluate(() => window.__release());
    const row = (id) => page.locator(`.rb-item[data-t="cash_in"][data-id="${id}"]`);
    const rowButtonsDisabled = (id) => row(id).locator('button').evaluateAll((bs) => bs.length > 0 && bs.every((b) => b.disabled));
    const gone = (id) => page.waitForFunction((i) => !document.querySelector(`.rb-item[data-t="cash_in"][data-id="${i}"]`), id);

    await open();
    await page.evaluate(() => localStorage.clear());
    await open();
    const restoreId = await binned('restore me');
    const purgeId = await binned('purge me');
    const keepId = await binned('keep me');
    await open(); // the Recycle Bin lists them
    await row(keepId).waitFor();
    await holdTrashWrites();

    console.log('\n── Restore, pressed twice ─────────────────────');
    const restoreBtn = row(restoreId).locator('button.rb-restore');
    await restoreBtn.click();
    await restoreBtn.click({ force: true, timeout: 2000 }).catch(() => {});
    check('the row\'s buttons are disabled while the restore is on its way', await rowButtonsDisabled(restoreId));
    await release();
    await gone(restoreId);
    const restores = (await sent()).filter((s) => s.endsWith('/restore'));
    check('one restore request was sent', restores.length === 1, JSON.stringify(restores));
    const msg = (await page.locator('#trashMsg').textContent()).trim();
    check('the page shows the success, not an error', /^Restored/.test(msg), msg);

    console.log('\n── Delete permanently, pressed again while it runs ──');
    await holdTrashWrites();
    const delBtn = row(purgeId).locator('button.rb-del');
    const question = page.locator('.pl-confirm-backdrop:not([hidden])');
    await delBtn.click();
    await question.getByRole('button', { name: 'Delete permanently' }).click();
    await page.waitForFunction(() => !document.querySelector('.pl-confirm-backdrop:not([hidden])'));
    // The delete is on its way (held): a second press must not ask again, and so cannot send again.
    await delBtn.click({ force: true, timeout: 2000 }).catch(() => {});
    check('the row\'s buttons are disabled while the delete is on its way', await rowButtonsDisabled(purgeId));
    const asked = await question.count();
    check('no second question opens', asked === 0, `${asked} open`);
    if (asked) await question.getByRole('button', { name: 'Delete permanently' }).click(); // as a user would
    await release();
    await gone(purgeId);
    const purges = (await sent()).filter((s) => s.startsWith('DELETE'));
    check('one permanent-delete request was sent', purges.length === 1, JSON.stringify(purges));
    const msg2 = (await page.locator('#trashMsg').textContent()).trim();
    check('the page shows the success, not an error', /^Permanently deleted/.test(msg2), msg2);

    console.log('\n── Cancel gives the buttons back ──────────────');
    await row(keepId).locator('button.rb-del').click();
    await page.locator('.pl-confirm-backdrop:not([hidden])').last().getByRole('button', { name: /Cancel/i }).click();
    await page.waitForFunction(() => !document.querySelector('.pl-confirm-backdrop:not([hidden])'));
    check('after Cancel the row\'s buttons work again', !(await row(keepId).locator('button').evaluateAll((bs) => bs.some((b) => b.disabled))));

    check('no page errors', errors.length === 0, errors.join('; '));
  } finally {
    await browser.close();
    server.kill();
  }
  console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll checks passed.');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
