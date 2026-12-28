// StockDash desktop app: a window around the deployed site plus tray, notifications and a
// global shortcut. No analysis code or data lives here (see README.md in this folder).
import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeImage, net, Notification, powerMonitor, safeStorage, screen, session, shell, Tray } from "electron";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { diffAlerts, linkTarget, normalizeSiteUrl, toNotifications } from "./logic.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const file = (name) => path.join(here, name);
const isMac = process.platform === "darwin";
const SHORTCUT = "CommandOrControl+Alt+S";
const POLL_MS = 30 * 60_000;
const HIDDEN_ARG = "--hidden";

let win = null;
let settingsWin = null;
let tray = null;
let quitting = false;
let checking = null;
let alertStatus = "아직 확인하지 않음";
const liveNotifications = new Set(); // keeps click handlers from being garbage collected

// ---------------------------------------------------------------- config

const configPath = () => path.join(app.getPath("userData"), "config.json");
let config = { site: null, token: null, shortcut: true, bounds: null, maximized: false, seen: {}, trayHintShown: false };

function loadConfig() {
  try {
    config = { ...config, ...JSON.parse(fs.readFileSync(configPath(), "utf8")) };
  } catch {
    // First run or unreadable file: defaults.
  }
  config.site = normalizeSiteUrl(config.site);
}

