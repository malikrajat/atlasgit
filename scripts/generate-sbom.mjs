#!/usr/bin/env node
// Generates a deterministic CycloneDX 1.5 JSON SBOM from package-lock.json and Cargo.lock.
// No network access or external packages are required.
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const outPath = resolve(process.argv[2] || 'atlasgit-sbom.cdx.json');
const root = resolve(process.cwd());

const readJson = (file) => JSON.parse(readFileSync(resolve(root, file), 'utf8'));
const appPkg = readJson('package.json');
const components = new Map();

// JavaScript / TypeScript dependencies from package-lock.json (lockfileVersion >= 2/3).
try {
  const lock = readJson('package-lock.json');
  const packages = lock.packages && typeof lock.packages === 'object' ? lock.packages : {};
  for (const [key, info] of Object.entries(packages)) {
    if (!key || !info || typeof info !== 'object') continue;
    const name = info.name || key.replace(/^.*node_modules\//, '');
    const version = info.version;
    if (!name || !version) continue;
    const purl = `pkg:npm/${encodeURIComponent(name).replace(/%2F/gi, '/')}@${encodeURIComponent(version)}`;
    if (components.has(purl)) continue;
    const component = {
      type: info.dev ? 'library' : 'library',
      name,
      version,
      purl,
      scope: info.dev ? 'optional' : 'required',
      properties: [{ name: 'atlasgit:dependency_scope', value: info.dev ? 'dev' : 'runtime' }],
    };
    if (info.license && typeof info.license === 'string') component.licenses = [{ license: { id: info.license } }];
    if (info.resolved && /^https?:\/\//.test(info.resolved)) {
      component.externalReferences = [{ type: 'distribution', url: info.resolved }];
    }
    components.set(purl, component);
  }
} catch (err) {
  console.error(`Warning: could not parse package-lock.json: ${err.message}`);
}

// Rust dependencies from Cargo.lock.
try {
  const cargoLock = readFileSync(resolve(root, 'src-tauri/Cargo.lock'), 'utf8');
  const packageBlocks = cargoLock.split('[[package]]').slice(1);
  for (const block of packageBlocks) {
    const name = /^name = "([^"]+)"/m.exec(block)?.[1];
    const version = /^version = "([^"]+)"/m.exec(block)?.[1];
    if (!name || !version) continue;
    const purl = `pkg:cargo/${encodeURIComponent(name)}@${encodeURIComponent(version)}`;
    if (components.has(purl)) continue;
    components.set(purl, {
      type: 'library',
      name,
      version,
      purl,
      properties: [{ name: 'atlasgit:ecosystem', value: 'cargo' }],
    });
  }
} catch (err) {
  console.error(`Warning: could not parse Cargo.lock: ${err.message}`);
}

let gitCommit = '';
try {
  gitCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
} catch { /* not a git checkout */ }

const componentList = [...components.values()].sort((a, b) => a.purl.localeCompare(b.purl));
const sbom = {
  bomFormat: 'CycloneDX',
  specVersion: '1.5',
  serialNumber: `urn:uuid:${appPkg.name}-${appPkg.version}`,
  version: 1,
  metadata: {
    timestamp: new Date().toISOString(),
    tools: { components: [{ type: 'application', name: 'atlasgit-generate-sbom', version: '1' }] },
    component: {
      type: 'application',
      name: appPkg.name,
      version: appPkg.version,
      purl: `pkg:npm/${appPkg.name}@${appPkg.version}`,
      ...(gitCommit ? { properties: [{ name: 'atlasgit:git_commit', value: gitCommit }] } : {}),
    },
  },
  components: componentList,
};
writeFileSync(outPath, `${JSON.stringify(sbom, null, 2)}\n`, 'utf8');
console.log(`Wrote CycloneDX SBOM with ${componentList.length} components to ${outPath}`);
