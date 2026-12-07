const { app, BrowserWindow, dialog, shell } = require('electron');
const { autoUpdater } = require('electron-updater');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');

const appUrl = new URL('https://fairsplit-e3w.pages.dev');
const clientDirectory = path.join(__dirname, 'client', 'dist');
const localServerPort = 41730;
let mainWindow;
let localServer;

function serveClientFile(request, response) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
  } catch {
    response.writeHead(400).end();
    return;
  }
  const relativePath = pathname.replace(/^\/+/, '') || 'index.html';
  let filename = path.resolve(clientDirectory, relativePath);
  if (filename !== clientDirectory && !filename.startsWith(`${clientDirectory}${path.sep}`)) {
    response.writeHead(403).end();
    return;
  }

  fs.readFile(filename)
    .catch((error) => {
      if (error.code !== 'ENOENT' || path.extname(relativePath)) throw error;
      filename = path.join(clientDirectory, 'index.html');
      return fs.readFile(filename);
    })
    .then((content) => {
      const contentTypes = {
        '.css': 'text/css',
        '.html': 'text/html',
        '.ico': 'image/x-icon',
        '.js': 'text/javascript',
        '.json': 'application/json',
        '.png': 'image/png',
        '.svg': 'image/svg+xml',
        '.webmanifest': 'application/manifest+json',
        '.woff2': 'font/woff2',
      };
      response.writeHead(200, {
        'Cache-Control': 'no-cache',
        'Content-Type': contentTypes[path.extname(filename)] || 'application/octet-stream',
      });
      response.end(request.method === 'HEAD' ? undefined : content);
    })
    .catch((error) => {
      console.error('Could not serve the FairSplit desktop app:', error);
      if (!response.headersSent) response.writeHead(error.code === 'ENOENT' ? 404 : 500);
      response.end();
    });
}

async function startLocalServer() {
  await fs.access(path.join(clientDirectory, 'index.html'));
  return new Promise((resolve, reject) => {
    localServer = http.createServer(serveClientFile);
    localServer.once('error', reject);
    localServer.listen(localServerPort, 'localhost', () => {
      localServer.removeListener('error', reject);
      resolve(`http://localhost:${localServerPort}`);
    });
  });
}

function createWindow(startUrl) {
  mainWindow = new BrowserWindow({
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

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    const target = new URL(url);
    if (target.origin === new URL(startUrl).origin) {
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

  mainWindow.webContents.on('did-create-window', (popup) => {
    popup.webContents.on('will-navigate', (event, url) => {
      const target = new URL(url);
      if (target.origin !== new URL(startUrl).origin && target.hostname !== 'accounts.google.com') {
        event.preventDefault();
        shell.openExternal(url);
      }
    });
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin !== new URL(startUrl).origin) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  mainWindow.loadURL(startUrl);
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function startUpdateChecks() {
  if (!app.isPackaged) return;

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.on('update-available', async (info) => {
    if (!mainWindow) return;
    const choice = await dialog.showMessageBox(mainWindow, {
      type: 'info',
      title: 'FairSplit update available',
      message: `Version ${info.version} is ready to download.`,
      buttons: ['Download update', 'Later'],
      defaultId: 0,
      cancelId: 1,
    });
    if (choice.response !== 0) return;
    try {
      await autoUpdater.downloadUpdate();
    } catch (error) {
      console.error('Could not download the FairSplit update:', error);
    }
  });
  autoUpdater.on('update-downloaded', async (info) => {
    if (!mainWindow) return;
    const choice = await dialog.showMessageBox(mainWindow, {
      type: 'info',
      title: 'FairSplit update downloaded',
      message: `Version ${info.version} will be installed when FairSplit restarts.`,
      buttons: ['Restart now', 'Later'],
      defaultId: 0,
      cancelId: 1,
    });
    if (choice.response === 0) autoUpdater.quitAndInstall();
  });
  autoUpdater.on('error', (error) => {
    console.error('FairSplit update check failed:', error);
  });

  const checkForUpdates = () => {
    autoUpdater.checkForUpdates().catch((error) => {
      console.error('FairSplit update check failed:', error);
    });
  };
  setTimeout(checkForUpdates, 15_000);
  setInterval(checkForUpdates, 6 * 60 * 60 * 1000);
}

if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
  app.whenReady().then(() => {
    return (app.isPackaged ? startLocalServer() : Promise.resolve(appUrl.toString()))
      .then((startUrl) => {
        createWindow(startUrl);
        startUpdateChecks();
        app.on('activate', () => {
          if (BrowserWindow.getAllWindows().length === 0) createWindow(startUrl);
        });
      });
  }).catch((error) => {
    console.error('Could not start FairSplit:', error);
    app.quit();
  });
} else {
  app.quit();
}

app.on('before-quit', () => {
  localServer?.close();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
