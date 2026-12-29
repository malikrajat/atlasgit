/**
 * Central runtime configuration shared by renderer code.
 *
 * Keep timers, storage keys, buffer limits and toast durations here instead of
 * scattering magic numbers across components. Rust-side defaults live in
 * `src-tauri/src/defaults.rs` and should be kept in sync where relevant.
 */
export const APP_CONFIG = {
  appName: 'atlasgit',
  /** Official GitHub Sponsors page used by the in-app Sponsor buttons and README. */
  sponsorUrl: 'https://github.com/sponsors/malikrajat',

  timings: {
    /** Minimum delay between visible-window auto-fetch wakeups. */
    autoFetchMinTickMs: 60_000,
    /** How often an active Team Server session is refreshed while the window is visible. */
    teamRefreshMs: 5 * 60_000,
    /** Delay before the first automatic update check after startup. */
    updateStartupDelayMs: 1800,
    /** Periodic update check interval while the window is visible. */
    updateCheckIntervalMs: 6 * 60 * 60_000,
    /** Minimum age of the last check before a focus change triggers another one. */
    updateFocusMinAgeMs: 60 * 60_000,
    /** Do not write `lastUpdateCheckAt` more often than this. */
    updatePersistMinGapMs: 60_000,
  },

  storageKeys: {
    recentCommands: 'atlasgit:recentCommands',
    leftSections: 'atlasgit:leftSections',
    pullMode: 'atlasgit:pullMode',
  },

  limits: {
    /** Maximum log entries kept in renderer memory. */
    rendererLogs: 450,
    bootstrapLogs: 200,
    refreshLogs: 400,
    maxToasts: 5,
    maxClosedTabs: 12,
    terminalScrollback: 4000,
    terminalBufferChars: 300_000,
    terminalBufferKeepChars: 200_000,
  },

  toastDurationMs: {
    success: 4200,
    info: 6000,
    warning: 6000,
    error: 0,
  },
} as const;

export type ToastDurationKind = keyof typeof APP_CONFIG.toastDurationMs;
