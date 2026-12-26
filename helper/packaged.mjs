// Only for the helper that comes inside the Mac app. The app can be replaced or removed while the helper runs:
// after an upgrade it starts again from the new copy, and once the app is gone it takes itself out of launchd.
// The library is outside the app, and nothing here touches it.
import { spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';

const EVERY = 10000, GONE = 60000, PATIENCE = 15 * 60000;

// info: a file of the app that changes with every version. label: this helper's name in launchd. busy: is something being drawn? stop: ends the drawing tools.
export async function follow({ info, label, busy, stop, log }) {
  const mark = async () => { try { const s = await fs.stat(info); return `${s.ino}/${s.size}/${s.mtimeMs}`; } catch { return ''; } };
  const leave = why => { log(why); stop(); process.removeAllListeners('SIGTERM'); spawnSync('/bin/launchctl', ['bootout', `gui/${process.getuid()}/${label}`]); process.exit(0); };
  process.on('SIGUSR2', () => leave('uninstalled, stopping'));       // sent by Homebrew when the app is uninstalled, not when it is upgraded
  const first = await mark(); let gone = 0, changed = 0;
  setInterval(async () => {
    const now = await mark();
    if (!now) { gone ||= Date.now(); if (Date.now() - gone > GONE) leave('the app is gone, stopping'); return; }
    gone = 0; if (now === first) return;
    changed ||= Date.now(); if (Date.now() - changed < EVERY / 2) return;      // still being copied, perhaps
    if (await busy() && Date.now() - changed < PATIENCE) return;               // a picture under way is finished first
    log('a new version is here, starting again'); process.exit(0);             // launchd starts it again from the new copy
  }, EVERY).unref();
}
