/**
 * The counter-attack the match tests and the screenshot tool play on the real host page with real keyboard events, the same
 * scenario as `counterAttack` in tests/match-human.test.ts (read that for the reasoning), so the two can be compared:
 *   Home player 9 has the ball at (16, -10) and his partner (10) stands at (27, 2.5); everybody else is in the kick-off shape, all
 *   20 others run by the computer at Easy. The person holds D and W (up and to the right) and taps J for 12 steps; when control has
 *   moved to the partner and he has the ball he holds D (runs at goal) for 1.5 s, then holds D and K (Shoot) for two-thirds of a second and lets go.
 *
 * The page is put in manual mode (`__game.manual = true`: it neither steps nor draws by itself, a headless browser being slower
 * than real time) and moved with `__game.advance(1)`, which reads the keyboard once and runs one 60 Hz step, so the keys are
 * pressed and let go on exact steps. Only the keyboard is used for input. The two placing hooks used to set the scene are
 * `match.world.placePlayer`, `match.world.placeBall` and `match.control.refocus`, the calls the unit test makes.
 */

/** A set of held keys, with real Playwright key events sent only when the set changes. */
export function keySet(page) {
  let held = new Set();
  return {
    async hold(...codes) {
      const want = new Set(codes);
      for (const c of held) if (!want.has(c)) await page.keyboard.up(c);
      for (const c of want) if (!held.has(c)) await page.keyboard.down(c);
      held = want;
    },
    async release() {
      await this.hold();
    },
  };
}

/**
 * Sets the scene on a fresh match page (match mode, ?kickoff=0, Easy, one human on the home team) and plays the attempt.
 * `hooks.onPhase(name, summary)` is called when the phase changes; `hooks.beforeStep(phase, step, summary)` before each step
 * (a screenshot tool can stop there), `hooks.afterStep(phase, step, summary)` after each. Returns what happened.
 */
export async function playCounterAttack(page, hooks = {}) {
  const keys = keySet(page);
  await page.evaluate(() => {
    const g = window.__game;
    g.manual = true;
    const m = g.match;
    const A = m.controlled(0);
    m.world.placePlayer(A, 16, -10, 0);
    m.world.placeBall(16.4, -10);
    m.world.placePlayer(10, 27, 2.5, 0);
    m.control.refocus(m);
  });
  const advance = (n = 1) => page.evaluate((k) => window.__game.advance(k, { feed: true }), n);
  let sum = await advance(1); // one step with no keys, as the unit test does
  const out = { scored: false, switchStep: -1, shooter: -1, shotFrom: null, passedToMate: false, steps: 0, phases: [] };
  let phase = 'pass';
  let t0 = 1;
  const enter = async (name, s) => {
    phase = name;
    t0 = s;
    out.phases.push({ phase: name, step: s });
    await hooks.onPhase?.(name, sum);
  };
  await hooks.onPhase?.('pass', sum);
  const scoreBefore = sum.score[0];
  for (let s = 1; s < 900; s++) {
    if (phase === 'pass') {
      await keys.hold(...(s - t0 < 12 ? ['KeyD', 'KeyW', 'KeyJ'] : ['KeyD', 'KeyW']));
      // (Round 7: control is on the partner from the strike and he runs onto the ball by himself while the keys stay as they were; the run starts once he has it)
      if (sum.controlled[0] === 10 && (await page.evaluate(() => window.__game.match.world.ball.owner)) === 10) {
        out.switchStep = s;
        out.passedToMate = true;
        await enter('run', s);
      }
    }
    if (phase === 'run') {
      await keys.hold('KeyD');
      if (s - t0 >= 90) {
        out.shooter = sum.controlled[0];
        out.shotFrom = await page.evaluate((i) => ({ x: window.__game.match.world.players[i].x, y: window.__game.match.world.players[i].y }), out.shooter);
        await enter('shoot', s);
      }
    }
    if (phase === 'shoot') await keys.hold(...(s - t0 < 40 ? ['KeyD', 'KeyK'] : ['KeyD']));
    await hooks.beforeStep?.(phase, s - t0, sum);
    sum = await advance(1);
    await hooks.afterStep?.(phase, s - t0, sum);
    out.steps = s;
    if (sum.score[0] > scoreBefore) {
      out.scored = true;
      break;
    }
    if (phase === 'shoot' && s - t0 > 130) break;
    if (phase === 'pass' && s > 300) break;
  }
  await keys.release();
  out.summary = sum;
  return out;
}
