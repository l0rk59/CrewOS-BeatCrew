#!/usr/bin/env node
// Lance le Gradle wrapper Android avec la bonne commande selon l'OS
// (gradlew.bat sous Windows, ./gradlew ailleurs), depuis beatcrew/.
// Usage : node scripts/android-gradle.mjs assembleDebug [tâches...]
// Le packaging de référence reste le CI (.github/workflows/beatcrew.yml) :
// signature release par secrets, versionCode = numéro de run.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const androidDir = join(root, 'android');
const isWindows = process.platform === 'win32';
const wrapper = join(androidDir, isWindows ? 'gradlew.bat' : 'gradlew');

if (!existsSync(wrapper)) {
  console.error('Projet Android introuvable : android/gradlew absent.');
  process.exit(1);
}

const tasks = process.argv.slice(2);
if (tasks.length === 0) {
  console.error('Usage : node scripts/android-gradle.mjs <tâche Gradle> [tâches...]');
  process.exit(1);
}

const result = spawnSync(wrapper, ['--no-daemon', ...tasks], {
  cwd: androidDir,
  stdio: 'inherit',
  shell: isWindows,
});
process.exit(result.status ?? 1);
