import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import zlib from 'node:zlib';
import { logServerError, showStartError } from './errorLogFile';

export interface EmbeddedAsset {
  mime: string;
  gzBase64: string;
}

export const STANDALONE_APP_VERSION = '1.6.1';

const DEFAULT_PORT = Number(process.env['PORT'] || 3000);
const MAX_PORT = DEFAULT_PORT + 20;

const STATIC_EXT_RE =
  /\.(?:js|mjs|cjs|css|map|png|jpe?g|webp|gif|svg|ico|woff2?|ttf|eot|json|webmanifest|txt|xml|wasm)$/i;

/** The image models the user downloaded (src/core/pictureHelpers.ts). They are no app files, so the cleanup leaves them. */
const MODEL_CACHE = 'transformers-cache';

// Evicts any previously installed Workbox PWA Service Worker on localhost so EXE upgrades never serve stale assets
const CLEANUP_SW_JS = `
self.addEventListener('install', () => {
  self.skipWaiting();
});
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== '${MODEL_CACHE}').map((k) => caches.delete(k)));
    } catch {}
    try {
      await self.registration.unregister();
    } catch {}
    try {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of clients) {
        if ('navigate' in client) {
          client.navigate(client.url);
        }
      }
    } catch {}
  })());
});
`;

// Client-side cleanup script served at /registerSW.js in standalone mode
const CLEANUP_REGISTER_SW_JS = `
(function () {
  try {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistrations().then(function (regs) {
        regs.forEach(function (reg) {
          reg.unregister().catch(function () {});
        });
      }).catch(function () {});
    }
    if ('caches' in window) {
      caches.keys().then(function (keys) {
        keys.forEach(function (k) {
          if (k !== '${MODEL_CACHE}') caches.delete(k).catch(function () {});
        });
      }).catch(function () {});
    }
  } catch (e) {}
})();
`;

function openInDefaultBrowser(url: string): void {
  if (process.env['VIEWER_NO_OPEN'] === '1') return;
  try {
    if (process.platform === 'win32') {
      const child = spawn('cmd', ['/c', 'start', '', url], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      child.on('error', (err) => {
        logServerError(err, 'start');
        console.log(`  The browser did not open by itself. Open this address: ${url}`);
      });
      child.unref();
    } else if (process.platform === 'darwin') {
      const child = spawn('open', [url], { detached: true, stdio: 'ignore' });
      child.unref();
    } else {
      const child = spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
      child.unref();
    }
  } catch {
    // User can open the URL manually from the console banner
  }
}

async function inspectRunningViewer(
  port: number,
): Promise<{ running: boolean; version?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 750);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: controller.signal,
    });
    if (!res.ok) return { running: false };
    const data = (await res.json()) as { ok?: boolean; app?: string; version?: string };
    if (data?.ok && data?.app === 'viewer') {
      return { running: true, version: data.version };
    }
    return { running: false };
  } catch {
    return { running: false };
  } finally {
    clearTimeout(timer);
  }
}

