# Public OAuth app setup for AtlasGit maintainers

AtlasGit uses OAuth **public clients** for browser sign-in. A public client only needs a
Client ID (also called an app/application ID). That ID is a public identifier — not a
password — and is meant to be committed with the source so that every build and every user
gets one-click sign-in with **no per-user setup** and **no secret baked into the binary**.

## Who edits `oauth-apps.json`?

Only the **project maintainer**, once, before building/releasing. `providers.rs` uses
`include_str!("../../oauth-apps.json")`, so the ID is compiled into the EXE/DMG/AppImage at
build time. End users download the installer and click **Sign in with GitHub** — there is
no JSON file to ship separately and nothing for them to configure. A fork or CI release
build gets the same public ID from the committed file automatically. To change the app
identity later, update the file, rebuild, and publish a new release (or launch with the
`ATLAS_*_CLIENT_ID` environment variable, which is a runtime override and is not compiled in).

> **Never commit or embed a client secret.** AtlasGit has no build variables or source
> fields for secrets. If a provider only offers confidential OAuth apps (requires a client
> secret), AtlasGit uses token/app-password sign-in for that provider instead.

## Where the IDs live

Edit `src-tauri/oauth-apps.json`:

```json
{
  "github": "Iv1.xxxxxxxxxxxxxxxx",
  "gitlab": "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
}
```

Keys: `github`, `gitlab`, `github-enterprise`, `gitlab-self-managed`, `bitbucket`, `jira`.
Leaving a key empty means that provider's one-click button reports "not configured" and
token sign-in remains available.

For development, tests, or a private fork you can override any ID at **runtime** with an
environment variable (this is not compiled into the app):

- `ATLAS_GITHUB_CLIENT_ID`
- `ATLAS_GITLAB_CLIENT_ID`
- `ATLAS_GITHUB_ENTERPRISE_CLIENT_ID`
- `ATLAS_GITLAB_SELF_MANAGED_CLIENT_ID`

## GitHub (`github`)

1. Go to GitHub ▸ Settings ▸ Developer settings ▸ **OAuth Apps** ▸ **New OAuth App**
   (or use a GitHub App).
2. Name: `AtlasGit`. Homepage URL: the project repository URL. Authorization callback URL:
   `http://127.0.0.1:53682/callback` (required by the form; Device Flow does not use it).
3. After creating the app, open its settings and enable **Device Flow**.
4. Copy the **Client ID** (not the client secret) into `src-tauri/oauth-apps.json` under
   `github`. Commit it.

How it works: AtlasGit runs GitHub's OAuth 2.0 Device Flow. The browser shows a one-time
code, the user approves access, and GitHub returns **that user's own** access token. GitHub
issuing refresh tokens for device-flow tokens allows renewal with the public Client ID
only (`client_secret` is not required for device-flow-generated tokens). Tokens are stored
encrypted on the user's machine (Windows DPAPI). Nothing in the app grants access without
each user's explicit browser approval.

## GitLab (`gitlab`)

1. Create an OAuth application for AtlasGit on GitLab (user or group/instance owned).
2. Redirect URI: `http://127.0.0.1:53682/callback`.
3. Scopes: `api`, `read_user`, `read_repository`, `write_repository`.
4. Uncheck **Confidential** so it is a public client using PKCE S256 without a secret.
5. Copy the **Application ID** into `src-tauri/oauth-apps.json` under `gitlab`. Commit it.

## Self-hosted servers

GitHub Enterprise Server and GitLab Self-Managed require an OAuth application registered
on **that server**; there is no universal shared app. The server administrator registers
one (same settings as above) and the user pastes its **public Client ID** once into
AtlasGit's sign-in dialog. No client secret is needed.

## Providers that need token sign-in

- **Bitbucket Cloud**: OAuth consumers require a client secret and Bitbucket ignores PKCE,
  so public builds use app passwords / access tokens.
- **Jira Cloud**: Atlassian 3LO apps are confidential clients (client secret required), so
  public builds use API tokens with the account email.
- **Bitbucket Data Center, Azure DevOps, Jira Data Center, Trello**: use PAT/token sign-in.

## Security notes

- Client IDs are public identifiers; committing them does not let anyone access a user's
  account without that user approving the app in the browser.
- Never add `client_secret` to `oauth-apps.json`, CI variables, or `option_env!`/`env!`
  macros. Anything compiled into a desktop binary can be extracted.
- User access/refresh tokens live in the encrypted vault and never leave the machine
  except in the provider's `Authorization` header.
