// How the browser tests start their browser: always headless. On a Mac they draw on the graphics chip (software drawing took 35 s to load
// one page on a busy machine, and the waits for a room code ran out). E2E_SOFTWARE=1 forces software.
import { createRequire } from 'node:module';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
const { chromium } = createRequire(import.meta.url)('playwright-core');

function find(prefix, names) {
  const cache = join(homedir(), 'Library', 'Caches', 'ms-playwright');
  if (!existsSync(cache)) return null;
  for (const n of readdirSync(cache).filter((x) => x.startsWith(prefix)).sort().reverse())
    for (const sub of readdirSync(join(cache, n))) for (const bin of names) if (existsSync(join(cache, n, sub, bin))) return join(cache, n, sub, bin);
  return null;
}

export function launch() {
  const common = ['--mute-audio', '--ignore-gpu-blocklist', '--disable-features=WebRtcHideLocalIpsWithMdns'];
  const shell = process.env.CHROMIUM_PATH ?? find('chromium_headless_shell-', ['chrome-headless-shell', 'headless_shell']);
  if (!shell) throw new Error('No Chromium found under ~/Library/Caches/ms-playwright');
  // The headless shell, not the full browser: in the full browser's new headless mode most phones never got a direct link to the computer
  // (2 of 8 against 8 of 8, measured 2026-12-13). On a Mac the shell still draws on the graphics chip; elsewhere, or with E2E_SOFTWARE=1, in software.
  const chip = process.platform === 'darwin' && !process.env.E2E_SOFTWARE;
  console.log(`browser: headless shell, ${chip ? 'graphics chip' : 'software drawing'}`);
  return chromium.launch({ executablePath: shell, headless: true, args: [...(chip ? ['--use-angle=metal'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']), ...common] });
}
