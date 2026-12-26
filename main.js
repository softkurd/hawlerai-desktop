// HawlerAI for Windows: a desktop window around hawlerai.com (like the Claude app).
// Sign-in (Clerk, Google) stays inside the app; other links open in the normal
// browser. The window remembers its size and place, and only one copy runs at a time.
const { app, BrowserWindow, shell, session, nativeTheme, Menu } = require("electron");

// Dark Windows title bar, like the rest of HawlerAI
nativeTheme.themeSource = "dark";
const fs = require("fs");
const path = require("path");

const START_URL = "https://hawlerai.com";
// Pages that must open INSIDE the app (the site itself and sign-in)
const INSIDE = [/^https:\/\/([a-z0-9-]+\.)*hawlerai\.com/i, /clerk/i, /^https:\/\/accounts\.google\.com/i];
const isInside = (url) => INSIDE.some((r) => r.test(url));

const stateFile = () => path.join(app.getPath("userData"), "window.json");
function loadBounds() {
  try {
    return JSON.parse(fs.readFileSync(stateFile(), "utf8"));
  } catch {
    return { width: 1200, height: 820 };
  }
}
function saveBounds(win) {
  try {
    fs.writeFileSync(stateFile(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }));
  } catch {
    // not important
  }
}

let win = null;

// Automatic updates: a new version on GitHub (softkurd/hawlerai-desktop) is downloaded
// in the background and installed when the app closes. Without internet nothing happens.
function startUpdates() {
  if (!app.isPackaged) return;
  const { autoUpdater } = require("electron-updater");
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on("error", (e) => console.error("Update:", e?.message ?? e));
  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  check();
  setInterval(check, 4 * 60 * 60 * 1000);
}

// Menu words in the computer language
function menuText() {
  const l = app.getLocale().toLowerCase();
  if (l.startsWith("sv")) return { cut: "Klipp ut", copy: "Kopiera", paste: "Klistra in", all: "Markera allt" };
  if (l.startsWith("ar")) return { cut: "قص", copy: "نسخ", paste: "لصق", all: "تحديد الكل" };
  if (l.startsWith("ckb") || l.startsWith("ku")) return { cut: "بڕین", copy: "کۆپی", paste: "لکاندن", all: "هەمووی دیاری بکە" };
  return { cut: "Cut", copy: "Copy", paste: "Paste", all: "Select all" };
}

function createWindow() {
  const b = loadBounds();
  win = new BrowserWindow({
    x: b.x,
    y: b.y,
    width: b.width || 1200,
    height: b.height || 820,
    minWidth: 380,
    minHeight: 500,
    title: "HawlerAI",
    backgroundColor: "#0D0F14",
    icon: path.join(__dirname, "build", "icon.png"),
    autoHideMenuBar: true,
    show: false,
    webPreferences: { contextIsolation: true, sandbox: true, spellcheck: true },
  });
  if (b.maximized) win.maximize();
  win.once("ready-to-show", () => win.show());

  // Look like a normal Chrome browser, so Google sign-in is allowed
  const ua = win.webContents.getUserAgent().replace(/\s*(Electron|hawlerai-desktop)\/\S+/gi, "");
  win.webContents.setUserAgent(ua);

  win.loadURL(START_URL);

  // New windows (target=_blank): sign-in popups stay in the app, the rest open in the browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isInside(url)) return { action: "allow" };
    shell.openExternal(url);
    return { action: "deny" };
  });
  // Clicking a link to another site: open it in the browser instead
  win.webContents.on("will-navigate", (e, url) => {
    if (!isInside(url)) {
      e.preventDefault();
      shell.openExternal(url);
    }
  });

  // Right-click menu: copy, paste, select all (+ spelling suggestions)
  win.webContents.on("context-menu", (_e, p) => {
    const t = menuText();
    const items = [];
    for (const w of p.dictionarySuggestions || []) {
      items.push({ label: w, click: () => win.webContents.replaceMisspelling(w) });
    }
    if (items.length) items.push({ type: "separator" });
    if (p.isEditable) items.push({ label: t.cut, role: "cut", enabled: p.editFlags.canCut });
    if (p.selectionText || p.isEditable) items.push({ label: t.copy, role: "copy", enabled: p.editFlags.canCopy });
    if (p.isEditable) items.push({ label: t.paste, role: "paste", enabled: p.editFlags.canPaste });
    items.push({ label: t.all, role: "selectAll" });
    Menu.buildFromTemplate(items).popup({ window: win });
  });

  win.on("close", () => saveBounds(win));
  win.on("closed", () => (win = null));
}

// Only one HawlerAI window: opening it again brings the old one to the front
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  app.whenReady().then(() => {
    // Allow the microphone, notifications and clipboard for hawlerai.com only
    session.defaultSession.setPermissionRequestHandler((wc, permission, callback) => {
      const ok = /^https:\/\/([a-z0-9-]+\.)*hawlerai\.com/i.test(wc.getURL());
      callback(ok && ["media", "notifications", "clipboard-sanitized-write", "clipboard-read"].includes(permission));
    });
    createWindow();
    startUpdates();
  });

  app.on("window-all-closed", () => app.quit());
}
