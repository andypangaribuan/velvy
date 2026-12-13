import { app, Menu, type MenuItemConstructorOptions } from 'electron';
import { registerIpcHandlers } from './ipc-handlers';
import { WindowManager } from './window-manager';

app.setName('Velvy');

let windowManager: WindowManager | null = null;
let managerReady = false;
const pendingExternalUrls: string[] = [];

function handleIncomingExternalUrl(url: string): void {
  const clean = url.trim();
  if (!/^https?:\/\//i.test(clean)) return;
  if (windowManager && managerReady) {
    const target = windowManager.getActiveController({ normalOnly: true });
    if (target && !target.win.isDestroyed()) {
      if (target.win.isMinimized()) target.win.restore();
      target.win.show();
      target.win.focus();
      void target.openExternalUrl(clean);
    } else {
      void windowManager.createWindow({ isPrivate: false, initialUrl: clean });
    }
  } else {
    pendingExternalUrls.push(clean);
  }
}

function installMinimalMacMenu(wm: WindowManager): void {
  const withActive = (fn: (ctrl: NonNullable<ReturnType<WindowManager['getActiveController']>>) => void): void => {
    const active = wm.getActiveController();
    if (active && !active.win.isDestroyed()) {
      fn(active);
    }
  };

  // Keep accelerators minimal so ShortcutManager (before-input-event) controls
  // all shortcuts cleanly — in IDE Mode (code-server), EVERY shortcut except Cmd+Q
  // (role: 'quit') and native text Edit actions passes straight through to the IDE page!
  const template: MenuItemConstructorOptions[] = [
    {
      label: 'Velvy',
      submenu: [
        { role: 'about' },
        {
          label: 'Check for Updates…',
          click: () => {
            withActive((c) => c.setOverlay({ type: 'settings', initialTab: 'about' }));
            void wm.appUpdater.checkForUpdates({ silent: false });
          }
        },
        { type: 'separator' },
        {
          label: 'Settings…',
          click: () => withActive((c) => c.setOverlay({ type: 'settings' }))
        },
        {
          label: 'Extensions…',
          click: () =>
            withActive((c) => {
              if (!c.isPrivateWindow) c.setOverlay({ type: 'extensions' });
            })
        },
        {
          label: 'Keyboard Shortcuts',
          click: () => withActive((c) => c.setOverlay({ type: 'shortcuts' }))
        },
        {
          label: 'Open ~/.config/velvy/config.json',
          click: () => withActive((c) => c.openConfigFile())
        },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { label: 'Hide Velvy', click: () => app.hide() },
        {
          label: 'Hide Others',
          click: () => Menu.sendActionToFirstResponder('hideOtherApplications:')
        },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    },
    {
      label: 'File',
      submenu: [
        {
          label: 'New Window (⌘N)',
          click: () =>
            void wm.createWindow({
              isPrivate: false,
              offsetFrom: wm.getActiveController()?.win
            })
        },
        {
          label: 'New Private Window (⌘⇧N)',
          click: () =>
            void wm.createWindow({
              isPrivate: true,
              offsetFrom: wm.getActiveController()?.win
            })
        },
        { type: 'separator' },
        {
          label: 'Command Bar (⌘T)',
          click: () =>
            withActive((c) =>
              c.setOverlay({ type: 'command-bar', initialQuery: '', target: 'new-tab' })
            )
        },
        {
          label: 'Reopen Closed Tab (⌘⇧T)',
          click: () => withActive((c) => void c.reopenClosedTab())
        },
        { type: 'separator' },
        {
          label: 'Print…',
          click: () => withActive((c) => c.printPage())
        },
        {
          label: 'Save Page as PDF…',
          click: () => withActive((c) => void c.savePageAsPdf())
        }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'pasteAndMatchStyle' },
        { role: 'delete' },
        { role: 'selectAll' }
      ]
    },
    {
      label: 'View',
      submenu: [
        { label: 'Toggle Sidebar (⌘.)', click: () => withActive((c) => c.toggleSidebar()) },
        { label: 'Toggle DevTools (⌘⌥I)', click: () => withActive((c) => c.openDevTools()) },
        { type: 'separator' },
        {
          label: 'Toggle Full Screen',
          click: () => withActive((c) => c.win.setFullScreen(!c.win.isFullScreen()))
        }
      ]
    },
    {
      label: 'History',
      submenu: [
        {
          label: 'Show Browsing History (⌘Y)',
          click: () => withActive((c) => c.setOverlay({ type: 'history' }))
        },
        { type: 'separator' },
        {
          label: 'Reopen Last Closed Tab',
          click: () => withActive((c) => void c.reopenClosedTab())
        }
      ]
    },
    {
      label: 'Window',
      submenu: [
        {
          label: 'Minimize',
          click: () => withActive((c) => c.win.minimize())
        },
        { role: 'zoom' },
        { type: 'separator' },
        { role: 'front' }
      ]
    }
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// Ensure single instance for personal desktop browser
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  // Handle macOS links clicked from Slack, Mail, Terminal (`open -a Velvy https://...`)
  app.on('open-url', (event, url) => {
    event.preventDefault();
    handleIncomingExternalUrl(url);
  });

  app.on('second-instance', (_event, argv) => {
    const incomingUrl = argv.find((arg) => /^https?:\/\//i.test(arg));
    if (incomingUrl) {
      handleIncomingExternalUrl(incomingUrl);
      return;
    }
    const active = windowManager?.getActiveController();
    if (active && !active.win.isDestroyed()) {
      if (active.win.isMinimized()) active.win.restore();
      active.win.show();
      active.win.focus();
    } else if (windowManager && managerReady) {
      void windowManager.createWindow({ isPrivate: false });
    }
  });

  app.on('web-contents-created', (_event, contents) => {
    // Disallow legacy <webview> attachments anywhere (Architectural Invariant #1)
    contents.on('will-attach-webview', (event) => {
      event.preventDefault();
    });
  });

  app.on('certificate-error', (event, webContents, url, error, certificate, callback) => {
    if (!windowManager) {
      callback(false);
      return;
    }
    windowManager.handleCertificateError(event, webContents, url, error, certificate, callback);
  });

  app.on('login', (event, webContents, request, authInfo, callback) => {
    if (!windowManager) {
      callback();
      return;
    }
    windowManager.handleBasicAuth(event, webContents, request, authInfo, callback);
  });

  app.whenReady().then(async () => {
    windowManager = new WindowManager();
    registerIpcHandlers(windowManager);
    installMinimalMacMenu(windowManager);
    const primary = await windowManager.createWindow({
      isPrivate: false,
      restoreSession: true
    });
    if (primary.win.isDestroyed()) return;
    managerReady = true;

    // Drain any URLs passed via macOS open-url or launch argv before init finished
    const argvUrl = process.argv.find((arg) => /^https?:\/\//i.test(arg));
    if (argvUrl) pendingExternalUrls.push(argvUrl);
    while (pendingExternalUrls.length > 0) {
      const nextUrl = pendingExternalUrls.shift();
      if (nextUrl) {
        void primary.openExternalUrl(nextUrl);
      }
    }

    app.on('activate', () => {
      if (!windowManager) return;
      const active = windowManager.getActiveController();
      if (active && !active.win.isDestroyed()) {
        active.win.show();
        active.win.focus();
      } else {
        void windowManager.createWindow({ isPrivate: false, restoreSession: true });
      }
    });
  });

  app.on('before-quit', () => {
    windowManager?.flushBeforeQuit();
  });

  app.on('window-all-closed', () => {
    app.quit();
  });
}
