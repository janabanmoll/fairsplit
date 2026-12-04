const { app, BrowserWindow, shell } = require('electron');
const path = require('node:path');

const appUrl = new URL('https://fairsplit-e3w.pages.dev');

function createWindow() {
  const window = new BrowserWindow({
    width: 1240,
    height: 820,
    minWidth: 380,
    minHeight: 600,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    const target = new URL(url);
    if (target.origin === appUrl.origin) {
      return { action: 'allow' };
    }
    if (target.hostname === 'accounts.google.com') {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          autoHideMenuBar: true,
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        },
      };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });

  window.webContents.on('did-create-window', (popup) => {
    popup.webContents.on('will-navigate', (event, url) => {
      const target = new URL(url);
      if (target.origin !== appUrl.origin && target.hostname !== 'accounts.google.com') {
        event.preventDefault();
        shell.openExternal(url);
      }
    });
  });

  window.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin !== appUrl.origin) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  window.loadURL(appUrl.toString());
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
