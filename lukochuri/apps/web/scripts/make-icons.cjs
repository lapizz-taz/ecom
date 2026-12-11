// Renders the app icons (PNG) from the mascot SVG with Playwright's Chromium.
// Run once after changing public/icon.svg:  node scripts/make-icons.cjs
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');

const pub = path.join(__dirname, '..', 'public');
const svg = fs.readFileSync(path.join(pub, 'icon.svg'), 'utf8');

// Maskable: the mascot inside the 80% safe zone on a full-bleed background.
const maskable = svg
  .replace(
    '<rect width="100" height="100" rx="24" fill="#100f18"/>',
    '<rect width="100" height="100" fill="#100f18"/><g transform="translate(14 14) scale(0.72)">',
  )
  .replace('</svg>', '</g></svg>');

const jobs = [
  ['icon-192.png', 192, svg],
  ['icon-512.png', 512, svg],
  ['apple-touch-icon.png', 180, maskable],
  ['icon-maskable-512.png', 512, maskable],
];

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  for (const [file, size, source] of jobs) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<html><body style="margin:0;background:transparent">${source.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`,
    );
    await page.screenshot({
      path: path.join(pub, file),
      omitBackground: true,
      clip: { x: 0, y: 0, width: size, height: size },
    });
    console.log('wrote', file);
  }
  await browser.close();
})();
