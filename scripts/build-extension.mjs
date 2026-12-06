import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const extensionRoot = path.join(repoRoot, 'browser-extension');
const distRoot = path.join(repoRoot, 'dist');

function copyExtension(target, omittedFiles) {
  fs.rmSync(target, { recursive: true, force: true });
  fs.mkdirSync(target, { recursive: true });
  fs.cpSync(extensionRoot, target, {
    recursive: true,
    filter(source) {
      const relativePath = path.relative(extensionRoot, source);
      return relativePath === '' || !(
        relativePath === 'tests'
        || relativePath.startsWith(`tests${path.sep}`)
        || omittedFiles.includes(relativePath)
      );
    }
  });
}

const chromiumDir = path.join(distRoot, 'chromium');
const firefoxDir = path.join(distRoot, 'firefox');
copyExtension(chromiumDir, ['manifest.firefox.json']);
copyExtension(firefoxDir, ['manifest.json', 'manifest.firefox.json']);
fs.copyFileSync(
  path.join(extensionRoot, 'manifest.firefox.json'),
  path.join(firefoxDir, 'manifest.json')
);

console.log(`Built Chromium extension: ${chromiumDir}`);
console.log(`Built Firefox extension: ${firefoxDir}`);
