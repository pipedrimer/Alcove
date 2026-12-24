import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Keypair } from '@stellar/stellar-sdk';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { handleApi } from './platform/api.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/**
 * The sample platform's Testnet key. The first start creates one in `.env.local`, which git
 * ignores. Without it only the sample platform is unavailable.
 */
async function platformKey(mode: string): Promise<string | undefined> {
  const saved = loadEnv(mode, here, 'PLATFORM_').PLATFORM_SECRET_KEY;
  if (saved) return saved;
  try {
    const keypair = Keypair.random();
    const res = await fetch(`https://friendbot.stellar.org?addr=${keypair.publicKey()}`, {
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    fs.appendFileSync(`${here}.env.local`, `PLATFORM_SECRET_KEY=${keypair.secret()}\n`);
    return keypair.secret();
  } catch (err) {
    console.warn('The sample platform has no key, because Friendbot could not fund one.', err);
    return undefined;
  }
}

/** Runs the sample platform's server inside Vite, as Netlify does in production. */
const platformServer = (secret: string | undefined): Plugin => ({
  name: 'platform-server',
  configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
      if (!req.url?.startsWith('/api/')) return next();
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const answer = await handleApi(
        new Request(new URL(req.url, 'http://localhost'), {
          method: req.method,
          body: chunks.length > 0 ? Buffer.concat(chunks) : undefined,
        }),
        secret
      );
      res.writeHead(answer.status, Object.fromEntries(answer.headers));
      res.end(await answer.text());
    });
  },
});

export default defineConfig(async ({ command, mode, isPreview }) => ({
  plugins: [
    react(),
    tailwindcss(),
    command === 'serve' && !isPreview && platformServer(await platformKey(mode)),
  ],
  server: {
    port: 5173,
    strictPort: false,
    // The app imports config/deployments.json from the repository root.
    fs: { allow: ['../..'] },
  },
  define: {
    global: 'globalThis',
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks: {
          stellar: ['@stellar/stellar-sdk'],
        },
      },
    },
  },
}));
