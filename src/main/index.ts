import { app, Menu, nativeTheme, type MenuItemConstructorOptions } from 'electron';
import { BrowserController } from './browser-controller';
import { applyMacDockIcon } from './app-icon';
import { ConfigStore } from './config-store';
import { registerIpcHandlers } from './ipc-handlers';

app.setName('Velvy');

let controller: BrowserController | null = null;
let controllerReady = false;
const pendingExternalUrls: string[] = [];

function handleIncomingExternalUrl(url: string): void {
  const clean = url.trim();
  if (!/^https?:\/\//i.test(clean)) return;
  if (controller && controllerReady) {
    if (controller.win.isDestroyed()) return;
    if (controller.win.isMinimized()) controller.win.restore();
    controller.win.show();
    controller.win.focus();
    void controller.openExternalUrl(clean);
  } else {
    pendingExternalUrls.push(clean);
  }
}

function installMinimalMacMenu(ctrl: BrowserController): void {
  // Keep accelerators minimal so ShortcutManager (before-input-event) controls
  // Cmd+W, Cmd+P, Cmd+F, Cmd+R, Cmd+L cleanly for code-server App Passthrough Mode!
  const template: MenuItemConstructorOptions[] = [
    {
      label: 'Velvy',
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        {
          label: 'Settings…',
          click: () => ctrl.setOverlay({ type: 'settings' })
        },
        {
          label: 'Extensions…',
          click: () => ctrl.setOverlay({ type: 'extensions' })
        },
        {
          label: 'Keyboard Shortcuts',
          click: () => ctrl.setOverlay({ type: 'shortcuts' })
        },
        {
          label: 'Open ~/.config/velvy/config.json',
          click: () => ctrl.openConfigFile()
        },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' }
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
        { label: 'Toggle Sidebar (⌘.)', click: () => ctrl.toggleSidebar() },
        {
          label: 'Command Bar',
          click: () => ctrl.setOverlay({ type: 'command-bar', initialQuery: '', target: 'new-tab' })
        },
        { label: 'Reopen Closed Tab', click: () => void ctrl.reopenClosedTab() },
        { label: 'Print…', click: () => ctrl.printPage() },
        { label: 'Toggle DevTools', click: () => ctrl.openDevTools() },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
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
    if (controller && !controller.win.isDestroyed()) {
      if (controller.win.isMinimized()) controller.win.restore();
      controller.win.show();
      controller.win.focus();
    }
  });

  app.on('web-contents-created', (_event, contents) => {
    // Disallow legacy <webview> attachments anywhere (Architectural Invariant #1)
    contents.on('will-attach-webview', (event) => {
      event.preventDefault();
    });
  });

  app.on('certificate-error', (event, webContents, url, error, certificate, callback) => {
    if (!controller) {
      callback(false);
      return;
    }
    controller.certManager.handleCertificateError(event, url, error, certificate, callback, webContents);
  });

  app.on('login', (event, webContents, request, authInfo, callback) => {
    if (!controller) {
      callback();
      return;
    }
    controller.certManager.handleBasicAuth(event, request.url, authInfo, callback, webContents);
  });

  app.whenReady().then(async () => {
    const configStore = new ConfigStore();
    nativeTheme.themeSource = configStore.get().theme;
    applyMacDockIcon(configStore.get().appIcon);
    controller = new BrowserController(configStore);
    registerIpcHandlers(controller);
    installMinimalMacMenu(controller);
    await controller.init();
    if (controller.win.isDestroyed()) return;
    controllerReady = true;

    // Drain any URLs passed via macOS open-url or launch argv before init finished
    const argvUrl = process.argv.find((arg) => /^https?:\/\//i.test(arg));
    if (argvUrl) pendingExternalUrls.push(argvUrl);
    while (pendingExternalUrls.length > 0) {
      const nextUrl = pendingExternalUrls.shift();
      if (nextUrl) {
        void controller.openExternalUrl(nextUrl);
      }
    }

    app.on('activate', () => {
      if (controller && !controller.win.isDestroyed()) {
        controller.win.show();
        controller.win.focus();
      }
    });
  });

  app.on('before-quit', () => {
    controller?.persistSessionNow();
  });

  app.on('window-all-closed', () => {
    app.quit();
  });
}
