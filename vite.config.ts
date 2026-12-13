import { defineConfig } from 'vitest/config';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { networkInterfaces } from 'node:os';
import { resolve } from 'node:path';

/** First private IPv4 address of this machine. The phone needs it because "localhost" on the Mac is not "localhost" on the phone. */
function lanAddress(): string {
  const nets = networkInterfaces();
  const found: string[] = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] ?? []) {
      if (net.family === 'IPv4' && !net.internal) found.push(net.address);
    }
  }
  const isPrivate = (a: string) => /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a);
  return found.find(isPrivate) ?? found[0] ?? '';
}

/** A public build must not carry this machine's network address. */
const lan = process.env.BASE_PATH ? '' : lanAddress();
const root = import.meta.dirname;

/** '/' locally. The public test link lives under a sub-path, so its build sets BASE_PATH, e.g. BASE_PATH=/shoot-habibi-2026/ */
const base = process.env.BASE_PATH ?? '/';

export default defineConfig({
  base,
  plugins: [basicSsl()],
  define: {
    __LAN_ADDRESS__: JSON.stringify(lan),
  },
  server: {
    host: true,
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: true,
    port: 4173,
  },
  build: {
    rolldownOptions: {
      input: {
        host: resolve(root, 'index.html'),
        pad: resolve(root, 'pad/index.html'),
        review: resolve(root, 'review.html'),
      },
      output: {
        // The movement solver (src/motion/, no three.js) gets its own chunk, so its size can be read straight off dist/
        // (tools/check-budgets.mjs: under 100,000 bytes minified). The body (src/render/character.ts) gets its own too
        // (under 60,000 bytes); it imports three.js, which stays in the shared chunk.
        codeSplitting: {
          groups: [
            // the goalkeeper's movements on top of it have a file and a budget of their own (under 30,000 bytes)
            { name: 'goalkeeper', test: /[\\/]src[\\/]motion[\\/]keeper[\\/]/, priority: 1, includeDependenciesRecursively: false },
            // the ball in the air and the standing tackle (Track P: headers, cushions, volleys, the poke) too (under 20,000 bytes)
            { name: 'airmoves', test: /[\\/]src[\\/]motion[\\/]air\.ts$/, priority: 1, includeDependenciesRecursively: false },
            // the small helpers both the movement code and the air movements use: their own chunk, so the two never import each other
            // (a cycle between built chunks left the page black on 2026-12-13); counted in the movement budget
            { name: 'motioncore', test: /[\\/]src[\\/]motion[\\/](math|fk|ik|skeleton|action)\.ts$/, priority: 2, includeDependenciesRecursively: false },
            { name: 'motion', test: /[\\/]src[\\/]motion[\\/]/ },
            // on its own, so that no chunk of ours is both above and below the body's
            { name: 'three', test: /[\\/]node_modules[\\/]three[\\/]/ },
            // only the body itself: its imports (three.js, the motion code) stay in their own chunks
            { name: 'character', test: /[\\/]src[\\/]render[\\/]character\.ts$/, includeDependenciesRecursively: false },
          ],
        },
      },
    },
  },
  test: {
    // A guard against a test that hangs, not a speed check (the timing tests measure on their own): 5 s was often too short while other work loads the machine.
    testTimeout: 30_000,
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
