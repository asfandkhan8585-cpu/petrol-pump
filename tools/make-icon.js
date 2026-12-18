// One-off helper: turns src/logo.webp into the app icons electron-builder uses
//   build/icon.ico  (multi-size, PNG-compressed entries — Windows 10/11)
//   build/icon.png  (256x256 fallback)
// Run with:  npx electron tools/make-icon.js
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src', 'logo.webp');
const OUT_ICO = path.join(ROOT, 'build', 'icon.ico');
const OUT_PNG = path.join(ROOT, 'build', 'icon.png');
const SIZES = [16, 24, 32, 48, 64, 128, 256];

// Assemble an .ico from a set of PNG buffers (Vista+ supports PNG-in-ICO).
function buildIco(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);            // reserved
  header.writeUInt16LE(1, 2);            // type 1 = icon
  header.writeUInt16LE(images.length, 4);

  const dir = Buffer.alloc(16 * images.length);
  let offset = 6 + dir.length;
  images.forEach((img, i) => {
    const e = i * 16;
    dir.writeUInt8(img.size >= 256 ? 0 : img.size, e + 0); // width  (0 = 256)
    dir.writeUInt8(img.size >= 256 ? 0 : img.size, e + 1); // height (0 = 256)
    dir.writeUInt8(0, e + 2);            // palette
    dir.writeUInt8(0, e + 3);            // reserved
    dir.writeUInt16LE(1, e + 4);         // color planes
    dir.writeUInt16LE(32, e + 6);        // bits per pixel
    dir.writeUInt32LE(img.data.length, e + 8);
    dir.writeUInt32LE(offset, e + 12);
    offset += img.data.length;
  });

  return Buffer.concat([header, dir, ...images.map(i => i.data)]);
}

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 320, height: 320 });
  // Load a blank page that lives in src/ so it is same-origin (file://) with the
  // logo and the browser is allowed to decode it.
  const tmpHtml = path.join(ROOT, 'src', '__icon_tmp.html');
  fs.writeFileSync(tmpHtml, '<!doctype html><html><body></body></html>');
  await win.loadFile(tmpHtml);

  const fileUrl = 'logo.webp';
  const images = [];
  for (const size of SIZES) {
    const dataUrl = await win.webContents.executeJavaScript(`
      (async () => {
        const img = new Image();
        img.src = ${JSON.stringify(fileUrl)};
        await img.decode();
        const c = document.createElement('canvas');
        c.width = c.height = ${size};
        const ctx = c.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        // contain the (square) logo into the canvas
        ctx.drawImage(img, 0, 0, ${size}, ${size});
        return c.toDataURL('image/png');
      })()
    `, true);
    const data = Buffer.from(dataUrl.split(',')[1], 'base64');
    images.push({ size, data });
    if (size === 256) fs.writeFileSync(OUT_PNG, data);
  }

  fs.writeFileSync(OUT_ICO, buildIco(images));
  try { fs.unlinkSync(tmpHtml); } catch {}
  console.log('Wrote', OUT_ICO, 'and', OUT_PNG);
  app.quit();
}).catch(err => { console.error('FAILED:', err && (err.stack || err.message || err)); app.exit(1); });
