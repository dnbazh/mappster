import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

const mcRoot = process.env.MC_ROOT ?? path.join(os.homedir(), 'AppData', 'Roaming', '.minecraft');
const version = process.env.MC_VERSION ?? '26.4.1';
const versionDir = path.join(mcRoot, 'versions', version);
const jarPath = path.join(versionDir, `${version}.jar`);
const metaPath = path.join(versionDir, `${version}.json`);

if (!fs.existsSync(jarPath) || !fs.existsSync(metaPath)) {
  throw new Error(`Minecraft ${version} jar/meta not found at ${versionDir}`);
}

const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
const cpEntries = [jarPath];
for (const lib of meta.libraries ?? []) {
  const rel = lib?.downloads?.artifact?.path;
  if (rel) {
    const full = path.join(mcRoot, 'libraries', rel);
    if (fs.existsSync(full)) cpEntries.push(full);
  }
}

const assetIndexId = meta?.assetIndex?.id ?? '36';
const assetIndexPath = path.join(mcRoot, 'assets', 'indexes', `${assetIndexId}.json`);
let ruPath = '';
if (fs.existsSync(assetIndexPath)) {
  const assetIndex = JSON.parse(fs.readFileSync(assetIndexPath, 'utf8'));
  const ruHash = assetIndex?.objects?.['minecraft/lang/ru_ru.json']?.hash;
  if (ruHash) {
    ruPath = path.join(mcRoot, 'assets', 'objects', ruHash.slice(0, 2), ruHash);
  }
}

const outJson = path.join(projectRoot, 'src', 'data', 'palette.generated.json');
const outAtlas = path.join(projectRoot, 'public', 'textures', 'blocks-atlas.png');
const outIconsDir = path.join(projectRoot, 'public', 'icons');
const javaFile = path.join(__dirname, 'ExtractMcPalette.java');

console.log(`[extract-mc-data] Using Minecraft ${version} (${cpEntries.length} jars), ru_ru=${ruPath ? 'found' : 'fallback'}`);
execFileSync(
  'java',
  ['-cp', cpEntries.join(path.delimiter), javaFile, jarPath, ruPath, outJson, outAtlas, outIconsDir],
  { stdio: 'inherit' },
);
