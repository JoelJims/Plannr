// Where the desktop app keeps its data (step 1.4 D2; docs/step-1.4-storage-plan.md §1.3).
//
// The desktop app's database is `plannr.db` in Electron's userData folder, the folder Electron's
// app.getPath('userData') gives: the system's per-user application data folder plus the app's name.
// The app's name there is the package name, "plannr" (confirmed by the installed trial on Windows 11
// on 2026-12-19; electron-builder.yml's productName "Plannr Trial" is not part of it):
//   - Windows: %APPDATA%\plannr (C:\Users\<you>\AppData\Roaming\plannr)
//   - macOS:   ~/Library/Application Support/plannr
//   - Linux:   $XDG_CONFIG_HOME/plannr, or ~/.config/plannr when it is not set (or not absolute,
//              as the XDG Base Directory rules say)
// Keep "plannr" or move to "Plannr" everywhere is the owner's open decision
// (docs/cross-platform-plan.md §10). On Windows both name the same folder.
// A plain function of the system, the environment and the home folder, so it can be checked for all
// three systems on any one machine. Nothing calls it yet: it is wired in with Electron (Phase 4),
// which then passes the path to the node-sqlite adapter (db-adapter-node.js).
//
// It never names the dev server's file (data/plannr.db in the project): the desktop app starts empty
// and is filled from a backup file. Node only; not copied to public/.

import os from 'node:os';
import path from 'node:path';

export const APP_NAME = 'plannr';
export const DB_FILE = 'plannr.db';

/**
 * The userData folder for `platform` ('win32' | 'darwin' | 'linux'). Options: { platform, env,
 * homedir, appName }, each defaulting to this machine's. Paths use that system's separators.
 */
export function userDataDir({ platform = process.platform, env = process.env, homedir = os.homedir(), appName = APP_NAME } = {}) {
  if (typeof appName !== 'string' || !appName || /[\\/]/.test(appName) || appName === '.' || appName === '..') {
    throw new TypeError('userDataDir: appName must be a plain folder name.');
  }
  if (typeof homedir !== 'string' || !homedir) throw new TypeError('userDataDir: no home folder.');
  if (platform === 'win32') {
    const p = path.win32;
    const appData = env.APPDATA && p.isAbsolute(env.APPDATA) ? env.APPDATA : p.join(homedir, 'AppData', 'Roaming');
    return p.join(appData, appName);
  }
  if (platform === 'darwin') return path.posix.join(homedir, 'Library', 'Application Support', appName);
  if (platform === 'linux') {
    const p = path.posix;
    const config = env.XDG_CONFIG_HOME && p.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : p.join(homedir, '.config');
    return p.join(config, appName);
  }
  throw new Error(`userDataDir: Plannr's desktop app runs on Windows, macOS and Linux, not on "${platform}".`);
}

/** The desktop app's database file: plannr.db in the userData folder. Same options as userDataDir. */
export function desktopDbPath(options = {}) {
  const dir = userDataDir(options);
  const p = (options.platform || process.platform) === 'win32' ? path.win32 : path.posix;
  return p.join(dir, DB_FILE);
}
