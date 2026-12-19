# Plannr — how it works

A reference for anyone maintaining Plannr: what the app is, what the database holds and
which rules it enforces, how the money figures are worked out, how to get data back when
something goes wrong, which decisions were made on purpose, what isn't finished, and what
to check when a particular thing misbehaves.

`README.md` is the short introduction. This is the detail behind it.

---

## 1. What Plannr is

An expense ledger for one household's building project, used by one person, offline, on
their own Android phone. It records money in and out, tracks what is still owed to the
contractor, and sorts spending into 24 main categories that the owner can rename, add to
or remove by exporting them as a CSV and importing the edited file.

**What it is built from:**

- The screens are plain HTML and JavaScript in `public/` — no framework, no build step, no
  CSS library.
- What answers those screens depends on where the app is running: an ordinary web server
  on a desktop, or code inside the app itself on Android (see the table below).
- Saving and sharing backups and PDFs on Android goes through the system's own save/share
  sheet. A plain browser download does not work inside the Android app — that was
  confirmed on a real device — so a browser download is only the fallback elsewhere.
- The Overview PDF is produced by the phone itself on Android, and by a headless browser
  under `server.js`. Same layout either way.
- There is no login, no network traffic beyond the app talking to itself, and no email or
  messaging of any kind.

### The three ways it runs

The screens in `public/` are identical on every one. Only the thing answering their
requests changes:

| Mode | What answers requests | Where the data lives | When you'd use it |
|---|---|---|---|
| **The Android app** | `public/local-api.js` — code that answers requests locally instead of over a network | a database that runs inside the app | the actual product |
| **`node server.js`** | a real web server (dev and tests only; prints `DEV MODE – not used by the phone app`) | an ordinary database file, `data/plannr.db` | desktop development; what most tests use |
| **`node local-server.js`** | the same local code the Android app uses | the same in-app database, in a plain browser tab | testing the exact setup the app uses, without building an APK |

Which one a page uses is decided by `public/runtime-mode.js`: inside the Android app it is
always the in-app database, with no probe request at all; in a desktop browser it is
`server.js` only when the page carries `server.js`'s `X-Plannr-Dev-Server: 1` header
(`npm run test:runtime-mode` drives all four combinations in a browser).

Because `local-api.js` and `server.js` run the same route code (`core/`, see “Where things
live” below), every page behaves the same whichever is underneath. Only what has to differ
between the phone and the desktop is kept apart — see “Decisions made on purpose” below.

**Desktop.** `npm start` runs `node server.js` on `http://localhost:3000`; `PORT` changes
the port. `PLANNR_DB=/path/to.db` changes which database file is used — **always set this
when testing, never test against `data/plannr.db`.** The tables and any pending updates to
them are created on startup.

**Android.** `npm run android:sync` copies the shared files into `public/` and regenerates
the native project; then open `android/` in Android Studio. Whatever is in `public/` at
sync time is exactly what ships.

### Pages

`home` · `/cash-flow` · `/cash-inflow` (Money Credited) · `/cash-outflow` (Money Debited) ·
`/loan-details` · `/contract-details` · `/contractor-payments` · `/overview` · `/data-backup`

### Where things live

```
server.js         The desktop dev server: Express around the shared route code in core/,
                  plus the desktop's own services (the PDF through a headless browser).
                  Desktop only — not what ships on Android.
core/             The one copy of every /api route (core/routes/) and its helpers, except
                  the dev server's /api/health, which stays in server.js. Both
                  server.js and local-api.js run it; each passes in its platform's
                  services (core/host.js). Copied into public/core/ by the sync.
db.js             Creates the tables and applies any changes to them on startup. The
                  update runs safely even if it happens twice.
db-engine.js      Lets db.js talk to the database that runs inside the app.
repo.js           Every read and write to the database goes through this one file.
ledgers.js        The spending categories the app starts with. Once they are in the
                  database, the database is what the app reads — not this file.
local-api.js      (public/) Answers the app's requests locally instead of over a network.
                  This is what the Android app actually runs against.
local-server.js   Serves public/ as plain files, the way the Android app sees them, with
                  server.js not running at all.
public/           The screens, plus shared helpers in public/plannr-ui.js.
android/          The native Android project, generated by Capacitor.
reset-db.js       Wipes everything (npm run reset-db).
backup-db.js      Desktop only: writes an encrypted copy of data/plannr.db to a folder
                  outside the project.
data/plannr.db    The database server.js uses. The Android app keeps its own, separately;
                  the two are never the same file.
```

