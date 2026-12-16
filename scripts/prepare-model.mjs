import { cp, mkdir, readdir, copyFile } from 'node:fs/promises';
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
