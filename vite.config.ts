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

const lan = lanAddress();
const root = import.meta.dirname;

export default defineConfig({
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
      },
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
