import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const commands = [
  {
    name: 'Backend',
    cli: resolve('node_modules/tsx/dist/cli.mjs'),
    args: ['watch', 'server/index.ts']
  },
  {
    name: 'Frontend',
    cli: resolve('node_modules/vite/bin/vite.js'),
    args: []
  }
];

for (const command of commands) {
  if (!existsSync(command.cli)) {
    console.error(`Missing ${command.name} CLI: ${command.cli}`);
    process.exit(1);
  }
}

const children = [];
let stopping = false;

function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;

  for (const child of children) {
    if (!child.killed) {
      try {
        child.kill('SIGTERM');
      } catch {}
    }
  }
}

for (const command of commands) {
  const child = spawn(
    process.execPath,
    [command.cli, ...command.args],
    {
      cwd: process.cwd(),
      stdio: 'inherit'
    }
  );

  children.push(child);

  child.on('error', (error) => {
    console.error(`${command.name} error:`, error);
    stop(1);
  });

  child.on('exit', (code) => {
    if (!stopping) stop(code === null ? 1 : code);
  });
}

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));