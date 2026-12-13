/** The cup's other matches, worked out off the page (src/ui/menu/cup-sim.ts): a job in, its result out, one at a time. */
import { simulateTie, type SimJob } from './cup-sim';

interface Job extends SimJob {
  key: string;
}

self.onmessage = (e: MessageEvent<Job>) => {
  const job = e.data;
  try {
    (self as unknown as Worker).postMessage({ key: job.key, result: simulateTie(job) });
  } catch (err) {
    (self as unknown as Worker).postMessage({ key: job.key, error: err instanceof Error ? err.message : String(err) });
  }
};
