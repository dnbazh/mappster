import { spawn } from 'node:child_process';
import { createServer } from 'vite';

async function main() {
  const buildMain = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build:electron:main'], {
    stdio: 'inherit',
  });
  await new Promise((resolve, reject) => {
    buildMain.on('exit', (code) => (code === 0 ? resolve(undefined) : reject(new Error(`esbuild exited ${code}`))));
  });

  const server = await createServer({ server: { port: 5173 } });
  await server.listen();
  const url = server.resolvedUrls?.local[0] ?? 'http://localhost:5173';
  console.log(`[Mappster Electron] Vite dev server running at ${url}`);

  const electronBin = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const child = spawn(electronBin, ['electron', '.'], {
    stdio: 'inherit',
    env: { ...process.env, VITE_DEV_SERVER_URL: url },
  });

  child.on('exit', async (code) => {
    await server.close();
    process.exit(code ?? 0);
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
