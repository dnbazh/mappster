import { app, BrowserWindow, ipcMain, dialog, protocol, net } from 'electron';
import path from 'node:path';
import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const isDev = Boolean(process.env.VITE_DEV_SERVER_URL);
const APP_SCHEME = 'app';
const APP_HOST = 'mappster';
const DIST_DIR = path.resolve(__dirname, '../dist');

protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

function isAllowedNavigation(urlString: string): boolean {
  try {
    const parsed = new URL(urlString);
    if (isDev && process.env.VITE_DEV_SERVER_URL) {
      const devOrigin = new URL(process.env.VITE_DEV_SERVER_URL).origin;
      return parsed.origin === devOrigin;
    }
    return parsed.protocol === `${APP_SCHEME}:` && parsed.hostname === APP_HOST;
  } catch {
    return false;
  }
}

function registerAppProtocol(): void {
  protocol.handle(APP_SCHEME, (request) => {
    try {
      const url = new URL(request.url);
      if (url.hostname !== APP_HOST) {
        return new Response('Forbidden', { status: 403 });
      }
      const rawPath = decodeURIComponent(url.pathname);
      const relPath = rawPath === '/' || rawPath === '' ? 'index.html' : rawPath.replace(/^\/+/, '');
      const resolved = path.resolve(DIST_DIR, relPath);
      const normalizedDist = DIST_DIR.endsWith(path.sep) ? DIST_DIR : `${DIST_DIR}${path.sep}`;
      if (resolved !== DIST_DIR && !resolved.startsWith(normalizedDist)) {
        return new Response('Forbidden', { status: 403 });
      }
      return net.fetch(pathToFileURL(resolved).toString());
    } catch {
      return new Response('Bad Request', { status: 400 });
    }
  });
}

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 360,
    minHeight: 600,
    backgroundColor: '#0f1117',
    title: 'Mappster — Minecraft Mapart Studio',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isAllowedNavigation(targetUrl)) {
      event.preventDefault();
    }
  });

  if (isDev && process.env.VITE_DEV_SERVER_URL) {
    void win.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    void win.loadURL(`${APP_SCHEME}://${APP_HOST}/index.html`);
  }

  return win;
}

function sanitizeFilters(
  rawFilters: unknown,
): Array<{ name: string; extensions: string[] }> | undefined {
  if (!Array.isArray(rawFilters)) return undefined;
  const out: Array<{ name: string; extensions: string[] }> = [];
  for (const item of rawFilters) {
    if (
      item &&
      typeof item === 'object' &&
      typeof (item as { name?: unknown }).name === 'string' &&
      Array.isArray((item as { extensions?: unknown }).extensions)
    ) {
      const exts = (item as { extensions: unknown[] }).extensions
        .filter((e): e is string => typeof e === 'string' && /^[a-zA-Z0-9]+$/.test(e));
      if (exts.length > 0) {
        out.push({ name: (item as { name: string }).name.slice(0, 64), extensions: exts });
      }
    }
  }
  return out.length > 0 ? out : undefined;
}

ipcMain.handle(
  'mappster:save-file',
  async (
    event,
    payload: unknown,
  ): Promise<{ saved: boolean; filePath?: string }> => {
    if (!payload || typeof payload !== 'object') {
      throw new Error('Invalid save-file payload');
    }
    const { defaultName, data, filters } = payload as {
      defaultName?: unknown;
      data?: unknown;
      filters?: unknown;
    };
    if (!ArrayBuffer.isView(data)) {
      throw new Error('Invalid binary data in save-file payload');
    }
    const safeName =
      typeof defaultName === 'string' && defaultName.trim().length > 0
        ? path.basename(defaultName.trim())
        : 'mapart.litematic';
    const parentWindow = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const dialogOptions = {
      defaultPath: safeName,
      filters: sanitizeFilters(filters),
    };
    const result = parentWindow
      ? await dialog.showSaveDialog(parentWindow, dialogOptions)
      : await dialog.showSaveDialog(dialogOptions);

    if (result.canceled || !result.filePath) {
      return { saved: false };
    }
    const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    await fs.writeFile(result.filePath, bytes);
    return { saved: true, filePath: result.filePath };
  },
);

app.whenReady().then(() => {
  if (!isDev) {
    registerAppProtocol();
  }
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
