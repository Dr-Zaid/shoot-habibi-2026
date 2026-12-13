import { describe, expect, it } from 'vitest';
import { Lesson, TACKLE_HELP_REACH } from '../src/ui/menu/lesson';
import { NO_INPUT, type SimInput } from '../src/sim/world';

/** Finding 12: the lesson's tackle step is won in a few seconds by a beginner, and a miss gets a hint and a quick new try. */
function atTackle(): Lesson {
  const l = new Lesson();
  l.index = 3;
  (l as unknown as { setUp(): void }).setUp();
  return l;
}

/** One step of the lesson's world with this input for the learner. */
function step(l: Lesson, you: SimInput): void {
  l.world.step(l.inputs(you));
  l.after(you);
}

describe('the lesson: win it back', () => {
  it('a beginner who runs at the carrier and taps Tackle when he is close wins it within about 3 seconds', () => {
    const l = atTackle();
    expect(l.step).toBe('tackle');
    let steps = 0;
    let tapped = false;
    while (!l.good && steps < 600) {
      const me = l.world.players[0]!;
      const b = l.world.ball;
      const near = Math.hypot(b.x - me.x, b.y - me.y);
      // a beginner taps once he is about touching distance (a little early is fine), and lets go
      const tap = !tapped && near < TACKLE_HELP_REACH - 0.3;
      if (tap) tapped = true;
      step(l, { ...NO_INPUT, x: 1, shoot: tap });
      steps++;
    }
    expect(l.good).toBe(true);
    expect(steps / 60).toBeLessThan(3);
    expect(l.missed).toBe(false);
  });

  it('a tap far too early shows the hint, and he keeps coming so the next tap near him wins it', () => {
    const l = atTackle();
    step(l, { ...NO_INPUT, shoot: true }); // pressed at once, 7 m away
    step(l, { ...NO_INPUT });
    expect(l.missed).toBe(true);
    // a beginner who mashes Tackle while he runs at him still wins it quickly
    let steps = 0;
    while (!l.good && steps < 600) {
      step(l, { ...NO_INPUT, x: 1, shoot: (steps * (1 / 60)) % 0.6 > 0.3 });
      steps++;
    }
    expect(l.good).toBe(true);
    expect(steps / 60).toBeLessThan(4);
    expect(l.missed).toBe(false);
  });

  it('standing still while he walks past is a miss too, with no long wait', () => {
    const l = atTackle();
    let steps = 0;
    while (!l.missed && steps < 1200) {
      step(l, { ...NO_INPUT });
      steps++;
    }
    expect(l.missed).toBe(true);
    expect(steps / 60).toBeLessThan(8);
  });
});