---

## 2. What the database holds

| table | holds |
|---|---|
| `users` | exactly one row — the owner. `password_hash` is unused; there is no login. |
| `contract` | the single building contract: contractor, area, dates, and the contract value. The value can be typed directly, or worked out as a rate per square foot times the measured area — both parts optional, since the area isn't known until the building is measured. Also holds optional notes: specified brands, excluded work, and what the owner is responsible for. |
| `contract_payment_dates` | scheduled payment dates for the contract, offered as a dropdown on the Contractor Payments page. |
| `contract_services` | the list of work the contract covers — names only, no prices. A debit can point at one to record which item the spending was for. |
| `contract_allowances` | spending ceilings the contract sets for particular items. Either a rupee figure or a rate per square foot, which only becomes a rupee figure once an area is recorded. What has been spent against one is always added up from actual entries, never typed in. |
| `ledger_mains` / `ledger_subs` | the spending categories: 24 main ones and their sub-categories, each with a code. Filled in from `ledgers.js` the first time the app runs; after that the database is what counts. Editable by exporting and importing a CSV. |
| `ledger_customs` | one-off category names typed by hand, remembered so they can be picked again. |
| `contractor_payments` | money paid to the contractor. The category fields here are a label only and do not affect what is owed. |
| `cash_in` | money received: amount, who from, and why. |
| `cash_out` | money spent: amount, date, who paid, category, whether it was covered by the contract, and optionally which contract item or allowance it relates to. `contract_stated_paise` is an unused leftover column, explained under “What the contractor is owed”. |
| `loans` | loans taken for the build: amount, bank, rate, term. The rate is recorded for reference only; interest actually paid is entered as ordinary spending under category 22.5. |
| `settings` | app options such as the budget and notification times. |

Three worth a little more explanation:

- **`users`** holds one row, created on first run, and every request is treated as coming
  from it (`requireApiAuth` attaches it and checks nothing). There is no registration and no
  password check.
- **`ledger_mains` / `ledger_subs`** are filled from `ledgers.js` only when they are empty,
  so this can never run twice and create duplicates. After that, everything — dropdowns,
  validation, the Overview chart — reads the database. The code is what identifies a
  category, so renaming one keeps all the spending attached to it.
- **`settings`** has a two-part key left over from an earlier design that supported several
  households. The app is now single-owner and the first part is always the same value.

### Rules the database enforces itself

These are not just checks in the app code — the database will reject the write.

- **One active contract** (`idx_contract_single_live`). The database itself prevents a second
  active contract. Contracts in the recycle bin don't count.
- **One contract item, one entry** (`idx_cash_out_service_live`). At most one live debit can
  point at any given item on the contract's list of work, so the same item can't be recorded
  twice. The app catches this first and shows a readable message rather than a raw database
  error.
- **Many entries against one allowance** (`idx_cash_out_allowance_live`). Deliberately *not*
  restricted, unlike the rule above: an allowance is a ceiling that many separate purchases count towards, so limiting
  it to one would break the feature rather than protect it.
- **Deleted items go to a recycle bin.** Five tables (`cash_in`, `cash_out`, `loans`,
  `contract`, `contractor_payments`) mark a row as deleted rather than removing it, and the
  recycle bin can put it back or remove it for good. Permanently deleting a contract is
  blocked while anything still refers to it. The full backup includes deleted rows; the
  spreadsheet export does not.
- **Money is always whole paise.** Every amount is stored as an integer number of paise
  (₹1 = 100 paise), never as a decimal. Converting to rupees happens only for display.

