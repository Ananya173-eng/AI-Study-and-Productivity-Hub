'use strict';

const net = require('net');
const { spawn } = require('child_process');

const BACKEND_PORT = Number(process.env.BACKEND_PORT || 5000);
const isWindows = process.platform === 'win32';

/**
 * Checks whether a local TCP port is already accepting connections.
 */
function isPortOpen(port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host: '127.0.0.1' });
    socket.setTimeout(800);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('error', () => {
      socket.destroy();
      resolve(false);
    });
  });
}

function spawnNpm(args) {
  if (isWindows) {
    return spawn('cmd.exe', ['/c', 'npm', ...args], { stdio: 'inherit' });
  }
  return spawn('npm', args, { stdio: 'inherit' });
}

async function main() {
  const children = [];
  const backendAlreadyRunning = await isPortOpen(BACKEND_PORT);

  if (!backendAlreadyRunning) {
    console.log(`[dev] Starting Express backend on port ${BACKEND_PORT}...`);
    const backendProc = spawnNpm(['--prefix', 'backend', 'run', 'dev']);
    children.push(backendProc);
  } else {
    console.log(`[dev] Express backend already running on port ${BACKEND_PORT}.`);
  }

  const nextProc = spawnNpm(['run', 'dev:frontend']);
  children.push(nextProc);

  const shutdown = (signal) => {
    for (const child of children) {
      if (!child.killed) {
        try {
          child.kill(signal);
        } catch {}
      }
    }
  };

  process.on('SIGINT', () => {
    shutdown('SIGINT');
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    shutdown('SIGTERM');
    process.exit(0);
  });

  nextProc.on('exit', (code) => {
    shutdown('SIGTERM');
    process.exit(code ?? 0);
  });
}

main().catch((err) => {
  console.error('[dev] Failed to start servers:', err);
  process.exit(1);
});
