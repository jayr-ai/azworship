// Bundles the server (with @azworship/core) into plain CommonJS for Node and Electron.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const common = { bundle: true, platform: 'node', format: 'cjs', target: 'node20', external: ['electron'], logLevel: 'warning' };
await build({ ...common, entryPoints: [path.join(root, 'src/serve.ts')], outfile: path.join(root, 'dist/serve.cjs') });
await build({ ...common, entryPoints: [path.join(root, 'src/main.ts')], outfile: path.join(root, 'dist/main.cjs') });
console.log('host built');
