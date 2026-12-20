#!/usr/bin/env node
/**
 * Originality, copy-accuracy and packaging guard for AtlasGit.
 *
 * Fails if shipped UI copy, documentation, build output, release artifacts or
 * tracked files contain third-party product names, retired feature labels,
 * inaccurate absolute privacy claims, or committed scratch/installer material.
 *
 * Rejected phrases are assembled from fragments so the guard can do its job
 * without repeating those phrases in the repository's own text.
 *
 * Run with: npm run check:provenance
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];
const t = (...parts) => parts.join('');
const rx = (...parts) => new RegExp(parts.join(''), 'i');

const BRAND_PROBES = [
  { label: 'third-party Git client brand', re: rx('\\b(?:git\\s*)?', 'kra', 'ken\\b'), probes: [t('git', 'kra', 'ken'), t('Git', 'Kra', 'ken')] },
  { label: 'third-party vendor name', re: rx('\\b', 'axo', 'soft', '\\b'), probes: [t('Axo', 'soft')] },
  { label: 'third-party IDE extension brand', re: rx('\\bgit', 'lens', '\\b'), probes: [t('Git', 'Lens')] },
  { label: 'retired landing-page feature label', re: rx('\\bLaunch', 'pad\\b'), probes: [t('Launch', 'pad')] },
  { label: 'retired diagram feature label', re: rx('\\bCode', 'maps?\\b'), probes: [t('Code', 'maps'), t('Code', 'map')] },
];

// Every rule in this list is checked against shipped source, built renderer
// assets and installers. `probes` are the fixed strings searched in binaries.
const BANNED_TEXT = [
  ...BRAND_PROBES,
  { label: 'retired multi-repo feature label', re: rx('Work', 'spaces?', '\\s*&\\s*', 'Repos'), probes: [t('Work', 'spaces & Repos'), t('Work', 'space & Repos')] },
  { label: 'retired scoped-rules label', re: rx('Work', 'space-wide AI rules'), probes: [t('Work', 'space-wide AI rules')] },
  { label: 'retired launch-restore label', re: rx('Reopen work', 'space on launch'), probes: [t('Reopen work', 'space on launch')] },
  { label: 'retired loading copy', re: rx('Loading your work', 'space'), probes: [t('Loading your work', 'space')] },
  { label: 'retired empty-state wording', re: rx('different search,\\s*', 'work', 'space'), probes: [t('different search, work', 'space')] },
  { label: 'retired shared-group UI wording', re: rx('\\b(?:shared|team)\\s+', 'work', 'spaces?\\b'), probes: [t('shared work', 'space'), t('Shared work', 'space'), t('team work', 'space'), t('Team work', 'space')] },
  { label: 'retired group select label', re: rx('label:\\s*[\'"]Work', 'space[\'"]'), probes: [t("label: 'Work", "space'"), t('label: "Work', 'space"')] },
  { label: 'retired default group name', re: rx('"Work', 'space"\\.to_string\\(\\)'), probes: [t('"Work', 'space".to_string()')] },
  { label: 'retired group validation wording', re: rx('Work', 'space name is required'), probes: [t('Work', 'space name is required')] },
  { label: 'retired shared-group error wording', re: rx('Shared work', 'space not found'), probes: [t('Shared work', 'space not found')] },
  { label: 'retired shared-group audit action', re: rx('work', 'space\\.shared\\.(?:create|update|delete)'), probes: [t('work', 'space.shared.')] },
  { label: 'capitalized multi-repo feature label', re: new RegExp('\\bWork' + 'spaces\\b'), probes: [] },
  { label: 'retired conflict action label', re: rx('\\bAuto-', 'resolve with AI\\b'), probes: [t('Auto-', 'resolve with AI')] },
  { label: 'retired agent dialog label', re: rx('\\bStart an ', 'Agent Session\\b'), probes: [t('Start an ', 'Agent Session')] },
  { label: 'retired agent-session feature label', re: rx('\\bAgent\\s+', 'Sessions?\\b'), probes: [t('Agent ', 'Sessions'), t('Agent ', 'Session'), t('agent ', 'sessions'), t('agent ', 'session')] },
  { label: 'retired setup label', re: new RegExp('\\bSetup ' + 'Commands\\b'), probes: [t('Setup ', 'Commands')] },
  { label: 'retired preferences search copy', re: rx('Changes save ', 'automatically|Search ', 'settings'), probes: [t('Changes save ', 'automatically'), t('Search ', 'settings')] },
  { label: 'retired assistant name', re: rx('\\bAI ', 'Copi', 'lot\\b'), probes: [t('AI ', 'Copi', 'lot')] },
  { label: 'retired planner name', re: rx('\\bcommit ', 'com', 'poser\\b'), probes: [t('commit ', 'com', 'poser'), t('Commit ', 'com', 'poser'), t('Commit ', 'Com', 'poser')] },
  { label: 'retired diagnostics section name', re: rx('\\bLogs & ', 'Diagnostics\\b'), probes: [t('Logs & ', 'Diagnostics')] },
  { label: 'retired clone/derived overstatement', re: rx('\\bnot a ', 'clone\\b|\\bnot ', 'derived from\\b'), probes: [t('not a ', 'clone'), t('not ', 'derived from')] },
  { label: 'unqualified full-locality claim', re: rx('100%\\s+', 'local'), probes: [t('100% ', 'local'), t('100% ', 'Local')] },
  { label: 'unqualified absolute-privacy claim', re: rx('completely ', 'private'), probes: [t('completely ', 'private'), t('Completely ', 'private')] },
  { label: 'unqualified absolute-locality claim', re: rx('nothing leaves your ', '(?:machine|computer)'), probes: [t('Nothing leaves your ', 'machine'), t('nothing leaves your ', 'machine'), t('Nothing leaves your ', 'computer')] },
  { label: 'colloquial telemetry wording', re: rx('\\bphones ', 'home\\b'), probes: [t('phones ', 'home'), t('Phones ', 'home')] },
  { label: 'inaccurate network-trigger wording', re: rx('when you ', 'trigger them'), probes: [t('when you ', 'trigger them')] },
];

// Retired marketing/claim wording and third-party names must not exist
// anywhere in tracked text either (docs, README, TRADEMARKS, CHANGELOG, code).
const REPO_WIDE_BANNED_TEXT = [
  ...BRAND_PROBES,
  ...BANNED_TEXT.filter((rule) => [
    'retired assistant name',
    'retired agent-session feature label',
    'retired clone/derived overstatement',
    'unqualified full-locality claim',
    'unqualified absolute-privacy claim',
    'unqualified absolute-locality claim',
    'colloquial telemetry wording',
    'inaccurate network-trigger wording',
  ].includes(rule.label)),
];

const SHIPPED_SOURCE_DIRS = ['src', 'src-tauri/src', 'server/src'];
const SHIPPED_SOURCE_FILES = ['index.html', 'src-tauri/tauri.conf.json', 'package.json'];
const TEXT_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|rs|json|html|css|md|txt|yml|yaml|toml|py|ps1)$/i;

function rel(file) {
  return path.relative(ROOT, file).replace(/\\/g, '/');
}

function walk(dir, skip = new Set()) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (skip.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, skip));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function scanTextFile(file, rules = BANNED_TEXT) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return;
  }
  const lines = text.split(/\r?\n/);
  for (const [i, line] of lines.entries()) {
    for (const rule of rules) {
      if (rule.re.test(line)) errors.push(`${rel(file)}:${i + 1}: ${rule.label}: ${line.trim().slice(0, 160)}`);
    }
  }
}

// 1) Shipped source and metadata.
for (const dir of SHIPPED_SOURCE_DIRS) {
  for (const file of walk(path.join(ROOT, dir))) {
    if (TEXT_EXT.test(file)) scanTextFile(file);
  }
}
for (const file of SHIPPED_SOURCE_FILES) {
  const full = path.join(ROOT, file);
  if (existsSync(full)) scanTextFile(full);
}

// 2) Built renderer assets and release artifacts (UTF-8 + UTF-16LE).
function bufferIncludes(buf, text) {
  if (buf.includes(Buffer.from(text, 'utf8'))) return true;
  if (buf.includes(Buffer.from(text, 'utf16le'))) return true;
  return false;
}

function scanArtifactFile(file) {
  const buf = readFileSync(file);
  for (const rule of BANNED_TEXT) {
    for (const probe of rule.probes || []) {
      if (probe && bufferIncludes(buf, probe)) {
        errors.push(`${rel(file)}: artifact contains ${rule.label} (${JSON.stringify(probe)})`);
        break;
      }
    }
  }
}

const artifactDirs = [
  path.join(ROOT, 'dist'),
  path.join(ROOT, 'release'),
  path.join(ROOT, 'src-tauri/target/release/bundle/nsis'),
  path.join(ROOT, 'src-tauri/target/release/bundle/msi'),
  path.join(ROOT, 'src-tauri/target/release/bundle/deb'),
  path.join(ROOT, 'src-tauri/target/release/bundle/rpm'),
  path.join(ROOT, 'src-tauri/target/release/bundle/appimage'),
];
for (const dir of artifactDirs) {
  for (const file of walk(dir)) {
    const info = statSync(file);
    if (info.size > 300 * 1024 * 1024) continue;
    scanArtifactFile(file);
  }
}

// 3) Tracked and staged files must not contain scratch/archive/installer material.
const brandFile = rx('(?:git', 'kra', 'ken|git-kra', 'ken)');
const FORBIDDEN_TRACKED = [
  { label: 'scratch/reference folder', re: /(^|\/)(?:reference-archive|docs\/reference|docs\/feature-parity|\.tmp)(\/|$)/i },
  { label: 'UI Automation dump', re: /(^|\/)uia-[^/]*\.txt$/i },
  { label: 'extracted application bundle', re: /\.asar$/i },
  { label: 'third-party competitor image or document', re: brandFile },
  { label: 'local automation log', re: /(^|\/)@?AutomationLog\.txt$/i },
  { label: 'legal-hold or archive bundle', re: /(^|\/)(?:_?legal[-_]archive|reference-archive|pre-cleanup)[^/]*(\/|$)/i },
  { label: 'committed binary installer/package', re: /\.(?:exe|msi|deb|rpm|appimage|dmg)$/i },
];

function checkTrackedNames(list, sourceLabel) {
  for (const file of list) {
    for (const rule of FORBIDDEN_TRACKED) {
      if (rule.re.test(file)) errors.push(`${file}: ${sourceLabel} file is a ${rule.label}`);
    }
  }
}

let tracked = [];
let staged = [];
try {
  const out = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  tracked = out.split('\0').filter(Boolean);
} catch {
  // git not available: still run content/artifact checks
}
try {
  const out = execFileSync('git', ['diff', '--cached', '--name-only', '-z'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  staged = out.split('\0').filter(Boolean);
} catch {
  // git not available or not a repo
}
checkTrackedNames(tracked, 'tracked');
checkTrackedNames(staged, 'staged');

// 3b) Repo-wide text scan for brand names and retired marketing/claims wording.
for (const file of tracked) {
  const full = path.join(ROOT, file);
  if (!TEXT_EXT.test(file)) continue;
  if (/^(package-lock\.json|src-tauri\/Cargo\.lock)$/.test(file)) continue;
  if (file === 'scripts/check-provenance.mjs') continue;
  scanTextFile(full, REPO_WIDE_BANNED_TEXT);
}
for (const file of staged) {
  if (!TEXT_EXT.test(file) || file === 'scripts/check-provenance.mjs') continue;
  scanTextFile(path.join(ROOT, file), REPO_WIDE_BANNED_TEXT);
}

// 4) Archive / build folders must stay outside the repository tree.
for (const forbiddenDir of ['_legal_archive', 'legal-archive', 'reference-archive']) {
  if (existsSync(path.join(ROOT, forbiddenDir))) {
    errors.push(`${forbiddenDir}: archive material must stay outside the repository`);
  }
}

// 5) Required notices, provenance documents, dependency notices and accurate
//    privacy wording must remain present.
const requiredNotices = [
  ['README.md', /independent/i, 'independence notice'],
  ['README.md', /THIRD_PARTY_NOTICES\.md/, 'third-party notices link'],
  ['README.md', /MIT License covers original/i, 'MIT license scope notice'],
  ['TRADEMARKS.md', /independent/i, 'independence notice'],
  ['TRADEMARKS.md', /THIRD_PARTY_NOTICES\.md/, 'third-party notices reference'],
  ['src/renderer/pages/AboutPage.tsx', /independent/i, 'in-app independence notice'],
  ['src/renderer/pages/AboutPage.tsx', /THIRD_PARTY_NOTICES\.md\?raw/, 'in-app third-party notices import'],
  ['src/renderer/pages/AboutPage.tsx', /Update checks contact GitHub Releases/i, 'accurate update-check disclosure in app About'],
  ['src-tauri/tauri.conf.json', /independent/i, 'installer independence notice'],
  ['CONTRIBUTING.md', /reverse engineering/i, 'no-reverse-engineering rule'],
  ['CONTRIBUTING.md', /npm run check:provenance/i, 'originality guard rule for contributors'],
  ['docs/INDEPENDENT_DESIGN.md', /provenance/i, 'provenance record'],
  ['THIRD_PARTY_NOTICES.md', /Lucide/i, 'Lucide ISC notice'],
  ['THIRD_PARTY_NOTICES.md', /ISC License/i, 'ISC license text'],
  ['THIRD_PARTY_NOTICES.md', /Apache License/i, 'Apache license text'],
  ['THIRD_PARTY_NOTICES.md', /React/i, 'React MIT notice'],
  ['.gitignore', /^\.tmp\/$/m, '.tmp ignored'],
];
for (const [file, re, label] of requiredNotices) {
  const full = path.join(ROOT, file);
  if (!existsSync(full)) {
    errors.push(`${file}: missing (${label})`);
    continue;
  }
  if (!re.test(readFileSync(full, 'utf8'))) errors.push(`${file}: missing ${label}`);
}

// 6) CI and release workflows must keep running the originality guard.
for (const workflow of ['.github/workflows/ci.yml', '.github/workflows/release.yml']) {
  const full = path.join(ROOT, workflow);
  if (!existsSync(full)) {
    errors.push(`${workflow}: missing CI/release workflow`);
    continue;
  }
  const text = readFileSync(full, 'utf8');
  if (!/check-provenance\.mjs|check:provenance/.test(text)) {
    errors.push(`${workflow}: originality guard is not wired into CI/release`);
  }
}

if (errors.length > 0) {
  console.error('Provenance check FAILED:');
  for (const err of errors) console.error(`  - ${err}`);
  process.exit(1);
}

console.log(
  `Provenance check passed: ${BANNED_TEXT.length} banned-copy/claim rules, ${tracked.length} tracked files, ` +
  `${staged.length} staged files, ${artifactDirs.filter((d) => existsSync(d)).length} artifact directories, ` +
  'notices and CI guards present.',
);