async function requestOlderInstanceShutdown(port: number): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1000);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/standalone/shutdown`, {
      method: 'POST',
      signal: controller.signal,
    });
    if (!res.ok) return false;
    await new Promise((r) => setTimeout(r, 450));
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function listenOnAvailablePort(
  handler: http.RequestListener,
  startPort: number,
  maxPort: number,
): Promise<{ server: http.Server; port: number }> {
  return new Promise((resolve, reject) => {
    let port = startPort;
    const tryListen = () => {
      const server = http.createServer(handler);
      server.once('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'EADDRINUSE' && port < maxPort) {
          port += 1;
          tryListen();
        } else {
          reject(err);
        }
      });
      server.listen(port, '127.0.0.1', () => {
        resolve({ server, port });
      });
    };
    tryListen();
  });
}

/** Starts Viewer, and says so in plain words when that does not work. */
export async function startStandaloneLauncher(embeddedDist: Record<string, EmbeddedAsset>): Promise<void> {
  try {
    await launch(embeddedDist);
  } catch (err) {
    showStartError(err);
    process.exit(1);
  }
}

async function launch(
  embeddedDist: Record<string, EmbeddedAsset>,
): Promise<void> {
  const existing = await inspectRunningViewer(DEFAULT_PORT);
  if (existing.running) {
    if (existing.version === STANDALONE_APP_VERSION) {
      const url = `http://localhost:${DEFAULT_PORT}`;
      console.log(`Viewer v${STANDALONE_APP_VERSION} is already running — opening ${url}`);
      openInDefaultBrowser(url);
      return;
    }
    console.log(
      `Replacing older Viewer instance (${existing.version || 'unknown'}) on port ${DEFAULT_PORT}...`,
    );
    await requestOlderInstanceShutdown(DEFAULT_PORT);
  }

  const dataDir =
    process.env['VIEWER_DATA_DIR'] ||
    path.join(process.env['LOCALAPPDATA'] || process.env['APPDATA'] || os.homedir(), 'Viewer');
  process.env['VIEWER_DATA_DIR'] = dataDir;
  fs.mkdirSync(dataDir, { recursive: true });
  // Found out now, with a clear message, instead of later when something is saved
  fs.accessSync(dataDir, fs.constants.W_OK);

  process.env['VIEWER_STANDALONE'] = '1';
  process.env['NODE_ENV'] = 'production';

  const { app } = await import('../server');
  // Runs while the browser is still opening
  void import('./redditService').then((m) => m.warmReddit());

  let activeServer: http.Server | null = null;
  app.post('/api/standalone/shutdown', (req, res) => {
    const remote = req.socket?.remoteAddress || '';
    const isLoopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
    if (!isLoopback) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    res.json({ ok: true });
    setTimeout(() => {
      try {
        activeServer?.close();
      } catch {
        // ignore
      }
      process.exit(0);
    }, 100);
  });

  const assetCache = new Map<string, { mime: string; gz: Buffer }>();
  for (const [urlPath, asset] of Object.entries(embeddedDist)) {
    assetCache.set(urlPath, {
      mime: asset.mime,
      gz: Buffer.from(asset.gzBase64, 'base64'),
    });
  }

  const sendAsset = (
    assetKey: string,
    acceptEncoding: string,
    res: import('express').Response,
    immutable: boolean,
  ): boolean => {
    const entry = assetCache.get(assetKey);
    if (!entry) return false;
    res.setHeader('Content-Type', entry.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (immutable) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } else {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
    if (acceptEncoding.includes('gzip')) {
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.send(entry.gz);
    } else {
      res.send(zlib.gunzipSync(entry.gz));
    }
    return true;
  };

  // Serve self-unregistering cleanup scripts for SW routes so upgrades never hit stale Workbox caches
  const sendCleanupWorker = (res: import('express').Response) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Service-Worker-Allowed', '/');
    res.send(CLEANUP_SW_JS);
  };

  app.get(['/sw.js', '/workbox-:hash.js'], (_req, res) => sendCleanupWorker(res));

  // Any other app or dev build that once ran on this localhost port may have left a worker under a
  // different name (e.g. vite-plugin-pwa's /dev-sw.js). Browsers mark worker script fetches with
  // this header, so answer every one with the cleanup worker; a 404 would keep the stale page alive.
  app.use((req, res, next) => {
    if (req.method === 'GET' && req.headers['service-worker'] === 'script') {
      sendCleanupWorker(res);
      return;
    }
    next();
  });

  app.get('/registerSW.js', (_req, res) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.send(CLEANUP_REGISTER_SW_JS);
  });

  app.get(/.*/, (req, res, next) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/auth/')) {
      next();
      return;
    }
    const acceptEnc = String(req.headers['accept-encoding'] || '');
    const cleanPath = req.path === '/' ? '/index.html' : req.path;
    if (assetCache.has(cleanPath)) {
      sendAsset(cleanPath, acceptEnc, res, cleanPath.startsWith('/assets/'));
      return;
    }
    // Never serve index.html as a fallback for missing JS/CSS/media assets (prevents MIME-type blank pages)
    if (cleanPath.startsWith('/assets/') || STATIC_EXT_RE.test(cleanPath)) {
      res.status(404).type('text/plain').send('Asset not found');
      return;
    }
    if (assetCache.has('/index.html')) {
      sendAsset('/index.html', acceptEnc, res, false);
      return;
    }
    res.status(404).send('Viewer assets not found.');
  });

  const { server, port } = await listenOnAvailablePort(app, DEFAULT_PORT, MAX_PORT);
  activeServer = server;
  const url = `http://localhost:${port}`;
  process.env['APP_URL'] = url;

  console.log('');
  console.log('======================================================');
  console.log(`  Viewer v${STANDALONE_APP_VERSION} is running at: ${url}`);
  console.log(`  Local data folder:    ${dataDir}`);
  console.log('  Keep this window open while browsing (close to quit)');
  console.log('======================================================');
  console.log('');

  openInDefaultBrowser(url);
}