---

## 3. What the contractor is owed

```
owed = the contract value          (0 when no value has been entered)
     − everything paid so far
```

**An example.** Contract value ₹25,00,000, one payment of ₹5,00,000, and a ₹32,000 debit
marked as covered by the contract → **owed is ₹20,00,000**. The ₹32,000 still shows in what
you have spent, but it does not reduce what the contractor is owed. If the contractor has
been paid more than the contract value, the figure goes negative and the app says
"Overpaid by ₹X" rather than showing a due amount.

**Marking a debit as covered by the contract changes no figure.** It is a label recording
that the item was part of the contract, nothing more. `cash_out.contract_stated_paise` is
an unused column left in place so that old backups still load; nothing writes it, and rows
that already hold a value do not affect what is owed either.

**Both contract figures are optional.** A contract with no value entered counts as 0 towards
the total and 0 towards what is owed, while payments against it still count as money spent.

**The contract value can be worked out rather than typed.** Rate per square foot times
measured area. Both parts are optional and can be changed at any time — the rate is fixed
when the contract is signed, the area isn't known until the building is measured. When both
are present, the result is written into the contract value itself, so everything downstream
keeps reading the one figure it always read. A `pricingMode` field (`rate`, `typed` or
`none`) tells the screens which it is, so a worked-out figure is never shown as one the
owner typed. Because it is stored rather than recalculated
each time, a restored backup can leave it out of step; the Overview checks catch
that, and re-saving the contract fixes it.

**Allowances are shown, never settled.** An allowance is a ceiling the contract sets for
something like flooring. Plannr creates none of them — every one is entered by the owner.
What has been spent against it is added up from actual entries, and the difference is
displayed. Whether an overrun comes off a later payment is a decision the owner makes on
the day, so **no allowance figure affects what is owed or any Overview total.** An
allowance set as a rate per square foot with no area recorded has no rupee ceiling at all,
and says so rather than inventing an area.

**Balances vs date ranges — worth knowing.** What is owed, and total paid, are balances:
always the full history. The chart and the spent/paid figures follow the date range you
pick. So narrowing the range never changes what is owed. The budget bar does not follow the
range either: its fill, its "Spent" caption and its "left of / over total budget" label always
use the whole project's spend, even with a range set (F4 option (b)), and so does the PDF's
budget line.

---

## 4. The Overview figures

The Overview reports six figures:

| | |
|---|---|
| A | total contract value (full history) |
| B | paid to contractors (selected range) |
| C | spent by yourself (selected range) |
| D | total spent — B + C (selected range) |
| E | loans received (full history) |
| F | owed to contractors (full history; negative if overpaid) |

Plus the chart — 24 distinctly coloured categories, a "Custom/Uncategorized" slice for
one-off categories, and a generated colour for any category added beyond the 24 so it never
reuses an existing one — and the budget.

**Where they appear.** The Overview screen shows C, B, D and F. A and E are not shown
separately on screen, though A decides whether the owed block appears at all. The PDF shows
all six. Contractor Payments shows "Remaining", which is the same calculation as F.

### Checks that the numbers add up

Every figure is reported exactly as calculated. These checks only detect and report
problems — they never quietly change anything:

- **`orphanedContractorPayments`** — payments whose contract has been deleted. The money
  still counts as spent, but not towards the contract total or what is owed.
- **`overOffset`** — payments to the contractor exceed the contract value.
- **`contractPriceDerivation`** — a contract priced by rate times area whose stored value no
  longer matches the two. Re-saving the contract fixes it.

If any of these trip, a banner appears on the Overview. The figures themselves are left
alone. There are no checks over contract items or allowances: items carry no figures, and
going over an allowance is a normal thing to happen, not an error.

---

## 5. Running the tests

