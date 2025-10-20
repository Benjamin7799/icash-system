const fs = require('fs');
const path = require('path');

function copyDir(src, dest) {
  if (!fs.existsSync(dest)) fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

const srcDir = path.join(__dirname, '..', 'frontend', 'src');
const distDir = path.join(__dirname, '..', 'frontend', 'dist');
copyDir(srcDir, distDir);
console.log('Build complete: copied', srcDir, 'to', distDir);