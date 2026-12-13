/**
 * Round 7: the running styles, tiredness and the reactions keep every movement bar.
 * The scripted traces never call `runStyle` or `situation` (so their numbers stay exactly what they were); here the same traces
 * run again with the most extreme real players in the team files, very tired, with the head check, the look round off the ball and
 * the gesture after a lost ball fired in the middle of the strides, at 1.65, 1.80 and 1.95 m. The bars are the plan's, unchanged:
 * planted feet slip less than 3 cm, no joint turns more than 25 degrees between two steps, the lean caps (25 degrees over a stride,
 * 30 at any step), nothing through the grass, and the footprints add up to the pelvis's travel (no moonwalk) where the speed is steady.
 */
import { describe, expect, it } from 'vitest';
import { makeSkeleton, type Locomotion } from '../../src/motion';
import {
  TRACE_1,
  TRACE_2,
  TRACE_3,
  TRACE_4,
  TRACE_4_TIGHT,
  TRACE_5,
  TRACE_6_JUMPS,
  TRACE_DRIBBLE,
  TRACE_DRIBBLE_SPRINT,
  TRACE_KNOCKED,
  TRACE_CHIP,
  TRACE_FINESSE,
  TRACE_SHOT_SPRINT,
  runTrace,
  type TraceDef,
} from './traces';
import { contacts, leanAt, maxJointTurn, recordMotion, steady, strideLeans, strides } from './measure';

/** Real players (pace, strength, dribbling, height, build): Relu (quick, small), Kubbini (strong, tall, slow), an ordinary man. */
const PEOPLE = [
  { name: 'quick', pace: 99, strength: 27, dribbling: 85 },
  { name: 'strong', pace: 45, strength: 99, dribbling: 29 },
  { name: 'ordinary', pace: 75, strength: 70, dribbling: 70 },
] as const;
const TRACES: TraceDef[] = [TRACE_1, TRACE_2, TRACE_3, TRACE_4, TRACE_4_TIGHT, TRACE_5, TRACE_6_JUMPS, TRACE_DRIBBLE, TRACE_DRIBBLE_SPRINT, TRACE_KNOCKED, TRACE_CHIP, TRACE_FINESSE, TRACE_SHOT_SPRINT];

/** The trace with a style and the cues: tired all through, the head check and the look round in turns, a lost ball every 2.3 s. */
function styled(def: TraceDef, who: (typeof PEOPLE)[number], id: number, tired: boolean): TraceDef {
  let n = 0;
  return {
    ...def,
    name: `${def.name} [${who.name}${tired ? ', tired' : ''}]`,
    control: (t: number, loco: Locomotion) => {
      def.control?.(t, loco);
      if (n === 0) loco.runStyle(who.pace, who.strength, who.dribbling, id);
      const k = n++;
      const cycle = k % 140;
      loco.situation(who.pace, tired ? 0.02 : 1, cycle > 20 && cycle < 60 ? (60 - cycle) / 60 : -1, k % 137 === 50, k, id, cycle >= 80);
    },
  };
}

describe('running styles, tiredness and reactions keep the bars (Round 7)', () => {
  for (const height of [1.65, 1.8, 1.95]) {
    it(`${height} m: slip, joint turns, lean caps, grass and no moonwalk, for every style, tired or not`, () => {
      const skel = makeSkeleton(height, height < 1.7 ? 0.92 : height > 1.9 ? 1.08 : 1);
      let slip = 0;
      let turn = 0;
      let lean = 0;
      for (const def of TRACES) {
        const steps = runTrace(def);
        PEOPLE.forEach((who, id) => {
          for (const tired of [false, true]) {
            const d = styled(def, who, id * 7 + 3, tired);
            const rec = recordMotion(d, steps, skel);
            for (const k of contacts(rec)) {
              slip = Math.max(slip, k.slip, k.ballSlip);
              expect(k.slip, `${d.name}: ankle, foot ${k.foot} planted ${k.from}..${k.to}`).toBeLessThan(0.03);
              expect(k.ballSlip, `${d.name}: ball of foot, foot ${k.foot} planted ${k.from}..${k.to}`).toBeLessThan(0.03);
            }
            const m = maxJointTurn(rec);
            turn = Math.max(turn, m.deg);
            expect(m.deg, `${d.name}: ${m.joint} at entry ${m.at}`).toBeLessThanOrEqual(25);
            for (const l of strideLeans(rec)) {
              lean = Math.max(lean, l.deg);
              expect(l.deg, `${d.name}: stride ${l.from}..${l.to}`).toBeLessThanOrEqual(25);
            }
            for (let e = 0; e < rec.n; e++) {
              // (bent over, hands on his knees, is a pose he stands in, not a lean of the body: the step cap is for him moving)
              if (rec.speed[e]! > 0) expect(leanAt(rec, e).deg, `${d.name}: entry ${e}`).toBeLessThanOrEqual(30);
              for (let f = 0; f < 2; f++) expect(rec.toeZ[e * 2 + f]!, `${d.name}: entry ${e}`).toBeGreaterThan(-0.005);
            }
            // (the moonwalk bar is the gait's and the dribble's, as in gait.test.ts and dribble.test.ts: after a kick at a run the
            // clock runs quick on purpose until the kicking foot is down, with or without a style)
            if (!def.name.startsWith('kick')) for (const s of strides(rec)) {
              if (!steady(rec, s.from, s.to)) continue;
              expect(s.error, `${d.name}: stride ${s.from}..${s.to}`).toBeLessThan(0.05);
            }
          }
        });
      }
      console.log(`[round7] styles at ${height} m: worst slip ${(slip * 100).toFixed(2)} cm, joint turn ${turn.toFixed(2)} deg, stride lean ${lean.toFixed(1)} deg`);
    }, 300_000);
  }
});
