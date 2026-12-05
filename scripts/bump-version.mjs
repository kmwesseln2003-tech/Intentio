// Stamps a new version on every JS import and the page, so browsers that cache
// hard (like Bluefy) load the new files. Run: npm run bump
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const version = String(Math.floor(Date.now() / 1000));
const stamp = (text) => text
  .replace(/(from\s+'\.\/[\w-]+\.js)(\?v=\w+)?'/g, `$1?v=${version}'`)
  .replace(/(src="js\/app\.js)(\?v=\w+)?"/g, `$1?v=${version}"`)
  .replace(/(href="style\.css)(\?v=\w+)?"/g, `$1?v=${version}"`)
  .replace(/(id="version"[^>]*>)[^<]*</, `$1v${version.slice(-5)}<`)
  .replace(/const VERSION = '[^']*'/, `const VERSION = 'intentio-${version}'`);

const files = ['index.html', 'sw.js', ...fs.readdirSync(path.join(root, 'js')).map((f) => `js/${f}`)];
for (const f of files) {
  const p = path.join(root, f);
  const before = fs.readFileSync(p, 'utf8');
  const after = stamp(before);
  if (after !== before) fs.writeFileSync(p, after);
}
console.log(`version ${version}`);
