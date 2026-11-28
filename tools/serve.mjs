import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../dist/', import.meta.url));
const certDir = fileURLToPath(new URL('../.cert/', import.meta.url));
const port = Number(process.env.TOUCHPLAY_PORT ?? 4174);
const useHttps = process.argv.includes('--https');

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('TOUCHPLAY_PORT が不正です。');
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function getLanAddresses(): string[] {
  const nets = os.networkInterfaces();
  const addrs: string[] = [];
  for (const entries of Object.values(nets)) {
    for (const net of entries ?? []) {
      if (net.family === 'IPv4' && !net.internal) {
        addrs.push(net.address);
      }
    }
  }
  return addrs;
}

const handler: http.RequestListener = async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end();
    return;
  }
  try {
    const pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://127.0.0.1').pathname);
    const target = resolve(root, '.' + (pathname.endsWith('/') ? pathname + 'index.html' : pathname));
    if (!target.startsWith(resolve(root) + sep)) {
      res.writeHead(403).end();
      return;
    }
    const info = await stat(target);
    if (!info.isFile()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[extname(target)] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(req.method === 'HEAD' ? undefined : await readFile(target));
  } catch {
    res.writeHead(404).end('Not found');
  }
};

function ensureSelfSignedCert(): { key: Buffer; cert: Buffer } {
  mkdirSync(certDir, { recursive: true });
  const keyPath = resolve(certDir, 'key.pem');
  const certPath = resolve(certDir, 'cert.pem');
  if (!existsSync(keyPath) || !existsSync(certPath)) {
    const sanIps = getLanAddresses().map((ip, i) => `IP.${i + 2}:${ip}`).join(',');
    const ext = `subjectAltName=DNS:localhost,IP.1:127.0.0.1${sanIps ? ',' + sanIps : ''}`;
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
      '-keyout', keyPath, '-out', certPath,
      '-days', '30', '-subj', '/CN=touchplay.local',
      '-addext', ext,
    ]);
  }
  return { key: readFileSync(keyPath), cert: readFileSync(certPath) };
}

const server = useHttps
  ? https.createServer(ensureSelfSignedCert(), handler)
  : http.createServer(handler);

server.listen(port, '0.0.0.0', () => {
  const proto = useHttps ? 'https' : 'http';
  console.log(`Touchplay-Mobile 起動: ${proto}://127.0.0.1:${port}`);
  const lans = getLanAddresses();
  if (lans.length > 0) {
    console.log('スマホから同じWi-Fiで開くURL:');
    for (const ip of lans) {
      console.log(`  ${proto}://${ip}:${port}`);
    }
  }
  if (!useHttps) {
    console.log('※ジャイロセンサーをスマホ実機で試す場合は `node tools/serve.mjs --https` で起動してください。');
  }
  console.log('終了するには Control+C を押してください。');
});
