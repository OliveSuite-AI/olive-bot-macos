const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const nativeSource = fs.readFileSync(path.resolve(__dirname, '../PocketPal/DesktopPlatform.mm'), 'utf8');
const buildScript = fs.readFileSync(path.resolve(__dirname, '../scripts/build-whisper-server.sh'), 'utf8');

test('recognizes the official whisper.cpp GGML header bytes', () => {
  const converterMagic = Buffer.from([0x6c, 0x6d, 0x67, 0x67]);
  assert.equal(converterMagic.toString('ascii'), 'lmgg');
  assert.equal(converterMagic.readUInt32LE(0), 0x67676d6c);
  assert.match(nativeSource, /uint32_t value = /);
  assert.match(nativeSource, /return value == 0x67676d6c/);
  assert.doesNotMatch(nativeSource, /kWhisperModelMagic/);
});

test('builds the server target through the examples directory', () => {
  assert.match(buildScript, /-DWHISPER_BUILD_SERVER=ON/);
  assert.match(buildScript, /-DWHISPER_BUILD_EXAMPLES=ON/);
  assert.match(buildScript, /-DGGML_METAL=ON/);
  assert.match(buildScript, /-DGGML_METAL_EMBED_LIBRARY=ON/);
});

test('native model deletion validates file names, containment, and regular-file targets', () => {
  assert.match(nativeSource, /Model name must be a regular file name/);
  assert.match(nativeSource, /Model path must remain inside the PocketPal models directory/);
  assert.match(nativeSource, /attributesOfItemAtPath:path error:nil/);
  assert.match(nativeSource, /NSFileTypeRegular/);
  assert.match(nativeSource, /MODEL_NOT_FOUND/);
});
