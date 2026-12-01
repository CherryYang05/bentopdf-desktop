import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { desktopRoot } from '../scripts/install-check.mjs';
import { applyCjkFontPatch } from '../patches/libreoffice-cjk-font.mjs';
import { applyThreadPoolPatch } from '../patches/libreoffice-thread-pool.mjs';

test('prepared Office assets remain idempotent and reject unrelated upstream changes', async () => {
  for (const [file, apply] of [
    ['browser.worker.global.js', applyCjkFontPatch],
    ['soffice.js', applyThreadPoolPatch],
  ]) {
    const bytes = await readFile(join(desktopRoot, 'site/libreoffice-wasm', file));
    const patched = apply(bytes);
    assert.deepEqual(apply(patched.bytes), patched);
    assert.throws(() => apply(Buffer.concat([patched.bytes, Buffer.from('\n// unexpected upstream change')])));
  }
});

test('previously prepared CJK worker is upgraded without losing its font preRun', async () => {
  const current = await readFile(join(desktopRoot, 'site/libreoffice-wasm/browser.worker.global.js'));
  const patched = applyCjkFontPatch(current);
  const legacy = Buffer.from(patched.bytes.toString('utf8').replace('noInitialRun:true,', ''));
  assert.deepEqual(applyCjkFontPatch(legacy), patched);
  assert.match(patched.bytes.toString('utf8'), /noInitialRun:true,preRun:\[/);
});
