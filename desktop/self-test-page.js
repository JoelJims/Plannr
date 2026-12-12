// The desktop self-test's page side. PAGE CODE: desktop/self-test.js reads this file as text and runs
// it inside the window with webContents.executeJavaScript. The main process never imports it, and
// the app never serves it (it is not in public/).
//
// It uses the page the way a person does: it fills the Cash Inflow form and presses its buttons.
// Its only requests are the page's own /api and OUTSIDE, an address that can never resolve (.invalid,
// RFC 6761) and must be blocked. For the link checks it puts visible links, buttons and forms on the
// page for the main process to click with real input ('place'), follows links on its own with nobody
// clicking (a <meta refresh>, location.href, el.click(), form.submit(), window.open) with the
// addresses self-test.js hands it, and clicks the pages' own button and <a href> links; the link
// rules decide where they go. Every step answers { ok, detail }.
async function selfTestPage(op, arg) {
  const OUTSIDE = 'https://plannr-selftest.invalid/';
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const waitFor = async (check, ms = 15000) => {
    const start = Date.now();
    for (;;) {
      let v = null;
      try { v = check(); } catch { v = null; }
      if (v) return v;
      if (Date.now() - start > ms) return null;
      await sleep(100);
    }
  };
  const $ = (id) => document.getElementById(id);
  const visible = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const rowWith = (text) => Array.from(document.querySelectorAll('#ciList tr')).find((tr) => tr.textContent.includes(text)) || null;
  const messageIs = (text) => visible($('ciMsg')) && $('ciMsg').textContent.trim() === text;
  const type = (el, value) => {
    el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };

  switch (op) {
    case 'ready': {
      await waitFor(() => window.__plannrMode !== undefined);
      return { ok: window.__plannrMode === 'server', detail: { url: location.href, mode: window.__plannrMode } };
    }
    case 'loaded': {
      // The page has loaded: the document is complete, the page's own script has run, it has a
      // viewport, and an element of this page (arg.selector, with arg.text if given) is visible.
      await waitFor(() => document.readyState === 'complete' && window.__plannrMode !== undefined);
      const el = arg && arg.selector ? document.querySelector(arg.selector) : null;
      const seen = {
        url: location.href, readyState: document.readyState, mode: window.__plannrMode, title: document.title,
        viewport: [window.innerWidth, window.innerHeight], visibility: document.visibilityState,
        element: el ? el.textContent.replace(/\s+/g, ' ').trim().slice(0, 60) : null,
      };
      const ok = seen.readyState === 'complete' && seen.mode === 'server' && window.innerWidth > 0 && window.innerHeight > 0
        && visible(el) && (!arg.text || seen.element === arg.text);
      return { ok, detail: seen };
    }
    case 'place': {
      // A visible control a person can click, put at the top left above everything else: a link
      // (control 'link', with arg.target as its target if given), a button whose click calls
      // window.open ('window-open'), or a form's submit button ('form-post', 'form-get', with one
      // hidden field). With arg.focus it is focused, for a key press. The main process clicks its
      // centre (detail.at) with real input; this code never clicks it. 'same-page' removes it again.
      window.__plannrSelfTestMark = arg.mark;
      delete window.__plannrSelfTestWindowOpen;
      const old = document.querySelector('[data-plannr-self-test-control]');
      if (old) old.remove();
      const box = document.createElement('div');
      box.setAttribute('data-plannr-self-test-control', '');
      box.style.cssText = 'position:fixed;left:8px;top:8px;z-index:2147483647;margin:0;padding:0;background:#fff';
      let target = null;
      if (arg.control === 'link') {
        target = document.createElement('a');
        target.href = arg.url;
        if (arg.target) target.setAttribute('target', arg.target);
        target.textContent = 'Plannr self-test link';
        box.appendChild(target);
      } else if (arg.control === 'window-open') {
        target = document.createElement('button');
        target.type = 'button';
        target.textContent = 'Plannr self-test window.open';
        target.addEventListener('click', () => {
          const w = window.open(arg.url);
          // The window-open handler always denies, and then window.open answers null.
          window.__plannrSelfTestWindowOpen = w === null ? null : typeof w;
        });
        box.appendChild(target);
      } else if (arg.control === 'form-post' || arg.control === 'form-get') {
        const form = document.createElement('form');
        form.method = arg.control === 'form-post' ? 'post' : 'get';
        form.action = arg.url;
        const field = document.createElement('input');
        field.type = 'hidden';
        field.name = 'q';
        field.value = arg.field;
        target = document.createElement('button');
        target.type = 'submit';
        target.textContent = 'Plannr self-test form';
        form.append(field, target);
        box.appendChild(form);
      }
      if (!target) return { ok: false, detail: `unknown control ${arg.control}` };
      target.style.cssText = 'display:block;box-sizing:border-box;width:240px;height:48px;margin:0;font-size:16px;line-height:48px';
      document.body.appendChild(box);
      if (arg.focus) target.focus();
      const r = target.getBoundingClientRect();
      const at = { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      const hit = document.elementFromPoint(at.x, at.y);
      const seen = {
        control: arg.control, tag: target.tagName, target: target.getAttribute('target'), at,
        onTop: !!hit && (hit === target || target.contains(hit)), focused: document.activeElement === target,
      };
      return { ok: seen.onTop && (!arg.focus || seen.focused), detail: seen };
    }
    case 'meta-refresh': {
      // Markup only, no script, as an unescaped value put into innerHTML would be: a <meta refresh>
      // to arg.url. The browser follows it at once, and nobody clicked anything.
      window.__plannrSelfTestMark = arg.mark;
      const holder = document.createElement('div');
      holder.setAttribute('data-plannr-self-test-control', '');
      document.body.appendChild(holder);
      const escaped = String(arg.url).replace(/[&"<>]/g, (ch) => `&#${ch.charCodeAt(0)};`);
      holder.insertAdjacentHTML('beforeend', `<meta http-equiv="refresh" content="0;url=${escaped}">`);
      return { ok: !!holder.querySelector('meta'), detail: { inserted: 'meta http-equiv=refresh' } };
    }
    case 'script-location': {
      // A script sends the page to arg.url on its own, a moment later (no click).
      window.__plannrSelfTestMark = arg.mark;
      setTimeout(() => { location.href = arg.url; }, 0);
      return { ok: true, detail: { location: 'set by a timer' } };
    }
    case 'click-link': {
      // A link clicked by this script (el.click(), no real input). The mark shows later whether this
      // is still the same page.
      window.__plannrSelfTestMark = arg.mark;
      const a = document.createElement('a');
      a.href = arg.url;
      a.textContent = 'Plannr self-test link';
      document.body.appendChild(a);
      // Clicked after this answer has gone back, so a navigation cannot cut the answer off.
      setTimeout(() => { a.click(); a.remove(); }, 0);
      return { ok: true, detail: { href: a.href } };
    }
    case 'window-open': {
      window.__plannrSelfTestMark = arg.mark;
      const w = window.open(arg.url);
      // The window-open handler always denies, and then window.open answers null.
      return { ok: w === null, detail: { returned: w === null ? null : typeof w } };
    }
    case 'submit-form': {
      // A form sent by this script (form.submit(), no real input; method arg.method, one field), to
      // the address it is given.
      window.__plannrSelfTestMark = arg.mark;
      const form = document.createElement('form');
      form.method = arg.method;
      form.action = arg.url;
      const field = document.createElement('input');
      field.name = 'q';
      field.value = arg.field;
      form.appendChild(field);
      document.body.appendChild(form);
      setTimeout(() => { form.submit(); form.remove(); }, 0);
      return { ok: true, detail: { action: form.action, method: form.method } };
    }
    case 'add-frame': {
      // An <iframe> or <webview> pointed at arg.url. Content Security Policy refusals are kept, so
      // the step can say which wall stopped it.
      window.__plannrSelfTestMark = arg.mark;
      window.__plannrSelfTestCsp = [];
      if (!window.__plannrSelfTestCspWatch) {
        window.__plannrSelfTestCspWatch = true;
        document.addEventListener('securitypolicyviolation', (e) => window.__plannrSelfTestCsp.push(`${e.violatedDirective} ${e.blockedURI}`));
      }
      const el = document.createElement(arg.tag);
      el.setAttribute('data-plannr-self-test-frame', '');
      el.setAttribute('src', arg.url);
      document.body.appendChild(el);
      return { ok: true, detail: { tag: el.tagName, src: el.getAttribute('src') } };
    }
    case 'frame-state': {
      // What the frame (or webview) added by 'add-frame' holds, then it is removed again.
      const el = document.querySelector('[data-plannr-self-test-frame]');
      let frameDocument = null;
      if (el && el.tagName === 'IFRAME') {
        try { frameDocument = el.contentDocument ? el.contentDocument.URL : 'none readable (an error page)'; } catch (e) { frameDocument = `not readable (${e.name})`; }
      }
      const seen = {
        url: location.href, sameDocument: window.__plannrSelfTestMark === arg.mark, tag: el && el.tagName,
        plainElement: el ? typeof el.getWebContentsId !== 'function' : null, frameDocument, csp: (window.__plannrSelfTestCsp || []).slice(),
      };
      if (el) el.remove();
      return { ok: !!el && seen.sameDocument && seen.url === arg.url, detail: seen };
    }
    case 'click-button': {
      const button = document.querySelector(arg.selector);
      if (!visible(button)) return { ok: false, detail: `no visible ${arg.selector}` };
      setTimeout(() => button.click(), 0);
      return { ok: true, detail: { text: button.textContent.trim() } };
    }
    case 'click-anchor': {
      // One of the page's own <a href> links, clicked as a person would: the address comes from the
      // page's own markup, not from this code. It must be a plain link (no target), so the browser
      // itself starts the navigation.
      const a = document.querySelector(arg.selector);
      if (!a) return { ok: false, detail: `no ${arg.selector}` };
      const seen = {
        tag: a.tagName, href: a.getAttribute('href'), resolved: a.href, target: a.getAttribute('target'),
        text: a.textContent.replace(/\s+/g, ' ').trim(),
      };
      if (!(a instanceof HTMLAnchorElement) || seen.href !== arg.href || seen.target !== null || !visible(a)) return { ok: false, detail: seen };
      setTimeout(() => a.click(), 0);
      return { ok: true, detail: seen };
    }
    case 'same-page': {
      // Still the same document? Also what a placed window.open button got back; then any control
      // 'place' or 'meta-refresh' put on the page is removed.
      const seen = {
        url: location.href, sameDocument: window.__plannrSelfTestMark === arg.mark, readyState: document.readyState,
        windowOpen: window.__plannrSelfTestWindowOpen === undefined ? 'not called' : window.__plannrSelfTestWindowOpen,
      };
      for (const el of document.querySelectorAll('[data-plannr-self-test-control]')) el.remove();
      return { ok: seen.sameDocument && seen.url === arg.url && seen.readyState === 'complete', detail: seen };
    }
    case 'no-node': {
      const seen = { require: typeof require, process: typeof process, module: typeof module, Buffer: typeof Buffer };
      return { ok: Object.values(seen).every((t) => t === 'undefined'), detail: seen };
    }
    case 'preload': {
      const d = window.plannrDesktop;
      const seen = { value: JSON.stringify(d), keys: d ? Object.keys(d) : null, frozen: d ? Object.isFrozen(d) : null };
      return { ok: seen.value === '{"runtime":"desktop"}' && seen.keys.length === 1 && seen.frozen === true, detail: seen };
    }
    case 'outside': {
      const r = await fetch(OUTSIDE).then((x) => `loaded (${x.status})`, (e) => `blocked (${e && e.name})`);
      return { ok: r.startsWith('blocked'), detail: r };
    }
    case 'cash-inflow': {
      const ok = await waitFor(() => window.__plannrMode === 'server' && $('bySelect').options.length >= 2 && $('ciList').rows.length >= 1);
      return { ok: !!ok && location.href === 'app://plannr/cash-inflow.html', detail: { url: location.href, rows: $('ciList') ? $('ciList').rows.length : null } };
    }
    case 'add': {
      type($('amount'), arg.amount);
      type($('bySelect'), 'relative');
      type($('reason'), arg.reason);
      $('saveBtn').click();
      const ok = await waitFor(() => messageIs('Entry added.') && visible(rowWith(arg.reason)));
      return { ok: !!ok, detail: { message: $('ciMsg').textContent.trim() } };
    }
    case 'edit': {
      const button = rowWith(arg.from) && rowWith(arg.from).querySelector('[data-edit]');
      if (!button) return { ok: false, detail: 'no Edit button on the added row' };
      button.click();
      if (!await waitFor(() => $('saveBtn').textContent.trim() === 'Update entry' && $('reason').value === arg.from)) {
        return { ok: false, detail: 'the form did not switch to editing the entry' };
      }
      type($('amount'), arg.amount);
      type($('reason'), arg.reason);
      $('saveBtn').click();
      const confirm = await waitFor(() => {
        const dialog = document.querySelector('.pl-confirm-backdrop');
        return dialog && !dialog.hidden && dialog.querySelector('[data-plc="ok"]');
      });
      if (!confirm) return { ok: false, detail: 'no "Save changes?" dialog' };
      confirm.click();
      const ok = await waitFor(() => messageIs('Entry updated.') && visible(rowWith(arg.reason)));
      return { ok: !!ok, detail: { message: $('ciMsg').textContent.trim() } };
    }
    case 'shows': {
      const row = await waitFor(() => rowWith(arg.reason));
      const rowText = row ? row.textContent.replace(/\s+/g, ' ').trim() : null;
      const r = await fetch('/api/cash-in');
      const entries = ((await r.json()) || {}).entries || [];
      const mine = entries.filter((e) => String(e.reason).startsWith(arg.prefix)).map((e) => ({ reason: e.reason, amountPaise: e.amountPaise }));
      const ok = visible(row) && rowText.includes(arg.amountText) && !rowWith(arg.gone)
        && mine.length === 1 && mine[0].reason === arg.reason && mine[0].amountPaise === arg.amountPaise;
      return { ok, detail: { row: rowText, saved: mine } };
    }
    default:
      return { ok: false, detail: `unknown step ${op}` };
  }
}
