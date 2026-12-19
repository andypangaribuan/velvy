#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const releaseDir = path.join(rootDir, 'release');

const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const version = String(pkg.version || '').trim();
if (!version) {
  console.error('Missing version in package.json');
  process.exit(1);
}

const owner = process.env.VELVY_GITHUB_OWNER || 'andypangaribuan';
const repo = process.env.VELVY_GITHUB_REPO || 'velvy';
const tag = process.env.VELVY_RELEASE_TAG || `v${version}`;

const zipName = `Velvy-${version}-arm64.zip`;
const dmgName = `Velvy-${version}-arm64.dmg`;
const zipPath = path.join(releaseDir, zipName);
const dmgPath = path.join(releaseDir, dmgName);

if (!fs.existsSync(zipPath)) {
  console.error(`Expected ${zipPath} — run "npm run chromium:build" first.`);
  process.exit(1);
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

const zipSha256 = await sha256File(zipPath);
const zipSize = fs.statSync(zipPath).size;
const hasDmg = fs.existsSync(dmgPath);
const dmgSha256 = hasDmg ? await sha256File(dmgPath) : null;

const baseDownloadUrl = `https://github.com/${owner}/${repo}/releases/download/${encodeURIComponent(tag)}`;
const notes = (process.env.VELVY_RELEASE_NOTES || '').trim() || `Velvy v${version} for macOS Apple Silicon (arm64).`;

const manifest = {
  version,
  publishedAt: new Date().toISOString(),
  notes,
  releaseUrl: `https://github.com/${owner}/${repo}/releases/tag/${encodeURIComponent(tag)}`,
  arm64: {
    zipUrl: `${baseDownloadUrl}/${encodeURIComponent(zipName)}`,
    sha256: zipSha256,
    size: zipSize,
    dmgUrl: hasDmg ? `${baseDownloadUrl}/${encodeURIComponent(dmgName)}` : null
  }
};

const manifestPath = path.join(releaseDir, 'latest.json');
fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

const checksumLines = [`${zipSha256}  ${zipName}`];
if (hasDmg && dmgSha256) {
  checksumLines.push(`${dmgSha256}  ${dmgName}`);
}
const sumsPath = path.join(releaseDir, 'SHA256SUMS.txt');
fs.writeFileSync(sumsPath, `${checksumLines.join('\n')}\n`, 'utf8');

console.log(`Generated ${manifestPath} and ${sumsPath}`);
console.log(`  version : ${version} (${tag})`);
console.log(`  zip     : ${zipName} (${(zipSize / (1024 * 1024)).toFixed(1)} MB)`);
console.log(`  sha256  : ${zipSha256}`);