- **`npm test`** — the main suite, using Node's own test runner with no test framework.
  Two things protect the real database: each test file points `PLANNR_DB` at its own
  temporary database before anything loads, and the runner checks `data/plannr.db`'s
  timestamp before and after the whole run and fails if it changed.
  It runs in two passes. The first runs every test file against `server.js`. The second runs
  the 28 files that use `test/helpers.js` again, against the phone's own API code
  (`public/local-api.js`, loaded in Node by `test/shim-target.js`). Tests that are known to
  differ on the phone are listed, each with a reason, in `test/phone-code-differences.json`;
  any other failure fails the run, and so does a listed test that starts passing.
- **`npm run test:ui`** — visual checks against `server.js`: chart colours, table layout,
  large amounts not being cut off, and saving with no changes doing nothing.
- **`npm run test:static-hosting`** — runs a real `local-server.js` process against an empty
  database, which is what a fresh install looks like, and drives it in a real browser.
  Covers links behaving correctly when files are served plainly, the category CSV export
  and import round trip including every rejection case, and the save/confirm flow on all
  four file-producing paths in Data Backup.
- **`npm run test:backup-crypto`** — round-trips the encrypted backup through the real code.
- **`npm run test:offline`** — offline first: every page in a real browser with no connection
  (outside requests blocked and recorded, `navigator.onLine` false). Logs, edits and deletes an
  entry, downloads both backups and presses the PDF button; fails on any outside request.
  `test/offline.test.js` (in `npm test`, both passes) covers the same at the code level.
- **`npm run test:db-adapter-kvvfs`** — the database adapter contract suite
  (`test/adapter-contract.mjs`) on the phone's sqlite-wasm/localStorage adapter in Chromium, plus
  a replaced database surviving a reopen and a refused replace leaving localStorage untouched.
  The same cases run on the Node adapter in `npm test` (step 1.4 B1–B2).
- **`npm run test:backup-roundtrip`** — the phone's backups rebuild the app exactly: fill with
  the fixture, back up (JSON and encrypted), wipe, restore, compare every table row by row;
  the Recycle Bin then lists the fixture's deleted rows.
- **`npm run test:storage-limit`** — the phone's storage limit, measured in Chromium (the
  phone's database lives in WebView localStorage: about 10 MB, roughly 12,000 entries), the
  storage meter on Data Backup (warnings at 70% and 90%), and "Storage is full" (never
  "Something went wrong") when a save hits the limit, with the data left intact.
- **`npm run test:palette`** — renders the real Overview chart, reads the colours back out
  of it, and checks every pair is far enough apart to tell apart. It replaced a check that
  only compared colour *names*, and so passed while two pale greens sat side by side in the
  legend.
- **`npm run test:ledger-picker`** — the searchable category picker: every category in
  exactly one group, search matching both main and sub-categories, and — the part that
  matters — that picking through the panel leaves the underlying form control holding the
  right value. Plus how it behaves at phone width.
- **`npm run test:disclosure`** — the "what's this" toggles: closed on load, opening to real
  text, reachable by keyboard, and nothing overflowing at 390px wide. This guards the one
  way the component can fail silently — text that is both hidden and unreachable has been
  deleted, not tucked away.
- **`npm run test:contract-layout`** — Contract Details at 390px wide: optional fields in
  the collapsed block and core ones not, the allowance table hidden when empty, and nothing
  overflowing.
- **`npm run test:contract-phase-a`** — Contract Details in a real browser: the worked-out
  total appearing and disabling the typed field, the expected completion date, entering
  allowances by hand, and recording spending against one. Fails on any console error.
- **`npm run test:runtime-mode`** — which backend answers `/api` in each of the four cases
  (in the app or a browser, `server.js` or plain files): inside the app always the in-app
  database, with no probe request.
- **`npm run test:modal-focus`** — the confirm and choice dialogs keep keyboard focus inside
  while open and give it back to the control that opened them (finding F18).
