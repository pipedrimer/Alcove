#!/usr/bin/env node
/** Installs the website's packages if needed and starts it on http://localhost:5173. */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const web = fileURLToPath(new URL('../apps/web/', import.meta.url));

function npm(args) {
  const { status } = spawnSync(`npm ${args}`, { cwd: web, stdio: 'inherit', shell: true });
  if (status !== 0) process.exit(status ?? 1);
}

if (!fs.existsSync(new URL('../apps/web/node_modules/', import.meta.url))) npm('ci');
npm('run dev -- --open');
