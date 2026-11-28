import { app, BrowserWindow, dialog, Menu, session, shell } from 'electron';
import { mkdirSync } from 'node:fs';
import { access, readFile, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import type { Server } from 'node:http';
import { isExternalUrl, isInternalUrl, PREFERRED_PORT } from './protocol';
import { parseSecurityHeaders } from './security';
import { startSiteServer } from './server';

app.setName('BentoPDF Desktop');
const profile = app.commandLine.getSwitchValue('user-data-dir');
if (profile) { mkdirSync(resolve(profile), { recursive: true }); app.setPath('userData', resolve(profile)); }
mkdirSync(app.getPath('userData'), { recursive: true });
let origin = '';
let server: Server | undefined;
const site = app.isPackaged ? join(process.resourcesPath, 'site') : join(__dirname, '../site');

function internal(value: string) { return isInternalUrl(value, origin); }
function openExternal(value: string) {
  if (isExternalUrl(value)) void shell.openExternal(value).catch(() => {});
}

async function createWindow(url = `${origin}/zh/`) {
  const window = new BrowserWindow({
    title: 'BentoPDF Desktop', width: 1360, height: 920, minWidth: 960, minHeight: 640,
    backgroundColor: '#111827', show: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true },
  });
  window.once('ready-to-show', () => window.show());
  window.webContents.setWindowOpenHandler(({ url: target }) => {
    if (internal(target)) void createWindow(target);
    else openExternal(target);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, target) => {
    if (!internal(target)) { event.preventDefault(); openExternal(target); }
  });
  window.webContents.on('will-attach-webview', event => event.preventDefault());
  // Seed the upstream-supported settings key. Custom user providers are preserved.
  window.webContents.on('did-finish-load', () => {
    if (!internal(window.webContents.getURL())) return;
    void window.webContents.executeJavaScript(`(() => {
      try {
        const key = 'bentopdf:wasm-providers';
        const value = JSON.parse(localStorage.getItem(key) || '{}');
        if (!value || typeof value !== 'object' || Array.isArray(value)) return;
        const managed = typeof value.cpdf === 'string' && /^http:\\/\\/127\\.0\\.0\\.1:\\d+\\/desktop-engines\\/cpdf\\/$/.test(value.cpdf);
        if (!value.cpdf || managed) {
          value.cpdf = ${JSON.stringify(`${origin}/desktop-engines/cpdf/`)};
          localStorage.setItem(key, JSON.stringify(value));
        }
      } catch { /* Do not replace malformed existing user settings. */ }
    })()`).catch(() => {});
  });
  await window.loadURL(url);
}

async function ready() {
  await access(join(site, 'index.html'));
  const rules = parseSecurityHeaders(await readFile(join(site, '_headers'), 'utf8'));
  const settingsPath = join(app.getPath('userData'), 'desktop-server.json');
  let port = PREFERRED_PORT;
  try {
    const saved = JSON.parse(await readFile(settingsPath, 'utf8'));
    if (Number.isInteger(saved.port) && saved.port > 1023 && saved.port <= 65535) port = saved.port;
  } catch { /* First launch uses a fixed preferred port. */ }
  let hosting;
  try { hosting = await startSiteServer(site, rules, port); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error;
    hosting = await startSiteServer(site, rules, 0);
    console.warn('The saved local port is busy; a new loopback origin was selected and persisted.');
  }
  ({ server, origin } = hosting);
  await writeFile(settingsPath, JSON.stringify({ port: Number(new URL(origin).port) }) + '\n');
  const fontAccess = new Set<number>();
  session.defaultSession.setPermissionCheckHandler((contents, permission) => {
    if (!contents || !internal(contents.getURL())) return false;
    return permission === 'clipboard-sanitized-write' || permission === 'fullscreen' || (permission === 'local-fonts' && fontAccess.has(contents.id));
  });
  session.defaultSession.setPermissionRequestHandler((contents, permission, respond) => {
    if (!internal(contents.getURL())) { respond(false); return; }
    if (permission === 'clipboard-sanitized-write' || permission === 'fullscreen') { respond(true); return; }
    if (permission === 'local-fonts') {
      if (fontAccess.has(contents.id)) { respond(true); return; }
      const owner = BrowserWindow.fromWebContents(contents);
      if (!owner) { respond(false); return; }
      void dialog.showMessageBox(owner, {
        type: 'question', title: '本机字体访问',
        message: '允许 BentoPDF 读取已安装字体，以便编辑 PDF 吗？',
        buttons: ['允许', '取消'], defaultId: 1, cancelId: 1,
      }).then(result => { if (result.response === 0) fontAccess.add(contents.id); respond(result.response === 0); }, () => respond(false));
      return;
    }
    respond(false);
  });
  session.defaultSession.on('will-download', (event, item, contents) => {
    if (!internal(contents?.getURL() ?? '')) { event.preventDefault(); return; }
    item.setSaveDialogOptions({ title: '保存文件', defaultPath: basename(item.getFilename()) });
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
    { label: '文件', submenu: [{ label: '返回工具首页', accelerator: 'CmdOrCtrl+Shift+H', click: (_item, window) => { if (window instanceof BrowserWindow) void window.loadURL(`${origin}/zh/`); } }, { type: 'separator' }, { role: 'close' }, { role: 'quit' }] },
    { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' },
    { label: '帮助', submenu: [
      { id: 'source-code', label: '桌面版完整源码', click: () => openExternal('https://github.com/CherryYang05/bentopdf-desktop') },
      { label: '上游 BentoPDF', click: () => openExternal('https://github.com/alam00000/bentopdf') },
      { label: '关于桌面版', click: () => { void dialog.showMessageBox({
        type: 'info', title: 'BentoPDF Desktop', message: `BentoPDF Desktop ${app.getVersion()}`,
        detail: 'BentoPDF 的非官方开源桌面封装。保留上游原版界面与工具，遵循 AGPL-3.0 许可证。\n完整源码：https://github.com/CherryYang05/bentopdf-desktop',
      }); } },
    ] },
  ]));
  await createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) void createWindow(); });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { const window = BrowserWindow.getAllWindows()[0]; if (window) { if (window.isMinimized()) window.restore(); window.focus(); } });
  app.whenReady().then(ready).catch(error => {
    dialog.showErrorBox('BentoPDF Desktop 启动失败', `请确认官方页面资源与本机端口可用。\n${error instanceof Error ? error.message : String(error)}`);
    app.quit();
  });
}
app.on('before-quit', () => { server?.closeAllConnections(); server?.close(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
