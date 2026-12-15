// Builds the web game and makes the Capacitor project in ./app (run from the repo root).
import fs from 'node:fs'; import path from 'node:path'; import { execSync } from 'node:child_process';
const sh = (c, cwd = '.') => { console.log('$ ' + c); execSync(c, { stdio: 'inherit', cwd, shell: true }); };
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, ''));
const app = readJson('app.json'), ad = readJson('admob.json');

// 1. find the game folder. The AI Studio ZIP can be uploaded as it is: it is extracted here.
const zips = fs.readdirSync('game').filter((x) => x.toLowerCase().endsWith('.zip'));
if (zips.length) {
  fs.rmSync('game_unzipped', { recursive: true, force: true });
  sh(`unzip -q -o "game/${zips[0]}" -d game_unzipped`);
}
let g = zips.length ? 'game_unzipped' : 'game';
for (let i = 0; i < 3; i++) {
  const items = fs.readdirSync(g).filter((x) => !x.startsWith('.') && x !== 'PUT_GAME_FILES_HERE.md' && x !== '__MACOSX');
  if (items.includes('package.json') || items.includes('index.html')) break;
  const dirs = items.filter((x) => fs.statSync(path.join(g, x)).isDirectory());
  if (dirs.length === 1) g = path.join(g, dirs[0]); else break;
}
console.log('Game folder:', g);
if (!fs.existsSync(path.join(g, 'package.json')) && !fs.existsSync(path.join(g, 'index.html')))
  throw new Error('No game found. Upload the files from the AI Studio ZIP into the "game" folder.');

// 2. build it
let www = g;
if (fs.existsSync(path.join(g, 'package.json'))) {
  sh(fs.existsSync(path.join(g, 'package-lock.json')) ? 'npm ci --legacy-peer-deps || npm install --legacy-peer-deps' : 'npm install --legacy-peer-deps', g);
  sh('npx vite build --base ./ || npm run build', g);
  www = ['dist', 'build', 'out'].map((d) => path.join(g, d)).find((d) => fs.existsSync(path.join(d, 'index.html')));
  if (!www) throw new Error('Build finished but no dist/index.html was found.');
}
fs.rmSync('app', { recursive: true, force: true }); fs.mkdirSync('app/www', { recursive: true });
fs.cpSync(www, 'app/www', { recursive: true });

// 2b. put your privacy policy link into the game (replaces the placeholder link)
if (app.privacyUrl) {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  for (const f of walk('app/www').filter((f) => /\.(js|html)$/.test(f))) {
    const s = fs.readFileSync(f, 'utf8');
    if (s.includes('https://example.github.io/privacy.html')) fs.writeFileSync(f, s.split('https://example.github.io/privacy.html').join(app.privacyUrl));
  }
}

// 3. inject the ads bridge at the very start of <head>
const cfg = { testAds: ad.testAds !== false, bannerId: ad.bannerId || '', interstitialId: ad.interstitialId || '', rewardedId: ad.rewardedId || '', configUrl: app.configUrl || '' };
fs.writeFileSync('app/www/gamebridge.js', 'window.__GB_CFG=' + JSON.stringify(cfg) + ';\n' + fs.readFileSync('builder/bridge.js', 'utf8'));
let html = fs.readFileSync('app/www/index.html', 'utf8');
html = html.replace(/<head([^>]*)>/i, '<head$1>\n<script src="./gamebridge.js"></script>');
html = html.replace(/(src|href)="\/(?!\/)/g, '$1="./');   // absolute paths -> relative
fs.writeFileSync('app/www/index.html', html);
const ext = [...html.matchAll(/<(?:script|link)[^>]+(?:src|href)="(https?:\/\/[^"]+)"/gi)].map((m) => m[1]);
if (ext.length) console.log('::warning::The game loads files from the internet (needs internet on the phone):\n' + ext.join('\n'));

// 4. Capacitor project
const pkg = { name: 'game-app', private: true, version: '1.0.0', dependencies: {
  '@capacitor/core': '^9.1.0', '@capacitor/android': '^9.1.0', '@capacitor/app': '^9.0.2', '@capacitor-community/admob': '^9.0.0' },
  devDependencies: { '@capacitor/cli': '^9.1.0', '@capacitor/assets': '^4.0.0' } };
fs.writeFileSync('app/package.json', JSON.stringify(pkg, null, 2));
fs.writeFileSync('app/capacitor.config.json', JSON.stringify({ appId: app.packageId, appName: app.appName, webDir: 'www', loggingBehavior: 'production',
  android: { backgroundColor: app.backgroundColor || '#0E1330' } }, null, 2));
sh('npm install', 'app');
sh('npx cap add android', 'app');

// 5. icon (icon.png in the repo root, 1024x1024)
if (fs.existsSync('icon.png')) {
  fs.mkdirSync('app/assets', { recursive: true }); fs.copyFileSync('icon.png', 'app/assets/icon.png');
  sh(`npx capacitor-assets generate --android --iconBackgroundColor "${app.backgroundColor || '#0E1330'}" --splashBackgroundColor "${app.backgroundColor || '#0E1330'}"`, 'app');
}

// 6. AdMob App ID, version, signing
const A = 'app/android/app';
let mf = fs.readFileSync(`${A}/src/main/AndroidManifest.xml`, 'utf8');
mf = mf.replace(/<application([^>]*)>/, `<application$1>\n        <meta-data android:name="com.google.android.gms.ads.APPLICATION_ID" android:value="${ad.appId}" />`);
fs.writeFileSync(`${A}/src/main/AndroidManifest.xml`, mf);
let gr = fs.readFileSync(`${A}/build.gradle`, 'utf8');
gr = gr.replace(/versionCode \d+/, `versionCode ${parseInt(app.versionCode, 10) || 1}`).replace(/versionName "[^"]*"/, `versionName "${app.versionName || '1.0.0'}"`);
gr = gr.replace(/buildTypes \{\s*release \{/, `signingConfigs {
        release {
            storeFile file(System.getenv("KEYSTORE_FILE") ?: "release.jks")
            storePassword System.getenv("KEY_PASSWORD")
            keyAlias "upload"
            keyPassword System.getenv("KEY_PASSWORD")
        }
    }
    buildTypes {
        release {
            signingConfig signingConfigs.release`);
gr = gr.replace('minifyEnabled true', 'minifyEnabled false');
fs.writeFileSync(`${A}/build.gradle`, gr);
sh('npx cap sync android', 'app');
console.log('READY: app/android');