- **Database upgrades from every past version** (part of `npm test`, step 1.4 B4).
  `test/fixtures/schema-history/` holds one small database for every schema `db.js` has ever
  built (8 of them, user_version 1 and 2, made-up rows only), plus the old migration runner
  (`db.js` and `ledgers.js` exactly as at 0e7b70b). `test/migration-equivalence.test.js`
  upgrades each one with the old runner and the new `await init()`, and compares
  the results: schema, user_version and a checksum of every table.
  Both also make the same writes in the same order (step 1.4 B5).
  `test/migration-legacy-shapes.test.js` does the same for made-up databases in shapes older than
  any in git history (user_version 0, and 1 with a second household; `test/fixtures/legacy-shapes/`,
  made by `make-legacy-shapes.js`), which reach the oldest parts of `legacyInit()` (step 1.4 B6, B8).
  `test/migration-faults.test.js` makes each upgrade fail at every write and checks the data is
  unchanged, the safety snapshot is there and the next start finishes. The fixtures are made by
  `node test/fixtures/schema-history/make-fixtures.js` (by hand, from git history; see its
  header); a fixture file that changes fails the tests.
- **One request at a time** (part of `npm test`, step 1.4 B5). `test/request-queue-wiring.test.js`
  (both passes): every `/api` route goes through the request queue except the Overview PDF's render,
  a request waits while the queue is held, and an error in a route still gets its usual answer.
  `test/request-queue.test.js` covers the wiring itself and the PDF split; `test/db-init-async.test.js`
  that `init()` really awaits its database calls. `npm run test:backup-roundtrip` sends a write
  during an encrypted restore on the phone code: it must wait and be kept.
- **`npm run test:slow`** — the same failure check for the user_version 1 fixtures (about 350
  failure points, half a minute), including several starts after each failure. It pins the one
  known limit of the old upgrade code (§8). `test/upgrade-retry.test.js` (in `npm test`) checks
  the two fixes it led to directly.
- **Safe updates** (part of `npm test`): `test/release-guards.test.js` fails if the app id or
  the page origin (`https://localhost`) would change — either would open an empty database
  after an update — or if the release key could be committed. `npm run release:android` runs
  all of the above before it builds a release (`docs/RELEASE.md`).
- **On a phone:** what no browser test can prove (where the WebView keeps the data, the real
  storage limit, Auto Backup, airplane mode, updating over the old version) is a manual
  checklist: `docs/PHONE-TEST-CHECKLIST.md`.

---

## 6. Getting data back

- **A bad edit, or data lost.** The full backup on `/data-backup` exports and re-imports
  every table including deleted rows, with all the links between them intact. Importing
  checks the whole file first, takes a snapshot of what's there, then replaces everything in
  one step — and rolls back if anything fails. For a single row, the recycle bin restores
  it.
- **Safety snapshots on the phone.** Before a JSON restore, an encrypted restore or a database
  upgrade, the app copies the current data into its private folder,
  `Directory.Data/safety-snapshots/` (`public/safety-snapshots.js`), and checks the copy before
  going ahead. Only the newest 3 are kept; older ones are deleted only after the new one is
  safely written. The one taken before an upgrade that has not finished (it failed, and the app
  is being started again) is never deleted until an upgrade finishes; it is named in
  `safety-snapshots/plannr-upgrade-pending.json`. They are gzip-compressed (`.json.gz`, `.db.gz`; open with `gunzip`). There is
  no screen to restore one: they are for recovery with `adb` on a debug build. They are not in
  Android's Auto Backup; they stay on the phone. The storage move's own snapshots
  (`plannr-pre-move-*`, `plannr-old-copy-*`, `plannr-pre-move-back-*`) are never deleted and do not
  count until the move is confirmed on the Data Backup page; after that, from the next snapshot written, the newest 3 snapshots in total remain. The one just written is never deleted, and a move back makes the move unconfirmed again (finding Q12 in `docs/security-quality-review-2026-11-21.md`).
- **Android Auto Backup** is on, limited to the database file (`plannrSQLite.db` and its
  journal), the marker that says which storage is in use (`plannr-storage.json`), and the
  WebView's localStorage (the data before the move, or the old copy while it is kept)
  (`android/app/src/main/res/xml/backup_rules.xml` for Android 6-11,
  `data_extraction_rules.xml` for 12+; keep them identical). All of it must stay under Android's
  25 MB limit; `npm run test:storage-limit` checks this, and the Data Backup page shows the
  estimate.
