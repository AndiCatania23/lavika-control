import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
export const cli = process.env.CAROUSEL_CODEX || 'codex';
export const cleanEnv = {
  HOME: process.env.HOME,
  PATH: process.env.PATH,
  USER: process.env.USER,
  TMPDIR: process.env.TMPDIR,
  LANG: 'en_US.UTF-8',
};
export async function quota() {
  const p = spawn(cli, ['app-server'], {
    env: cleanEnv,
    cwd: '/private/tmp',
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const send = (id, method, params = {}) =>
    p.stdin.write(JSON.stringify({ id, method, params }) + '\n');
  const timeout = setTimeout(() => p.kill(), 18000);
  try {
    send(1, 'initialize', {
      clientInfo: { name: 'lavika_editor', title: 'Lavika', version: '1.0.0' },
    });
    for await (const l of createInterface({ input: p.stdout })) {
      const r = JSON.parse(l);
      if (r.id === 1) send(2, 'account/rateLimits/read');
      if (r.id === 2) return r.result?.rateLimits;
    }
  } finally {
    clearTimeout(timeout);
    p.kill();
  }
}
