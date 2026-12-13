/** Lets a plain Node tool use this project's TypeScript files (through vite, which the project already has). */
import { runnerImport } from 'vite';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '../../..');
export async function loadTs(path) {
  const { module } = await runnerImport(resolve(ROOT, path), { root: ROOT, configFile: false, logLevel: 'error' });
  return module;
}