- **A category edit gone wrong.** Every category CSV import forces an encrypted backup
  first, and you have to confirm you have it — a dialog names the exact file — before the
  import will run. An import that would remove a category still used by recorded spending is
  rejected outright, with nothing partly applied.
- **A database update that refuses to start.** Two updates in `db.js` can destroy data, and
  both stop and explain themselves rather than proceeding quietly: one clears out old
  spending when the category list is replaced, and one removes the unused price column from
  the contract's list of work. Each needs explicit approval — an environment variable on
  desktop (`PLANNR_ALLOW_TAXONOMY_WIPE=1`, `PLANNR_ALLOW_SERVICE_PRICE_DROP=1`) or a setting
  on Android, which has no environment variables. **Only approve one after exporting a
  backup.** Both print what is at stake first, and both are covered by tests that check they
  refuse, that nothing is lost when they refuse, and that they don't run twice
  (`test/_taxonomy-guard-fixture.js`, `test/_service-price-guard-fixture.js`).
- **Encrypted copies of the whole database (desktop only).** `backup-db.js` writes a
  consistent encrypted copy when `PLANNR_BACKUP_PASSPHRASE` is set; `decrypt-db.js` reads it
  back. This is for a `server.js` install — the Android app uses its own encrypted export
  and import instead.

### The five kinds of file `/data-backup` produces

- **Full backup (JSON)** — every table (entries including deleted rows, categories, saved
  custom names, people, settings) plus the next-id counters, with the links between them
  preserved; format v2, defined once in `backup-format.js` for both backends. Restoring it on a
  new phone rebuilds the app exactly. Older v1 files (no categories or people) still restore
  and leave the phone's own categories as they are. Old login password hashes are never exported.
- **Encrypted backup** — the same thing, encrypted with AES-256-GCM under a passphrase you
  choose (`backup-crypto.js`). On Android
  both saving and restoring go through the system share sheet; in a browser it is a plain
  download.
- **Category list (CSV)** — the 24 categories and their sub-categories. Renaming is fine and
  keeps existing spending attached, because a category is identified by its code. Adding is
  fine. Removing is only allowed for categories with no spending against them.
- **Spreadsheet export (CSV)** — one file per table, amounts in rupees, live rows only. For
  reading and printing; this one **cannot** be imported back.
- **Overview PDF** — four versions (full, chart, table, categories) in light or dark.

### Guards on the scripts that can destroy data

`server.js` uses `data/plannr.db` by default, which is correct — in desktop mode that *is*
the app. Every other script goes through `db-guard.js`, which prints the full path it is
about to write to and **refuses the live database** unless you pass
`--i-really-mean-the-live-db`. Forgetting to set `PLANNR_DB` counts as the live database, so
it cannot be hit by accident.

```sh
PLANNR_DB=/tmp/x.db npm run reset-db                          # wipe a copy (safe)
node reset-db.js --confirm --i-really-mean-the-live-db        # wipe the LIVE desktop database
```

`reset-db.js` reads the list of tables from the database itself rather than a hardcoded
list, so a new table can't be silently missed, and checks the links between tables are
intact afterwards. `--confirm` confirms you meant it; the guard confirms which database.
There is deliberately **no reset button inside the app**.

---

## 7. Decisions made on purpose

- **One active contract**, enforced by the database rather than only the screens. Contract
  Details edits in place once a contract exists.
- **No login and no accounts.** An earlier design supported several households; it was
  deliberately reduced to one owner, because this is for one person's own project and not a
  hosted service. The two-part key in `settings` is the one visible remnant.
