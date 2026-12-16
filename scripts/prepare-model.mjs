import { cp, mkdir, readdir, copyFile, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = resolve(root, 'node_modules/@spotify/basic-pitch/model');
const target = resolve(root, 'public/model');
await mkdir(target, { recursive: true });
await cp(source, target, { recursive: true });
// Retain Spotify's license alongside the model distributed with the app.
const packageRoot = resolve(source, '..');
const license = (await readdir(packageRoot)).find(name => /^license(?:\..*)?$/i.test(name));
if (license) await copyFile(resolve(packageRoot, license), resolve(target, 'LICENSE'));
console.log('Basic Pitch model copied to public/model.');

// Pin the official browser model so local builds and Pages use the same weights.
const revision = 'de4888e6d448357ceafea10fc6010061c6f19a55';
const upstream = `https://raw.githubusercontent.com/marl/crepe/${revision}/`;
const crepeTarget = resolve(target, 'crepe');
await mkdir(crepeTarget, { recursive: true });
async function obtain(name, remotePath) {
  const path = resolve(crepeTarget, name);
  try { const cached = await readFile(path); if (cached.length) return cached; } catch { /* Download once. */ }
  const response = await fetch(new URL(remotePath, upstream), { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`CREPE download failed: ${remotePath} (${response.status})`);
  const bytes = Buffer.from(await response.arrayBuffer());
  await writeFile(path, bytes);
  return bytes;
}
const crepeModel = JSON.parse((await obtain('model.json', 'model/model.json')).toString('utf8'));
for (const group of crepeModel.weightsManifest) {
  for (const name of group.paths) {
    if (!/^[a-zA-Z0-9._-]+$/.test(name)) throw new Error('Invalid CREPE weight path');
    await obtain(name, `model/${name}`);
  }
}
await obtain('LICENSE', 'LICENSE');
await writeFile(resolve(crepeTarget, 'SOURCE.json'), JSON.stringify({ repository: 'marl/crepe', revision, variant: 'official browser model' }, null, 2));
console.log('CREPE browser model ready in public/model/crepe.');
