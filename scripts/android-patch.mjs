#!/usr/bin/env node
// Applies tracked Android customizations after `tauri android init`:
// - padded adaptive/legacy launcher icons (stops home-screen logo cropping)
// - native Android Keystore + BiometricPrompt + FLAG_SECURE plugin
// - biometric dependency and USE_BIOMETRIC permission
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const gen = path.join(root, 'src-tauri', 'gen', 'android');
if (!fs.existsSync(gen)) {
  console.error('src-tauri/gen/android not found. Run `npx tauri android init` first.');
  process.exit(1);
}

function copyRecursive(src, dst) {
  if (!fs.existsSync(src)) return;
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dst, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyRecursive(path.join(src, entry), path.join(dst, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
}

// 1. Launcher icons
const iconSrc = path.join(root, 'src-tauri', 'android', 'res');
const resDst = path.join(gen, 'app', 'src', 'main', 'res');
copyRecursive(iconSrc, resDst);

// 2. Native secure store plugin
const ktSrc = path.join(root, 'src-tauri', 'android', 'SecureStorePlugin.kt');
const ktDst = path.join(gen, 'app', 'src', 'main', 'java', 'com', 'ryz', 'auth', 'SecureStorePlugin.kt');
fs.mkdirSync(path.dirname(ktDst), { recursive: true });
fs.copyFileSync(ktSrc, ktDst);

// 3. Gradle dependency for BiometricPrompt
const gradlePath = path.join(gen, 'app', 'build.gradle.kts');
let gradle = fs.readFileSync(gradlePath, 'utf8');
if (!gradle.includes('androidx.biometric:biometric')) {
  gradle = gradle.replace(
    /dependencies\s*\{/,
    'dependencies {\n    implementation("androidx.biometric:biometric:1.1.0")'
  );
  fs.writeFileSync(gradlePath, gradle);
}

// 4. Manifest permission
const manifestPath = path.join(gen, 'app', 'src', 'main', 'AndroidManifest.xml');
let manifest = fs.readFileSync(manifestPath, 'utf8');
if (!manifest.includes('android.permission.USE_BIOMETRIC')) {
  manifest = manifest.replace(
    '<uses-permission android:name="android.permission.INTERNET" />',
    '<uses-permission android:name="android.permission.INTERNET" />\n    <uses-permission android:name="android.permission.USE_BIOMETRIC" />'
  );
  fs.writeFileSync(manifestPath, manifest);
}

console.log('Android patch applied: icons, SecureStorePlugin, biometric dependency.');
