/** The movement guard, seeds 7 to 9: see tests/motion/match-guard.test.ts. */
import { defineMatchGuard } from './guard-lib';

// (seed 10, was 9, 2026-12-13 Track P: seed 9's match now has no keeper dive or hold, which this guard requires; the bars held on it too)
defineMatchGuard([7, 8, 10]);
