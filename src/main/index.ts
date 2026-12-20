import { app, BrowserWindow, Menu, safeStorage, screen, shell } from 'electron';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Store } from './db/store';
import { AppLogger } from './services/logger';
import { CredentialVault } from './services/credentials';
import { GitService } from './git/service';
import { ProviderService } from './services/providerService';
import { TeamService } from './services/teamService';
import { AiService } from './services/aiService';
import { AgentService } from './services/agentService';
import { registerIpc } from './ipc';

const isDev = Boolean(process.env.ATLAS_DEV_SERVER_URL);

function extractLaunchPath(argv: string[]): string | null {
  const fromEnv = process.env.ATLAS_OPEN_PATH;
  if (fromEnv && existsSync(fromEnv)) return resolve(fromEnv);
  if (!app.isPackaged) return null; // `electron .` passes the project dir as an argument in dev
  for (const arg of argv.slice(1)) {
    if (!arg || arg.startsWith('-')) continue;
    const candidate = resolve(arg);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function fitWindowToDisplay(win: BrowserWindow): void {
  if (win.isDestroyed() || win.isMaximized() || win.isFullScreen() || win.isMinimized()) return;
  const bounds = win.getBounds();
  const { workArea } = screen.getDisplayMatching(bounds);
  const maxW = Math.max(480, workArea.width - 16);
  const maxH = Math.max(360, workArea.height - 16);
  const width = Math.min(bounds.width, maxW);
  const height = Math.min(bounds.height, maxH);
  const x = Math.min(Math.max(bounds.x, workArea.x), workArea.x + workArea.width - width);
  const y = Math.min(Math.max(bounds.y, workArea.y), workArea.y + workArea.height - height);
  if (width !== bounds.width || height !== bounds.height || x !== bounds.x || y !== bounds.y) {
    win.setBounds({ x, y, width, height });
  }
}

function createWindow(): BrowserWindow {
  const iconPath = join(process.cwd(), 'build', 'icon.ico');
  const { workArea } = screen.getPrimaryDisplay();
  const width = Math.min(1480, Math.max(800, workArea.width - 16));
  const height = Math.min(940, Math.max(560, workArea.height - 16));
  const win = new BrowserWindow({
    width,
    height,
    minWidth: Math.min(960, width),
    minHeight: Math.min(600, height),
    show: false,
    backgroundColor: '#0d111a',
    title: 'atlasgit',
    icon: existsSync(iconPath) ? iconPath : undefined,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0b0f18', symbolColor: '#c9d4e5', height: 38 },
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      webSecurity: true,
    },
  });
  win.once('ready-to-show', () => {
    fitWindowToDisplay(win);
    win.show();
  });
  win.on('moved', () => fitWindowToDisplay(win));
  const fitOnDisplayChange = (): void => fitWindowToDisplay(win);
  screen.on('display-metrics-changed', fitOnDisplayChange);
  screen.on('display-removed', fitOnDisplayChange);
  win.on('closed', () => {
    screen.removeListener('display-metrics-changed', fitOnDisplayChange);
    screen.removeListener('display-removed', fitOnDisplayChange);
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env.ATLAS_DEV_SERVER_URL;
    const allowed = devUrl && url.startsWith(devUrl);
    if (!allowed && !url.startsWith('file://')) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    }
  });
  if (isDev && process.env.ATLAS_DEV_SERVER_URL) {
    void win.loadURL(process.env.ATLAS_DEV_SERVER_URL);
  } else {
    void win.loadFile(join(__dirname, '..', 'dist', 'index.html'));
  }
  return win;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let mainWindow: BrowserWindow | null = null;
  let launchPath: string | null = null;

  app.on('second-instance', (_event, argv) => {
    const p = extractLaunchPath(argv);
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
      if (p) mainWindow.webContents.send('event:openRepoRequest', p);
    }
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    const dataDir = process.env.ATLAS_DATA_DIR || app.getPath('userData');
    const logsDir = join(dataDir, 'logs');
    const worktreesRoot = join(dataDir, 'worktrees');
    mkdirSync(dataDir, { recursive: true });
    mkdirSync(worktreesRoot, { recursive: true });
    launchPath = extractLaunchPath(process.argv);

    const store = new Store(join(dataDir, 'atlasgit.db'));
    // Hydrate the first profile's Git identity from the user's existing global Git config (non-destructive).
    try {
      const activeId = store.getActiveProfileId();
      const profile = store.getProfile(activeId);
      if (profile && (!profile.authorName || !profile.authorEmail)) {
        const name = spawnSync('git', ['config', '--global', '--get', 'user.name'], { encoding: 'utf8', windowsHide: true }).stdout?.trim();
        const email = spawnSync('git', ['config', '--global', '--get', 'user.email'], { encoding: 'utf8', windowsHide: true }).stdout?.trim();
        if (name && !profile.authorName) profile.authorName = name;
        if (email && !profile.authorEmail) profile.authorEmail = email;
        store.updateProfile(profile);
      }
    } catch {
      /* identity is optional at startup */
    }

    const initialPrefs = store.getPreferences(store.getActiveProfileId());
    const logger = new AppLogger(logsDir, initialPrefs.extendedLogging);
    const broadcast = (channel: string, payload: unknown): void => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send(channel, payload);
      }
    };
    const log = (level: 'info' | 'warn' | 'error', message: string, detail?: string): void => logger.log(level, 'app', message, detail);
    logger.onEntry((entry) => broadcast('event:log', entry));

    const vault = new CredentialVault(store, {
      isAvailable: () => {
        try {
          return safeStorage.isEncryptionAvailable();
        } catch {
          return false;
        }
      },
      encrypt: (plain) => safeStorage.encryptString(plain),
      decrypt: (cipher) => safeStorage.decryptString(cipher),
    });

    const getGitPath = (): string => store.getPreferences(store.getActiveProfileId()).gitExecutable?.trim() || 'git';
    const activityTimers = new Map<string, NodeJS.Timeout>();
    const git = new GitService({
      store,
      getGitPath,
      openPath: (p) => shell.openPath(p),
      onChanged: (repoPath, operation, snapshot) => {
        broadcast('event:repoChanged', { repoPath, operation, snapshot });
        const prefs = store.getPreferences(store.getActiveProfileId());
        if (prefs.teamAutoPublish && team.hasSession()) {
          const prev = activityTimers.get(repoPath);
          if (prev) clearTimeout(prev);
          const timer = setTimeout(() => {
            activityTimers.delete(repoPath);
            void team.invoke('publishActivity', {
              repoName: snapshot.name, repoPath: snapshot.path, branch: snapshot.head.branch ?? 'detached HEAD',
              modifiedFiles: snapshot.files.map((f) => f.path), ahead: snapshot.ahead, behind: snapshot.behind,
            }).catch((err) => logger.warn('team', 'Auto-publish activity failed', err instanceof Error ? err.message : String(err)));
          }, 2000);
          activityTimers.set(repoPath, timer);
        }
      },
      onLog: (level, message, detail) => logger.log(level, 'git', message, detail),
    });

    const providers = new ProviderService(store, vault, (level, message, detail) => logger.log(level, 'integrations', message, detail));
    const team = new TeamService(
      store, vault,
      async (url) => { await shell.openExternal(url); },
      (level, message, detail) => logger.log(level, 'team', message, detail),
    );
    const ai = new AiService(
      store, vault, git, () => team.getPolicy(),
      (level, message, detail) => logger.log(level, 'ai', message, detail),
      (usage) => {
        if (team.hasSession()) {
          void team.invoke('reportAiUsage', usage).catch(() => undefined);
        }
      },
    );
    const agents = new AgentService(
      store, git, worktreesRoot,
      (event) => broadcast('event:agent', event),
      (level, message, detail) => logger.log(level, 'agents', message, detail),
    );

    registerIpc({
      store, logger, vault, git, providers, ai, agents, team, dataDir, logsDir,
      getWindow: () => mainWindow, launchPath,
    });

    logger.info('app', `atlasgit ${app.getVersion()} starting (${process.platform}/${process.arch})`);

    mainWindow = createWindow();
    mainWindow.on('closed', () => { mainWindow = null; });

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        mainWindow = createWindow();
        mainWindow.on('closed', () => { mainWindow = null; });
      }
    });
    app.on('before-quit', () => {
      agents.dispose();
      for (const t of activityTimers.values()) clearTimeout(t);
    });
    app.on('will-quit', () => {
      logger.info('app', 'atlasgit exiting');
      store.close();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
