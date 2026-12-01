import { createHash } from 'node:crypto';

// The pinned Emscripten glue reserves four pthreads. LOK needs more headroom
// during startup and SaveAs, especially on low-core x64 machines. This follows
// the engine's proposed default without modifying the WASM binary:
// https://github.com/matbeedotcom/libreoffice-document-converter/pull/20
const originalSha256 = 'ec4925ebc12832e7da56fe406a4a804265e58dfcb2c9cdcf5a3790c20ff8aad2';
const original = 'var pthreadPoolSize=4;';
const replacement = 'var pthreadPoolSize=8;';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

export function applyThreadPoolPatch(bytes) {
  let source = bytes.toString('utf8');
  if (hash(bytes) !== originalSha256) {
    source = source.replace(replacement, original);
    if (hash(Buffer.from(source)) !== originalSha256) {
      throw new Error('LibreOffice glue changed. Review the desktop thread pool compatibility patch before packaging.');
    }
  }
  if (source.split(original).length !== 2) throw new Error('LibreOffice thread pool patch anchor must occur exactly once.');
  const patched = Buffer.from(source.replace(original, replacement));
  return { bytes: patched, originalSha256, patchedSha256: hash(patched) };
}
