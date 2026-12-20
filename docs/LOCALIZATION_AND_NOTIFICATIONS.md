# AtlasGit Localization, Developer Contact, Semantic Versioning & Notifications

Date: 2026-12-18 (follow-up pass)

## 1. Multi-language support (dependency-free i18n)

Files:
- `src/renderer/i18n.ts` — engine + built-in dictionaries (English source, German `de`, French `fr`).
- `src-tauri/src/services/locales.rs` — stores/loads/imports/exports custom language JSON files in `<dataDir>/locales/`.
- `src/renderer/components/Preferences.tsx` — **Preferences ▸ Language** section.
- `src-tauri/src/dispatch.rs` — `i18n` API domain (`list`, `save`, `remove`, `import`, `export`).
- Preference: `language` (default `en`).

Built-in languages:
| Code | Language |
|---|---|
| `en` | English (reference/fallback) |
| `de` | Deutsch (German) |
| `fr` | Français (French) |

Changing language applies immediately (no restart). Missing keys fall back to English, so partial translations are valid. Core UI translated: window menus, Start page, About/developer card, update dialog, Preferences navigation + Language/Updates/Notifications/Developer sections, key Git toolbar/lane map/diff/conflict/commit-planning controls, AI actions/notifications, error hints.

### Adding a language (no code changes)

1. Open **Preferences ▸ Language ▸ Export English template…** to get a JSON file with all keys.
2. Translate values and save as e.g. Spanish:
```json
{
  "format": "atlasgit-locale-v1",
  "code": "es",
  "name": "Español",
  "translations": {
    "File": "Archivo",
    "Save": "Guardar",
    "Cancel": "Cancelar"
  }
}
```
3. Import it with **Preferences ▸ Language ▸ Import language file…**, or simply drop the JSON file into `<dataDir>/locales/` and restart. It appears in the language dropdown and is stored as `<dataDir>/locales/<code>.json`. Custom languages can be removed from the same panel.

The file is validated: code must be letters/digits/`-`/`_` (max 24 chars), name required, at least one translation required; non-string values are ignored.

## 2. Developer / website / hire / contact (About section)

- `AboutPage.tsx` now renders a **Developer** card (initials avatar, name, role, bio) with:
  - **Hire me** — opens configured hire URL, otherwise `mailto:` to configured email, otherwise contact page, website, GitHub.
  - **Send a query** — opens a message composer (name, email, subject, message) with **Open in email app** (`mailto:`), **Open contact page** (URL with subject/message query params), **Copy message**, plus website/GitHub links.
  - **Website** and **GitHub Profile** links when configured.
- Editable profile links in **Preferences ▸ About ▸ Developer profile & contact links**:
  `developerName`, `developerRole`, `developerWebsite`, `developerEmail`, `developerHireUrl`, `developerContactUrl`, `developerGitHub`.
- Defaults: name `Rajat Malik`, role `Full-Stack & Desktop App Developer`, GitHub `https://github.com/malikrajat`. The exact website/email/hire/contact URLs were not provided, so they start empty and must be filled in Preferences (no misleading placeholder links).
- External opening supports `http(s)` and validated `mailto:` links only (dispatch `openExternalUrl`).

## 3. Semantic versioning

- Version bumped to **1.1.0** in `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`.
- Updater performs semantic version comparison (numeric MAJOR.MINOR.PATCH, pre-release ordering, build metadata ignored, leading `v` accepted) — tests in `src-tauri/tests/updater.rs`.
- Status bar and About show the running version from the backend instead of a hard-coded string.
- Update repository default remains `malikrajat/atlasgit`.

## 4. One-click update

- Update popup primary action is now **Update now (download & restart)** → `store.updateNow()` downloads with progress, verifies size/PE header/SHA-256 (when checksum asset exists), then immediately starts the silent installer and restart script. No second click required.
- "Later", "Skip this version", "Release page", "Cancel download", error retry remain available.

## 5. System-level notifications, sound, errors

- Backend `app.notifySystem` (`src-tauri/src/services/notify.rs`) sends native Windows notifications (WinRT toast; NotifyIcon balloon fallback) with optional default sound; text sanitized and passed via env variables (no script injection).
- Renderer `store.notify()` shows the in-app toast, plays a WebAudio chime (`utils/sound.ts`, no audio assets) and triggers the OS notification when `desktopNotifications` is enabled. Toggles: Preferences ▸ Notifications → Desktop/system notifications, Notification sound.
- Wired to operation completions/errors (fetch, pull, push, commit, undo/redo errors through `store.git`), AI results (`openCustomModal('ai-result'/'composer')`), commit-message generation, conflict AI suggestion, branch-name/gitignore/review actions, update download/install errors.
- Error hints (`gitErrorHint`) retained and translated in German/French for the main cases.

## 6. Verification

- `npm run typecheck` — PASS
- `npm run build:renderer` — PASS
- `cargo test --manifest-path src-tauri/Cargo.toml` — PASS (29 test functions, including new `locales` storage test and `notify` sanitization test; all previously existing tests pass)
- Not automatically verified: live native Windows toast visual/audio, real OAuth/GitHub release install, and WebView2 click-through of every new screen.
