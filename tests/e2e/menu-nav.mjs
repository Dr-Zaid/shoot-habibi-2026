/**
 * How a test or a screenshot tool walks the menus (src/ui/menu/): real key presses and clicks on what is on screen, and a wait for the
 * screen it should lead to. Shared by the end-to-end tests and tools/menu-shots.mjs, so a selector that breaks is noticed in both.
 *
 * The menus show themselves only on an address without ?mode=, ?seed= and the like; `?menu=1` asks for them beside those.
 */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The name of the open screen ('none' while the game is being played). */
export const screenOf = (page) => page.evaluate(() => document.getElementById('menu')?.dataset.screen ?? '');

export async function waitScreen(page, name, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if ((await screenOf(page)) === name) return;
    await sleep(60);
  }
  throw new Error(`timeout waiting for the menu screen "${name}" (it is "${await screenOf(page)}")`);
}

/** Presses a key, then waits for the screen it should open (or not at all). */
export async function pressKey(page, code, screen) {
  await page.keyboard.press(code);
  if (screen) await waitScreen(page, screen);
}

/** Clicks a menu button by its id, or one value of a choice. */
export async function clickItem(page, id, value) {
  const sel = value === undefined ? `#menu button[data-f="${id}"]` : `#menu button[data-f="${id}"][data-v="${value}"]`;
  await page.click(sel);
}

/** The values of a choice as shown, the present one marked with a star: "3 min,5 min*,8 min". */
export const choiceText = (page, id) =>
  page.evaluate((i) => [...document.querySelectorAll(`#menu button[data-f="${i}"][data-v]`)].map((b) => `${b.textContent}${b.getAttribute('aria-pressed') === 'true' ? '*' : ''}`).join(), id);

/** Nothing covers the pitch: the menus are closed, as the page itself draws them. */
export const menusClosed = (page) =>
  page.evaluate(() => {
    const m = document.getElementById('menu');
    return m.dataset.screen === 'none' && getComputedStyle(m).pointerEvents === 'none' && window.__game.lobbyHidden;
  });

/** Choices of an earlier visit, put in place before the page loads. */
export const remember = (context, options) =>
  context.addInitScript((o) => {
    try {
      if (!localStorage.getItem('shoot-habibi.options')) localStorage.setItem('shoot-habibi.options', JSON.stringify(o));
    } catch {}
  }, options);
