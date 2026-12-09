import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';

let pgChild: ChildProcess | null = null;

export async function setup() {
  const scriptPath = path.resolve(process.cwd(), 'tests/pgTestServer.mjs');
  const url = await new Promise<string>((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath], {
      cwd: process.cwd(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    pgChild = child;

    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`Timed out waiting for pgTestServer.mjs. stderr: ${stderr}`));
    }, 45_000);

    child.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      const match = text.match(/READY:(postgresql:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });

    child.on('exit', (code) => {
      if (code !== null && code !== 0) {
        clearTimeout(timer);
        reject(new Error(`pgTestServer exited with ${code}: ${stderr}`));
      }
    });
  });

  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = url;
  process.env.USE_EMBEDDED_POSTGRES = 'false';
}

export async function teardown() {
  if (pgChild) {
    pgChild.kill();
    pgChild = null;
  }
}
