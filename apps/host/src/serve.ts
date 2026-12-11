// Run the Live server without Electron (for testing, or on any computer with Node).
// Usage: node apps/host/dist/serve.cjs [--port 7777] [--static apps/web/dist-host]
import path from 'node:path';
import os from 'node:os';
import { createLiveServer, lanAddresses } from './server';

const args = process.argv.slice(2);
const arg = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const port = Number(arg('--port') ?? 7777);
const staticDir = arg('--static') ?? path.resolve(__dirname, '../../web/dist-host');
const stateFile = arg('--state') ?? path.join(os.homedir(), '.azworship-host', 'live-state.json');

const srv = createLiveServer({ port, staticDir, stateFile, log: (m) => console.log(new Date().toLocaleTimeString(), m) });
srv.listen().then(() => {
  console.log(`Host console: http://localhost:${port}/#/host`);
  for (const a of lanAddresses(port)) console.log(`Phones (${a.name}): ${a.url}/live?s=${srv.state.session}`);
}).catch((e) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${port} is already in use (is AZWorship Host already open?)` : e);
  process.exit(1);
});
const stop = () => void srv.close().then(() => process.exit(0));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
