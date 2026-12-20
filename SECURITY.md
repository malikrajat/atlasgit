# Security Policy

## Supported versions

Security fixes are applied to the latest release line (`1.11.x` and newer).

## Reporting a vulnerability

Please report security issues **privately** through GitHub's private vulnerability reporting / Security Advisories on the repository (`Security ▸ Report a vulnerability`) or by opening a minimal issue asking for a private channel on [github.com/malikrajat](https://github.com/malikrajat). Do not include exploit details, tokens or personal data in public issues.

Useful details to include:

- atlasgit version, OS and install type (installer/portable/source)
- Affected component (desktop app, Git engine, integration, updater, self-hosted Team Server)
- Reproduction steps and impact
- Whether you believe the issue is actively exploited

Please give a reasonable window for a fix before public disclosure.

## Security model (summary)

| Area | Implementation |
|---|---|
| Desktop runtime | Tauri 2 + Rust backend + system WebView2; no Electron/Node/Chromium bundled |
| IPC | Single typed `atlas_call` bridge; renderer has no filesystem/network/shell APIs |
| Tauri capabilities | Only `core:default`; no shell/fs/http plugins |
| Content Security Policy | Strict `csp` + `devCsp`; no remote scripts; `connect-src` limited to `self` + Tauri IPC (`freezePrototype` disabled for xterm.js compatibility) |
| Git execution | Argument arrays via `std::process::Command`, `GIT_TERMINAL_PROMPT=0`, no shell; timeouts kill hung processes |
| External URLs | Validated `http(s)`/`mailto`; opened with `ShellExecuteW` (never `cmd.exe /c start`) |
| Repository files | Canonical-root containment check (blocks `..` and symlink escapes) |
| Secrets at rest | Windows DPAPI; macOS/Linux XChaCha20-Poly1305 with `0600` key file; `0600` SQLite |
| Secrets in transit | HTTPS required for AI/integration/team-server/SSO endpoints (loopback `http://` excepted); tokens injected via askpass env or headers, never argv/logs; GPG passphrase via stdin |
| Updates | Trusted GitHub hosts only; mandatory SHA-256 checksum from release; size + package magic; re-hash immediately before install; installers confined to `<dataDir>/updates` |
| Logs/exports | Settings exports exclude secrets; logs exclude tokens; diagnostics exported only on explicit user action; bounded log size |
| Optional Team Server | scrypt password hashes, HMAC-SHA256 JWTs with revocation (`token_version`), RBAC with owner-only elevation, same-origin CORS default, security headers, single-use SSO state, rate limits |

## Company / enterprise deployment checklist

1. **Download only from official GitHub Releases** (or build from a reviewed commit). Confirm the published `SHA256SUMS.txt` matches the installer.
2. **Windows:** DPAPI binds credentials to the user account on that machine; protect user profiles and enable BitLocker.
3. **macOS (not currently available — see README):** no macOS release is provided because the developer cannot generate one. If a macOS build is ever produced, credentials would be encrypted with a per-installation key stored in `<dataDir>/vault.key` (mode `0600`); back up that key with the database and rely on full-disk encryption.
4. **Self-hosted Team Server:**
   - Put it behind a TLS reverse proxy (Caddy/Nginx/Traefik); never use plain HTTP on a network.
   - Set a strong `ATLAS_SERVER_SECRET` (≥ 32 characters) and protect the SQLite DB (`atlasgit-server.db`, created `0600` on Unix).
   - Set `ATLAS_DISABLE_REGISTRATION=1` after creating your organization if self-service sign-up is not desired.
   - Leave `ATLAS_CORS_ORIGINS` unset unless a browser frontend actually needs cross-origin access.
   - Configure OIDC/SAML with HTTPS issuer/entrypoint URLs and restrict allowed email domains.
   - Back up the database; rotate API/OAuth tokens and SSO client secrets periodically.
5. **AI / integrations:** BYOK — keys are stored encrypted locally and sent only to the provider endpoint you configure (HTTPS enforced). Review data-handling terms of your chosen provider; use local Ollama/LM Studio for sensitive code if required.
6. **Network egress:** desktop app only contacts configured AI/integration endpoints, your configured team server and GitHub Releases (updates/optional OAuth). No telemetry is sent.
7. **Do not** place secrets in `ATLAS_*` environment variables on shared machines or commit `.env` files; `.gitignore` already excludes common secret files.

## Dependency and supply-chain checks

Run before shipping a build:

```bash
npm ci
npm audit --omit=dev
cargo test --manifest-path src-tauri/Cargo.toml
cargo install cargo-audit
(cd src-tauri && cargo audit)
```

Pin GitHub Actions to commit SHAs in high-assurance environments (see recommendations in `docs/SECURITY_AUDIT.md`).
