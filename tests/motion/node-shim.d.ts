/** The few Node.js APIs tests/motion/budget.test.ts uses (the project does not install @types/node). */
declare module 'node:perf_hooks' {
  export const performance: { now(): number };
  export class PerformanceObserver {
    constructor(callback: (list: { getEntries(): { duration: number }[] }) => void);
    observe(options: { entryTypes: string[] }): void;
    disconnect(): void;
  }
}
declare module 'node:v8' {
  const v8: { setFlagsFromString(flags: string): void };
  export default v8;
}
declare module 'node:vm' {
  const vm: { runInNewContext(code: string): unknown };
  export default vm;
}
declare const process: { memoryUsage(): { heapUsed: number } };
