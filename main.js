// HawlerAI for Windows: a desktop window around hawlerai.com (like the Claude app).
// Sign-in (Clerk, Google) stays inside the app; other links open in the normal
// browser. The window remembers its size and place, and only one copy runs at a time.
const { app, BrowserWindow, WebContentsView, shell, session, nativeTheme, net, Menu } = require("electron");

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

// Our own title bar (titlebar.html) with the logo; Windows draws the three buttons on it
const BAR = 40; // px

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

// The computer language, if we have texts in it
function appLang() {
  const l = app.getLocale().toLowerCase();
  if (l.startsWith("sv")) return "sv";
  if (l.startsWith("ar")) return "ar";
  if (l.startsWith("ckb") || l.startsWith("ku")) return "ckb";
  return "en";
}

// Menu words in the computer language
function menuText() {
  const l = appLang();
  if (l === "sv") return { cut: "Klipp ut", copy: "Kopiera", paste: "Klistra in", all: "Markera allt" };
  if (l === "ar") return { cut: "قص", copy: "نسخ", paste: "لصق", all: "تحديد الكل" };
  if (l === "ckb") return { cut: "بڕین", copy: "کۆپی", paste: "لکاندن", all: "هەمووی دیاری بکە" };
  return { cut: "Cut", copy: "Copy", paste: "Paste", all: "Select all" };
}

// The start picture: a small window with the logo, shown while hawlerai.com loads
const SPLASH_MIN = 1200; // ms, so it never just flashes by
const SPLASH_MAX = 12000; // ms, then the app opens even if the page is slow
function createSplash() {
  const splash = new BrowserWindow({
    width: 440,
    height: 440,
    center: true,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    title: "HawlerAI",
    icon: path.join(__dirname, "build", "icon.png"),
    show: false,
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  splash.once("ready-to-show", () => splash.show());
  splash.loadFile(path.join(__dirname, "splash.html"));
  return splash;
}

function createWindow() {
  const splash = createSplash();
  const started = Date.now();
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
    titleBarStyle: "hidden",
    titleBarOverlay: { color: "#11141B", symbolColor: "#FFFFFF", height: BAR - 1 },
    show: false,
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, "titlebar.html"));

  // hawlerai.com itself fills the window below the title bar
  const page = new WebContentsView({ webPreferences: { contextIsolation: true, sandbox: true, spellcheck: true } });
  const web = page.webContents;
  page.setBackgroundColor("#0D0F14");
  win.contentView.addChildView(page);
  const layout = () => {
    if (!win) return;
    const { width, height } = win.getContentBounds();
    const top = win.isFullScreen() ? 0 : BAR;
    page.setBounds({ x: 0, y: top, width, height: Math.max(0, height - top) });
  };
  // Once more a moment later: Windows reports the final size a little late when maximizing
  const relayout = () => {
    layout();
    setTimeout(layout, 80);
  };
  layout();
  for (const e of ["resize", "maximize", "unmaximize", "restore", "enter-full-screen", "leave-full-screen", "show"]) win.on(e, relayout);
  win.on("focus", () => web.focus());
  let offlineUrl = null; // the page that could not be opened, while offline.html is showing
  // F5 and Ctrl+R load the page again
  web.on("before-input-event", (e, input) => {
    if (input.type !== "keyDown") return;
    if (input.key === "F5" || (input.control && !input.alt && input.key.toLowerCase() === "r")) {
      e.preventDefault();
      if (offlineUrl) web.loadURL(offlineUrl).catch(() => {});
      else web.reload();
    }
  });

  // Swap the start picture for the app when the page is loaded (or failed to load)
  let revealed = false;
  const reveal = () => {
    if (revealed) return;
    revealed = true;
    setTimeout(() => {
      if (win) {
        if (b.maximized) win.maximize(); // also shows the window
        win.show();
        web.focus();
      }
      if (!splash.isDestroyed()) splash.destroy();
    }, Math.max(0, SPLASH_MIN - (Date.now() - started)));
  };
  web.once("did-finish-load", reveal);
  // No internet: show our own page (offline.html) and open HawlerAI again when it works
  web.on("did-fail-load", (_e, code, _text, url, isMainFrame) => {
    if (!isMainFrame || code === -3 || !/^https?:/i.test(url)) return; // -3: only replaced by another page
    offlineUrl = isInside(url) ? url : START_URL;
    web.loadFile(path.join(__dirname, "offline.html"), { query: { lang: appLang() } }).catch(() => {}).then(reveal);
  });
  web.on("did-navigate", (_e, url) => {
    if (/^https?:/i.test(url)) offlineUrl = null;
  });
  const retry = setInterval(async () => {
    if (!offlineUrl) return;
    try {
      await net.fetch(START_URL, { method: "HEAD", cache: "no-store" });
      if (win && offlineUrl) web.loadURL(offlineUrl).catch(() => {});
    } catch {
      // still no internet
    }
  }, 5000);
  setTimeout(reveal, SPLASH_MAX);

  // Look like a normal Chrome browser, so Google sign-in is allowed
  const ua = web.getUserAgent().replace(/\s*(Electron|hawlerai-desktop)\/\S+/gi, "");
  web.setUserAgent(ua);

  web.loadURL(START_URL).catch(() => {});

  // New windows (target=_blank): sign-in popups stay in the app, the rest open in the browser
  web.setWindowOpenHandler(({ url }) => {
    if (isInside(url)) return { action: "allow" };
    shell.openExternal(url);
    return { action: "deny" };
  });
  // Clicking a link to another site: open it in the browser instead
  web.on("will-navigate", (e, url) => {
    if (!isInside(url)) {
      e.preventDefault();
      shell.openExternal(url);
    }
  });

  // Right-click menu: copy, paste, select all (+ spelling suggestions)
  web.on("context-menu", (_e, p) => {
    const t = menuText();
    const items = [];
    for (const w of p.dictionarySuggestions || []) {
      items.push({ label: w, click: () => web.replaceMisspelling(w) });
    }
    if (items.length) items.push({ type: "separator" });
    if (p.isEditable) items.push({ label: t.cut, role: "cut", enabled: p.editFlags.canCut });
    if (p.selectionText || p.isEditable) items.push({ label: t.copy, role: "copy", enabled: p.editFlags.canCopy });
    if (p.isEditable) items.push({ label: t.paste, role: "paste", enabled: p.editFlags.canPaste });
    items.push({ label: t.all, role: "selectAll" });
    Menu.buildFromTemplate(items).popup({ window: win });
  });

  win.on("close", () => saveBounds(win));
  win.on("closed", () => {
    clearInterval(retry);
    win = null;
  });
}

// Only one HawlerAI window: opening it again brings the old one to the front
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!win) return;
    if (!win.isVisible()) return; // still loading, the start picture is showing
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
