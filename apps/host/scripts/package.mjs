// Builds the server bundle, then an unsigned AZWorship Host .dmg for Apple Silicon Macs.
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
if (!fs.existsSync(path.join(root, '../web/dist-host/index.html'))) {
  console.error('Build the web app for the Host first: npm run build:host -w apps/web');
  process.exit(1);
}
execSync('node scripts/build.mjs', { cwd: root, stdio: 'inherit' });
execSync('npx electron-builder --config electron-builder.json --mac', { cwd: root, stdio: 'inherit', env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' } });
