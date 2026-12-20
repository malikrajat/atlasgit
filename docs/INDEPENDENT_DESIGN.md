# Independent Design & Asset Provenance

This document records how AtlasGit's code, visual identity and documentation are authored, and the rules that apply going forward. It describes the current repository as a project record.

## Original work

- **Desktop runtime:** Rust + Tauri 2 with a React 19 / TypeScript renderer. The Git engine drives the user's own `git` executable with argument arrays (no shell). No Electron, Node.js or Chromium runtime is bundled with the desktop app.
- **Application code:** the Git orchestration layer, lane map layout engine, SQLite store, credential vault, provider adapters, Atlas AI client, Agent Tideboard (agent runs) and the optional self-hosted Team Server were written for AtlasGit. Integrations follow public REST API documentation and Git's documented command-line behaviour.
- **Visual identity:** the AtlasGit name, wordmark, application icon (generated from `scripts/gen-icon.py`), in-app brand mark, jade/amber palette, layout, CSS and interface copy are project assets created for AtlasGit. In-app interface icons use the open-source Lucide set (ISC); fonts are OS system fonts (no font files are bundled in the desktop app).
- **Website:** the static site, its pages, copy, illustrations and generated Open Graph cards are authored in the website repository. It self-hosts Inter and Space Grotesk under the SIL OFL 1.1 with license files included.

## Design principles

1. **Independent implementation.** AtlasGit is an original project; do not present it as a clone of, or as affiliated with or endorsed by, any other product.
2. **Functional compatibility, not expression copying.** Follow Git's documented command-line behaviour and public provider REST API documentation. Write UI copy, CSS, icons and documentation from scratch; generic Git terminology and standard workflow names are fine, distinctive third-party labels, themes, assets and help text are not.
3. **No third-party reference material in the repository.** Screenshots, scraped pages, UI-text dumps or notes about other products are never committed, shipped or used in tests, and must stay outside version control.
4. **No reverse engineering or extraction.** Do not unpack, decompile, disassemble, automate or scrape another product's application or help center to obtain UI strings, screenshots, assets or implementation details.
5. **Accurate claims and notices.** Privacy and platform claims must be verifiable; bundled open-source dependencies and their licenses are listed in `THIRD_PARTY_NOTICES.md`; third-party names are used only for identification and interoperability.

## Asset provenance

| Asset | Origin | License |
|---|---|---|
| Application icon family (`src-tauri/icons/**`) | Generated from `scripts/gen-icon.py` (hexagon "A" monogram drawn in code) and Tauri icon tooling | MIT (AtlasGit) |
| In-app brand mark | Inline SVG in `src/renderer/components/Shell.tsx` | MIT (AtlasGit) |
| UI icons | `lucide-react` / Lucide icon set | ISC |
| Fonts (desktop app) | System fonts only (no font files are bundled) | OS fonts |
| CSS themes | `src/renderer/styles.css` (authored in this repository; jade/amber studio palette) | MIT (AtlasGit) |
| Code editor component | CodeMirror 6 (`@codemirror/*`, `codemirror`) | MIT |
| Terminal component | xterm.js (`@xterm/xterm`, `@xterm/addon-fit`) | MIT |
| Syntax highlighting | PrismJS | MIT |
| State, HTTP, database, UI libraries | Declared in `package.json` and `src-tauri/Cargo.toml` | Their respective open-source licenses |
| Prompts / simulated conflict records used in UI flows | Project fixtures authored for this project | MIT (AtlasGit) |

Bundled open-source dependencies and license texts are listed in `THIRD_PARTY_NOTICES.md` and rendered in the app's About page. Third-party trademarks are used only for identification (see `TRADEMARKS.md`).

## Source tree map

- `src-tauri/` — Rust backend, Git engine, local SQLite store, credential vault, integrations, Atlas AI client, Agent Tideboard (agent runs) and Team Server client.
- `src/renderer/`, `src/shared/` — React UI, state store and TypeScript helpers.
- `server/` — optional self-hosted Node/Fastify Team Server.
- `src/main/` — earlier Electron/Node bridge retained for historical tests and reference; not bundled by the Tauri installer.
- `src-tauri/icons/**` and `scripts/gen-icon.py` — AtlasGit icon artwork.
- `scripts/check-provenance.mjs` — automated originality, copy and privacy-claim guard run in CI and release builds.
- `docs/` — project documentation, including this provenance record.