function saveConfig(patch) {
  config = { ...config, ...patch };
  const tmp = `${configPath()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(config, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, configPath());
}

/** The OS keychain must protect the token; Linux without a keyring falls back to plain text, which is refused. */
const canEncrypt = () => safeStorage.isEncryptionAvailable() && (process.platform !== "linux" || safeStorage.getSelectedStorageBackend() !== "basic_text");

function readToken() {
  if (!config.token) return null;
  try {
    return safeStorage.decryptString(Buffer.from(config.token, "base64"));
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- windows

const icon = () => nativeImage.createFromPath(file("build/icon.png"));

function openLink(url) {
  if (linkTarget(url, config.site) === "browser") shell.openExternal(url);
}

/** Position from the last run, unless that monitor is gone. */
function savedBounds() {
  const b = config.bounds;
  if (!b) return { width: 1360, height: 900 };
  const visible = screen.getAllDisplays().some(({ workArea: w }) => b.x < w.x + w.width - 80 && b.x + b.width > w.x + 80 && b.y >= w.y - 20 && b.y < w.y + w.height - 80);
  return visible ? b : { width: b.width, height: b.height };
}

function createWindow({ show }) {
  win = new BrowserWindow({
    ...savedBounds(),
    minWidth: 380,
    minHeight: 500,
    show: false,
    title: "StockDash",
    icon: icon(),
    backgroundColor: "#16181d",
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  if (show) {
    if (config.maximized) win.maximize();
    win.show();
  }

  const wc = win.webContents;
  wc.setWindowOpenHandler(({ url }) => {
    if (linkTarget(url, config.site) === "app") win.loadURL(url);
    else openLink(url);
    return { action: "deny" };
  });
  const guard = (e) => {
    if (!e.isMainFrame || linkTarget(e.url, config.site) === "app") return;
    e.preventDefault();
    openLink(e.url);
  };
  wc.on("will-navigate", guard);
  wc.on("will-redirect", guard);
  wc.on("did-fail-load", (_e, code, _desc, url, isMainFrame) => {
    // -3 is a cancelled load (a newer navigation or the guard above).
    if (isMainFrame && code !== -3 && url.startsWith("http")) win.loadFile(file("offline.html"), { query: { url, code: String(code) } });
  });

  win.on("close", (e) => {
    saveConfig({ bounds: win.getNormalBounds(), maximized: win.isMaximized() });
    if (quitting) return;
    e.preventDefault();
    win.hide();
    if (!config.trayHintShown) {
      saveConfig({ trayHintShown: true });
      notify({ title: "StockDash가 계속 실행 중입니다", body: "알림을 받기 위해 트레이에 남아 있습니다. 끝내려면 트레이 메뉴에서 종료를 누르세요." }, null);
    }
  });
  win.on("closed", () => (win = null));
  win.loadURL(config.site);
}

function showMain(pathname) {
  if (!config.site) return openSettings();
  if (!win) createWindow({ show: true });
  else {
    if (win.isMinimized()) win.restore();
    if (config.maximized && !win.isVisible()) win.maximize();
    win.show();
    win.focus();
  }
  if (pathname) win.loadURL(config.site + pathname);
}

function toggleMain() {
  if (win?.isVisible() && win.isFocused()) win.hide();
  else showMain();
}

function openSettings() {
  if (settingsWin) return settingsWin.focus();
  settingsWin = new BrowserWindow({
    width: 520,
    height: 640,
    resizable: false,
    title: "StockDash 앱 설정",
    icon: icon(),
    autoHideMenuBar: true,
    webPreferences: { preload: file("settings-preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  settingsWin.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  settingsWin.webContents.on("will-navigate", (e) => e.preventDefault());
  settingsWin.on("closed", () => {
    settingsWin = null;
    if (!config.site) app.quit(); // first run cancelled: nothing to show
  });
  settingsWin.loadFile(file("settings.html"));
}

// ---------------------------------------------------------------- alerts

function notify({ title, body }, pathname) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, icon: icon() });
  liveNotifications.add(n);
  const done = () => liveNotifications.delete(n);
  n.on("click", () => {
    done();
    showMain(pathname);
  });
  n.on("failed", done);
  n.show();
  if (liveNotifications.size > 50) liveNotifications.delete(liveNotifications.values().next().value);
}

/** Reads the alerts feed once. Never marks alerts sent, so the phone push is unaffected. */
async function fetchAlerts(site, token) {
  const res = await net.fetch(`${site}/api/alerts?client=desktop`, {
    headers: { Authorization: `Bearer ${token}` },
    redirect: "error", // the token must not follow a redirect to another host
    credentials: "omit",
    cache: "no-store",
    signal: AbortSignal.timeout(75_000),
  });
  if (res.status === 401) throw new Error("알림 토큰이 맞지 않습니다");
  if (res.status === 503) throw new Error("서버에 ALERTS_TOKEN이 설정되지 않았습니다");
  if (!res.ok) throw new Error(`서버 오류 (${res.status})`);
  const data = await res.json();
  if (!Array.isArray(data?.active)) throw new Error("알림 응답 형식이 다릅니다");
  return data.active;
}

function checkAlerts() {
  checking ??= runCheck().finally(() => (checking = null));
  return checking;
}

async function runCheck() {
  const token = readToken();
  const { site } = config;
  if (!site || !token) {
    alertStatus = config.token && !token ? "저장된 토큰을 읽을 수 없음: 설정에서 다시 입력" : "꺼짐 (토큰 없음)";
    return refreshTray();
  }
  const at = new Date().toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" });
  try {
    const active = await fetchAlerts(site, token);
    if (site !== config.site) return; // the site changed while waiting
    const { fresh, seen } = diffAlerts(active, config.seen);
    saveConfig({ seen });
    for (const n of toNotifications(fresh)) notify(n, "/alerts");
    alertStatus = `${at} 확인 · 현재 ${active.length}건`;
  } catch (e) {
    alertStatus = `${at} 확인 실패: ${e instanceof Error ? e.message : String(e)}`;
  }
  refreshTray();
}

// ---------------------------------------------------------------- tray, menu, shortcut, start at login

const canAutoStart = () => app.isPackaged && process.platform !== "linux";
const loginOptions = () => (isMac ? {} : { args: [HIDDEN_ARG] });
const autoStart = () => canAutoStart() && app.getLoginItemSettings(loginOptions()).openAtLogin;

function refreshTray() {
  tray?.setContextMenu(
    Menu.buildFromTemplate([
      { label: "StockDash 열기", click: () => showMain() },
      { label: "알림 보기", enabled: !!config.site, click: () => showMain("/alerts") },
      { type: "separator" },
      { label: `알림: ${alertStatus}`, enabled: false },
      { label: "지금 확인", enabled: !!config.token, click: () => checkAlerts() },
      { type: "separator" },
      { label: "앱 설정…", click: openSettings },
      { label: "종료", click: () => app.quit() },
    ]),
  );
}

function createTray() {
  tray = new Tray(icon().resize({ width: isMac ? 18 : 32, height: isMac ? 18 : 32 }));
  tray.setToolTip("StockDash");
  if (!isMac) tray.on("click", () => showMain());
  refreshTray();
}

function createMenu() {
  const history = (step) => () => {
    const h = win?.webContents.navigationHistory;
    if (step < 0 ? h?.canGoBack() : h?.canGoForward()) h.goToOffset(step);
  };
  const settings = { label: "앱 설정…", accelerator: "CommandOrControl+Shift+,", click: openSettings };
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(isMac
        ? [{ role: "appMenu", submenu: [{ role: "about" }, settings, { type: "separator" }, { role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, { type: "separator" }, { role: "quit" }] }]
        : [{ label: "파일", submenu: [settings, { type: "separator" }, { label: "종료", accelerator: "Ctrl+Q", click: () => app.quit() }] }]),
      { role: "editMenu", label: "편집" },
      {
        label: "이동",
        submenu: [
          { label: "홈", accelerator: "CommandOrControl+Shift+H", click: () => showMain("/") },
          { label: "뒤로", accelerator: isMac ? "Cmd+[" : "Alt+Left", click: history(-1) },
          { label: "앞으로", accelerator: isMac ? "Cmd+]" : "Alt+Right", click: history(1) },
        ],
      },
      {
        label: "보기",
        submenu: [{ role: "reload", label: "새로고침" }, { type: "separator" }, { role: "resetZoom", label: "원래 크기" }, { role: "zoomIn", label: "확대" }, { role: "zoomOut", label: "축소" }, { type: "separator" }, { role: "togglefullscreen", label: "전체 화면" }],
      },
      { role: "windowMenu", label: "창" },
    ]),
  );
}

/** Returns false when another program already owns the shortcut. */
function applyShortcut() {
  globalShortcut.unregisterAll();
  return !config.shortcut || globalShortcut.register(SHORTCUT, toggleMain);
}

// ---------------------------------------------------------------- settings window

/** Only the settings page itself may use these channels. */
const fromSettings = (e) => settingsWin != null && e.sender === settingsWin.webContents && e.senderFrame?.url === pathToFileURL(file("settings.html")).href;

ipcMain.handle("settings:get", (e) => {
  if (!fromSettings(e)) return null;
  // The token itself is never sent to a page.
  return { site: config.site, hasToken: !!config.token, canEncrypt: canEncrypt(), shortcut: config.shortcut, shortcutLabel: isMac ? "⌘⌥S" : "Ctrl+Alt+S", autoStart: autoStart(), canAutoStart: canAutoStart() };
});

ipcMain.handle("settings:save", (e, input) => {
  if (!fromSettings(e)) return { error: "허용되지 않은 요청입니다." };
  const site = normalizeSiteUrl(input?.site);
  if (!site) return { error: "사이트 주소를 확인하세요. 예: https://내사이트.vercel.app" };
  const token = String(input.token ?? "").trim();
  if (token && !canEncrypt()) return { error: "이 컴퓨터에서는 토큰을 암호화해 저장할 수 없습니다. 토큰을 비우고 저장하세요." };

  const moved = site !== config.site;
  const patch = { site, shortcut: !!input.shortcut };
  if (moved) patch.seen = {};
  if (token) patch.token = safeStorage.encryptString(token).toString("base64");
  else if (input.clearToken || moved) patch.token = null; // a token belongs to one site
  saveConfig(patch);

  if (canAutoStart() && !!input.autoStart !== autoStart()) app.setLoginItemSettings({ openAtLogin: !!input.autoStart, ...loginOptions() });
  const shortcutOk = applyShortcut();
  if (moved && win) win.loadURL(site);
  showMain();
  settingsWin?.close();
  checkAlerts();
  if (!shortcutOk) dialog.showMessageBox({ type: "warning", message: "단축키를 등록하지 못했습니다.", detail: "다른 프로그램이 같은 단축키를 쓰고 있습니다. 나머지 설정은 저장됐습니다." });
  return { ok: true };
});

// ---------------------------------------------------------------- start

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.setAppUserModelId("app.stockdash.desktop"); // Windows: needed for notifications
  app.on("second-instance", () => app.whenReady().then(() => showMain()));
  app.on("activate", () => showMain());
  app.on("before-quit", () => (quitting = true));
  app.on("window-all-closed", () => {}); // stays in the tray
  app.on("will-quit", () => globalShortcut.unregisterAll());

  app.whenReady().then(() => {
    loadConfig();
    // The site needs no camera, location or web notifications; allow only the copy buttons.
    session.defaultSession.setPermissionRequestHandler((_wc, permission, allow) => allow(permission === "clipboard-sanitized-write"));
    createMenu();
    createTray();
    applyShortcut();
    const hidden = process.argv.includes(HIDDEN_ARG) || (isMac && app.getLoginItemSettings().wasOpenedAtLogin);
    if (!config.site) openSettings();
    else if (!hidden) createWindow({ show: true });
    checkAlerts();
    setInterval(checkAlerts, POLL_MS);
    // Give the network a moment after sleep.
    powerMonitor.on("resume", () => setTimeout(checkAlerts, 15_000));
  });
}
