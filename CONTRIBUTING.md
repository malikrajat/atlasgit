# Contributing to AtlasGit

Thanks for your interest in improving AtlasGit. This project is MIT-licensed and welcomes bug reports, fixes, tests, translations and documentation improvements.

## Development setup

```bash
npm ci
npm run dev              # Tauri dev (Vite renderer + Rust backend)
npm run typecheck        # TypeScript check for the shipped renderer/shared code
npm run build:renderer   # Vite production build
npm test                 # cargo test --manifest-path src-tauri/Cargo.toml
npx vitest run           # TypeScript unit + server tests
npm run check:provenance # originality, copy and privacy-claim guard
```

Requirements: Node.js 22+, Rust stable, Git, and the platform prerequisites in [docs/BUILD_DISTRIBUTABLES.md](docs/BUILD_DISTRIBUTABLES.md).

## Originality and contribution rules

AtlasGit's interface, wording and visual identity are written from scratch for this project, and the repository guard enforces that. By contributing you confirm that:

1. **You wrote the contribution** or have the right to submit it under the MIT License, and you did not copy it from another product, website, help center or proprietary application.
2. **No code, assets, text, screenshots, help-center pages or other files from another Git client or commercial product** are added to the repository, tests, fixtures or documentation. This includes translated, minified, decompiled or lightly edited copies.
3. **Functional behaviour is the only reference.** Describe what Git or a provider API needs to do in your own words and implement it from public specifications (Git CLI semantics, public REST API documentation, standards).
4. **UI copy, CSS and icons are authored originally.** Do not recreate another product's distinctive labels, help hints, icons, theme, layout arrangement or marketing text. Generic Git terminology (commit, branch, merge, rebase, stash, tag, worktree, pull request, etc.) and standard workflow names (for example Gitflow) are fine.
5. **New dependencies** must use an OSI-approved permissive license compatible with MIT and be declared in `package.json` or `src-tauri/Cargo.toml`. UI icons come from the open-source Lucide set (`lucide-react`, ISC).
6. **The application icon family** is generated from `scripts/gen-icon.py`; do not add third-party logos or artwork.
7. **No reverse engineering or extraction from other products.** Do not install, inspect, decompile, disassemble, unpack (`app.asar` or similar), automate the UI of, or extract strings/screenshots/assets from any commercial or closed-source Git client or other product to develop AtlasGit. Do not copy its documentation, help-center pages or UI text. Work only from public specifications (Git CLI docs, public provider REST API docs, standards) and the project's own original material.
8. **Accurate, original product copy.** Describe AtlasGit in its own voice. Privacy wording must stay accurate: local-first by default, zero AtlasGit telemetry and core Git works offline; do not use unqualified absolute claims about data never leaving the machine or the app making no network requests. Always disclose the configurable GitHub Releases update check (enabled by default), optional background fetch (off by default) and any user-configured integrations, AI providers or team server.
9. **Third-party notices and licenses.** New dependencies must be reflected in `THIRD_PARTY_NOTICES.md` (shown in the app's About page) and keep their LICENSE/copyright notices. The website keeps the SIL OFL 1.1 license files beside the self-hosted Inter and Space Grotesk fonts. Never bundle a proprietary third-party product's code, artwork, icons, fonts or themes.
10. **Keep the tree clean.** Local scratch material under `.tmp/`, installers and archive bundles are not part of the repository and must never be committed, pushed or uploaded. Run `npm run check:provenance` (also enforced in CI and release workflows) before every push or release.

## Pull requests

- Keep changes focused and explain the user-visible effect.
- Add or update tests where behaviour changes (Rust tests under `src-tauri/tests`, TypeScript tests under `tests/`).
- Run `npm run typecheck`, `npm run build:renderer`, `npm run check:provenance` and `npm test` before submitting.
- Follow the existing code style and module layout; see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Brand and marks

See [TRADEMARKS.md](TRADEMARKS.md). Do not use the AtlasGit name or logo in a way that suggests an official release when you are distributing a modified build.

## Security

Please report vulnerabilities privately as described in [SECURITY.md](SECURITY.md), not in a public issue.
