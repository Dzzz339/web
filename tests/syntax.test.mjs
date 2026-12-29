import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function listJsFiles(dir) {
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.js'))
    .sort()
    .map((name) => path.join(dir, name));
}

test('all frontend JS files pass node --check', () => {
  const files = [
    ...listJsFiles(path.join(ROOT, 'www/js')),
    ...listJsFiles(path.join(ROOT, 'www/js/pages')),
  ];
  assert.ok(files.length >= 25, `Expected at least 25 JS files, found ${files.length}`);

  for (const file of files) {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  }
});

test('version.json, updater.js, capacitor.config.json, and package.json are valid and synced', () => {
  const versionJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'www/version.json'), 'utf8'));
  const capConfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'capacitor.config.json'), 'utf8'));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

  assert.equal(versionJson.branch, 'phone-master');
  assert.ok(versionJson.version, 'version.json.version required');
  assert.ok(versionJson.commit, 'version.json.commit required');
  assert.ok(versionJson.apkUrl.endsWith('/stockeasy-v' + versionJson.version + '.apk'), 'version.json.apkUrl should point to versioned APK');

  const updaterSrc = fs.readFileSync(path.join(ROOT, 'www/js/updater.js'), 'utf8');
  assert.match(updaterSrc, new RegExp(`EMBEDDED_VERSION\\s*=\\s*'${versionJson.version}'`));
  assert.match(updaterSrc, new RegExp(`EMBEDDED_BUILD_ID\\s*=\\s*'${versionJson.commit}'`));

  assert.equal(capConfig.appId, 'ru.stockeasy.app');
  assert.equal(capConfig.webDir, 'www');
  assert.ok(pkg.dependencies['@capacitor/local-notifications'], 'missing @capacitor/local-notifications');
  assert.ok(pkg.dependencies['@capacitor/push-notifications'], 'missing @capacitor/push-notifications');
});

test('every local script and stylesheet in www/index.html exists on disk', () => {
  const html = fs.readFileSync(path.join(ROOT, 'www/index.html'), 'utf8');
  const refs = [];
  for (const match of html.matchAll(/<(?:script[^>]+src|link[^>]+href)="([^"]+)"/gi)) {
    const raw = match[1];
    if (/^https?:\/\//i.test(raw) || raw.startsWith('data:')) continue;
    refs.push(raw.split('?')[0]);
  }
  assert.ok(refs.length > 20, 'Expected local asset references in index.html');
  for (const rel of refs) {
    const abs = path.join(ROOT, 'www', rel);
    assert.ok(fs.existsSync(abs), `Missing asset referenced in index.html: www/${rel}`);
  }
});

test('Android Gradle signingConfigs.release and GitHub workflow assembleRelease are configured', () => {
  const buildGradle = fs.readFileSync(path.join(ROOT, 'android/app/build.gradle'), 'utf8');
  assert.match(buildGradle, /signingConfigs\s*\{[\s\S]*release\s*\{/);
  assert.match(buildGradle, /hasReleaseSigning\s*\?\s*signingConfigs\.release\s*:\s*signingConfigs\.debug/);

  const workflow = fs.readFileSync(path.join(ROOT, '.github/workflows/build-android.yml'), 'utf8');
  assert.match(workflow, /\.\/gradlew\s+assembleRelease/);
  assert.match(workflow, /APP_APK_FILENAME/);
  assert.match(workflow, /app-release\.apk/);
  assert.match(workflow, /STOCKEASY_RELEASE_MANIFEST/);
  assert.match(workflow, /refs\/tags\/android-live/);
  assert.match(workflow, /ANDROID_KEYSTORE_BASE64/);
});