- **Some unused columns are kept on purpose** (`cash_out.phase` and `subpart`,
  `users.password_hash`, the contract's free-form amount). Removing a column means rebuilding
  the table, which is not worth the risk for no gain.
- **One column was removed rather than left unused** — the per-item price on the contract's
  list of work. Leaving it would have meant the form kept asking for a price the contract
  does not set, and every answer would have been invented. Removing it is what removes the
  question. The update refuses to run if any item actually holds a price, lists them, and
  saves them into `settings._archived_service_prices_v1` on an approved run, so they survive
  in backups.
- **One line on screen, the rest behind a toggle.** Every section is a heading, one line of
  explanation, and the control. Anything that matters but doesn't fit that line goes into a
  collapsible "what's this" (`<details class="wt">`, styled once in `styles.css`). Using the
  browser's own `<details>` means no JavaScript, keyboard and screen-reader support for
  free, and nothing that the app's content-security policy would block. Two rules keep it honest: a destructive action states what it
  destroys in the open, never behind the toggle; and error messages are exempt, because they
  only appear when something has already gone wrong and need to be specific.
- **Renaming categories is not the same as replacing them.** Five category names were
  originally copied from one particular agreement or named one region's supplier. They now
  ship with generic names, and an update renames them on databases that already exist (`_migrated_generic_ledger_names_v1`). That
  update needs no approval because it destroys nothing: no row is deleted and no code
  changes, and the code is what identifies a category — so every entry still points where it
  always did. Each rename matches the old name as well as the code, so a name the owner has
  already changed is left alone.
- **The worked-out contract value is stored, not recalculated.** Rate times area is written
  into the contract value rather than computed every time it is read, so everything
  downstream keeps reading the one figure it always read. The cost is that it can drift out
  of step, which is why the Overview check for it exists.
- **What has been spent against an allowance is added up, never typed.** A "spent so far"
  field would be exactly the invented number that got the per-item price removed.
- **The category picker sits on top of a normal form control, it doesn't replace one.**
  `createLedgerBrowser` in `plannr-ui.js` draws the visible part; the underlying `<select>`
  stays in the page, hidden (`.lb-native`), and is still what holds the value. Every
  selection writes to it and triggers the usual change event, which is why nothing else
  needed rewriting. **Do not "tidy this up" by deleting the select.**
- **The picker's grouping is one list in one place** — `LEDGER_GROUPS` in `plannr-ui.js`. A
  category outside every range falls into a trailing "Other" group rather than disappearing,
  because the CSV import can add a 25th.
- **Chart colours are calculated, not chosen by hand.** Both sets of colours come from
  `test-ui/derive-palette.js`, which pushes them as far apart as possible while keeping each
  close to the colour it replaces. The PDF's colours are closer together than the screen's on
  purpose — it keeps to a single amber family, and hue is what separates the categories
  there. **Editing a colour by hand and skipping the tool will not be caught by review, only
  by `npm run test:palette`.**
- **Loan interest is ordinary spending**, recorded under category 22.5 so it counts in the
  total. The rate stored against the loan drives no calculation, so nothing is double
  counted.
- **The category list is data, not code.** `ledgers.js` only supplies the starting values;
  the database is what everything reads, specifically so the owner can change categories over
  the life of a real project without anyone editing code.
- **One request at a time.** Every `/api` request runs through one queue (`core/request-queue.js`,
  step 1.4 B5), on the dev server and in the app. The database calls are becoming async, and two
  requests running into each other can lose a write: one landing inside another's transaction and
  rolled back with it, or a save wiped by a restore running at the same time. There is one user, so
  waiting costs nothing that matters. The one exception is the Overview PDF: its page is built inside
  the queue and rendered outside it, so a PDF does not hold up the next request.
- **One copy of the route code, two thin hosts.** Every `/api` route except the dev server's
  `/api/health` lives once in `core/` (cross-platform plan steps 1.3 and 1.4), and both
  `server.js` and `public/local-api.js` run it. What
  has to differ by platform (the PDF renderer, the safety snapshots, the backup encryption's
  scrypt, restoring the database) reaches the core as services (`core/host.js`), so the core
  never imports Express, Playwright or Capacitor. The Android app still runs no Node code:
  `sync-public-modules.js` copies `core/` and the shared root files (`db.js`, `repo.js`,
  `backup-format.js`, `request-rules.js` and others) into `public/`. Edit them at the root or
  in `core/`, never in `public/`.

---

## 8. What isn't done

- **Phase 2's phone-only checks passed on an Android 16 emulator, not yet on the user's
  phone**: the save-and-share path for backups and the PDF, the WebView storage folder and
  real limit, safety snapshots in the app's folder, updating over the old version, Auto Backup
  and restore, airplane mode, and a build without the INTERNET permission. Results and what to
  repeat on the phone: `docs/PHONE-TEST-CHECKLIST.md`.
- **A phone that has not moved its data keeps it in `localStorage`**, which has a fixed size
  limit, and where the last few seconds of saves can be lost if Android kills the app (measured
  on the emulator; the database stays consistent; the Data Backup page says so, finding Q2).
  The move to a database file of its own is built (step 1.4, `docs/step-1.4-storage-plan.md`):
  Data Backup → **Move to the new storage**. It has not been run on the owner's real data yet.
- **The owner still has to make the second offline backup copy of the release key**
  (`docs/release-plan.md` §1.3).
- **The owner's phone moves from the debug build to the release build once, by the switch round
  (decided; not done yet).** A release APK cannot be installed over a debug build, and that phone
  holds the real data on a debug build. The owner does the round by hand: back up, prove the
  restore on the emulator, uninstall the debug app, install the release APK, restore, verify
  (`docs/release-plan.md` §6; check boxes in `docs/PHONE-TEST-CHECKLIST.md`). It is the only
  uninstall and the only restore on that phone. Until it is done, the phone gets debug builds
  only, and only builds signed by the current laptop's debug key install over it; whether to keep
  a copy of that key until then is the owner's call (`SETUP.md` §2). After the round, the phone no
  longer needs the debug key.
- **A database made before 2026-08-23 (user_version 1) whose upgrade fails in its last steps
  needs two starts.** The next start shows an error once ("no such column:
  contract_allowance_id"); the start after that finishes the upgrade. Nothing is lost, and the
  safety snapshot from before the upgrade is kept until it finishes. Databases made since then
  (every phone install) are not affected. Pinned by `npm run test:slow`; making those steps safe
  to run again is still to do (`docs/step-1.4-storage-plan.md`, B4).
- **Reminders arrive late unless "Alarms & reminders" is allowed** for Plannr (off by default on
  Android 14+). Home offers a button for it when a reminder time is added, and again each time
  Home opens while it is not allowed. Plannr never opens that settings screen by itself.
- **Typed but unsaved input is lost when Android's Back leaves a page** (finding F17). Left for
  1.0.0 (the owner's decision, 2026-12-19). Planned for later: the official `@capacitor/app`
  plugin, whose `backButton` event lets the page ask before it is left. It is a new dependency, so
  it comes in its own pull request; which pages ask, and the question's wording, are the owner's
  to choose (`docs/security-quality-review-2026-11-21.md` section 14).

---

## 9. Troubleshooting, by symptom

### A save "succeeded" but the value isn't in the database

Every change is written straight into `data/plannr.db` in desktop mode, which runs with
`journal_mode = DELETE` — so there are no separate side files that a copy could leave
behind. If you are looking at a very old install that
still has a `data/plannr.db-wal` file alongside it, the cause was copying `plannr.db` on its
own — copy all the files together.

### A backup "downloaded" on Android but you can't find the file

Check you actually finished the share sheet Android shows after the backup is written. The
file is written to the app's own storage and handed to whichever app you pick (Files, Drive
and so on). It does not land in a Downloads folder the way a browser download would.

### A category CSV import was rejected

The error names exactly which codes are wrong and why: a duplicate code, a badly formed one
(main categories must be `N.0`, sub-categories `N.M` under an existing main), a
sub-category whose main isn't in the file, or — most often — a code missing from your edited
file that still has spending recorded against it. Add that code back, even just to rename
it, rather than deleting it; or move the affected entries to another category first.
