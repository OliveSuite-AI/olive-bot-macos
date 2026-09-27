const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createRagService} = require('../app/rag/service.cjs');

function setup({tokenize} = {}) {
  const entries = new Map();
  const indexes = new Map();
  const buildCalls = [];
  const binaryBuildCalls = [];
  let modelFingerprint = 'model-v1';
  let embeddings = 0;
  let releases = 0;
  const native = {
    async hashText(value) { return `sha256:${value.length}:${value}`; },
    async readKnowledge(key) { return entries.get(key) ?? null; },
    async writeKnowledge(key, value) { entries.set(key, value); },
    async removeKnowledge(key) { entries.delete(key); indexes.delete(key); },
    async buildIndex(key, ids, vectorsJSON) {
      buildCalls.push({key, ids, vectorsJSON});
      indexes.set(key, {ids, vectors: JSON.parse(vectorsJSON)});
    },
    async buildIndexBase64(key, ids, vectorsBase64, count, dimension) {
      const bytes = Buffer.from(vectorsBase64, 'base64');
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const values = Array.from({length: count * dimension}, (_, index) => view.getFloat32(index * 4, true));
      const vectors = Array.from({length: count}, (_, row) => values.slice(row * dimension, (row + 1) * dimension));
      binaryBuildCalls.push({key, ids, vectorsBase64, count, dimension, vectors});
      indexes.set(key, {ids, vectors});
    },
    async searchIndex(key, query, candidateIds, limit) {
      return (indexes.get(key)?.ids || []).filter(id => candidateIds.includes(id)).slice(0, limit).map((id, i) => ({id, score: 1 - i / 10}));
    },
  };
  const context = {
    embedding: async () => { embeddings += 1; return {embedding: Array.from({length: 8}, (_, i) => i + 1)}; },
    release: async () => { releases += 1; },
    ...(tokenize ? {tokenize} : {}),
  };
  const service = createRagService({
    native,
    ensureModel: async () => ({path: '/embedding.gguf', fingerprint: modelFingerprint}),
    initLlama: async () => context,
  });
  return {service, native, entries, buildCalls, binaryBuildCalls, setModelFingerprint(value) { modelFingerprint = value; }, get embeddings() { return embeddings; }, get releases() { return releases; }};
}

test('ingests, reads ready metadata, retrieves citations, and reuses unchanged chunks', async () => {
  const h = setup();
  const input = [{text: 'Rainfall advisory for Puri', sourceLabel: 'bulletin', page: 2}];
  const first = await h.service.ingest('pal', input, 'Advisory');
  assert.equal(typeof h.buildCalls[0].vectorsJSON, 'string');
  assert.deepEqual(JSON.parse(h.buildCalls[0].vectorsJSON), [Array.from({length: 8}, (_, i) => (i + 1) / Math.sqrt(204))]);
  assert.deepEqual(await h.service.read('pal'), {name: 'Advisory', chunkCount: 1, synthetic: false, status: 'ready', modelFingerprint: 'model-v1'});
  const result = await h.service.retrieve('pal', 'rainfall');
  assert.equal(result.matches.length, 1);
  assert.equal(result.matches[0].sourceLabel, 'bulletin');
  assert.equal(result.matches[0].page, 2);
  const second = await h.service.ingest('pal', input, 'Advisory');
  assert.equal(second.snapshotKey, first.snapshotKey);
  assert.equal(h.embeddings, 2);
  assert.equal(h.releases, 2);
  const snapshot = JSON.parse([...h.entries.values()].find(value => value.includes('"chunks"')));
  assert.equal(JSON.stringify(snapshot).includes('"_embedding"'), false);
});

test('keeps Agribot and StudyPal subject indexes in separate TurboVec snapshots', async () => {
  const h = setup();
  const agromet = await h.service.ingest('agromet-pal', [{id: 'agro', domain: 'agromet', crop: 'rice', text: 'Weather warning'}], 'Agromet');
  const study = await h.service.ingest('study-pal-mathematics', [{id: 'study', domain: 'studypal', subject: 'mathematics', text: 'Linear equations'}], 'Maths');
  assert.notEqual(agromet.snapshotKey, study.snapshotKey);
  assert.ok(agromet.snapshotKey.startsWith('agromet-pal-rag-'));
  assert.ok(study.snapshotKey.startsWith('study-pal-mathematics-rag-'));
});

test('failed snapshot build leaves the previous generation ready', async () => {
  const h = setup();
  await h.service.ingest('pal', [{text: 'stable'}], 'Stable');
  const old = await h.service.read('pal');
  h.native.buildIndex = async () => { throw new Error('index failed'); };
  await assert.rejects(h.service.ingest('pal', [{text: 'new'}], 'New', {force: true}), /index failed/);
  assert.deepEqual(await h.service.read('pal'), old);
  assert.equal([...h.entries.keys()].filter(key => key.includes('-rag-') && !key.endsWith('-embedding-cache')).length, 1);
});

test('rebuild restores a deleted native index from the snapshot', async () => {
  const h = setup();
  await h.service.ingest('pal', [{text: 'rebuild me'}], 'R');
  const manifest = JSON.parse(h.entries.get('pal'));
  h.native.removeKnowledge = async key => h.entries.delete(key) || h.native;
  await h.service.rebuild('pal');
  assert.equal(h.native.searchIndex != null, true);
  const rebuilt = JSON.parse(h.entries.get('pal'));
  assert.notEqual(rebuilt.snapshotKey, manifest.snapshotKey);
  assert.equal(h.entries.has(rebuilt.snapshotKey), true);
  assert.equal(h.entries.has(manifest.snapshotKey), false);
  assert.equal(h.embeddings, 1);
});

test('uses the binary TurboVec bridge for larger corpora', async () => {
  const h = setup();
  const input = Array.from({length: 101}, (_, index) => ({id: `chunk-${index}`, text: `unique chunk ${index}`}));
  await h.service.ingest('pal', input, 'Large');
  assert.equal(h.binaryBuildCalls.length, 1);
  assert.equal(h.binaryBuildCalls[0].count, 101);
  assert.equal(h.binaryBuildCalls[0].dimension, 8);
  assert.equal(h.binaryBuildCalls[0].vectorsBase64.endsWith('=='), true);
  const expected = Array.from({length: 8}, (_, index) => (index + 1) / Math.sqrt(204));
  h.binaryBuildCalls[0].vectors[0].forEach((value, index) => assert.ok(Math.abs(value - expected[index]) < 1e-6));
  assert.equal(h.buildCalls.length, 0);
});

test('rebuilds unchanged input when the embedding model fingerprint changes', async () => {
  const h = setup();
  const input = [{text: 'model-sensitive'}];
  await h.service.ingest('pal', input, 'Model');
  h.setModelFingerprint('model-v2');
  const rebuilt = await h.service.ingest('pal', input, 'Model');
  assert.equal(rebuilt.modelFingerprint, 'model-v2');
  assert.equal(h.embeddings, 2);
});

test('cache write failure leaves the newly indexed corpus unpublished', async () => {
  const h = setup();
  await h.service.ingest('pal', [{text: 'stable'}], 'Stable');
  const old = await h.service.read('pal');
  const writeKnowledge = h.native.writeKnowledge;
  h.native.writeKnowledge = async (key, value) => {
    if (key.endsWith('-embedding-cache')) throw new Error('cache unavailable');
    return writeKnowledge.call(h.native, key, value);
  };
  await assert.rejects(h.service.ingest('pal', [{text: 'new'}], 'New', {force: true}), /cache unavailable/);
  assert.deepEqual(await h.service.read('pal'), old);
});

test('reports embedding progress with floored percentages and rebuild phases', async () => {
  const h = setup();
  const events = [];
  const input = Array.from({length: 7}, (_, index) => ({text: `chunk ${index}`}));
  await h.service.ingest('pal', input, 'Seven', {onProgress: event => events.push(event)});
  assert.deepEqual(events.map(event => event.phase), [
    'preparing', 'model', 'embedding', 'embedding', 'embedding', 'embedding', 'embedding', 'embedding', 'embedding', 'embedding',
    'persisting', 'building-index', 'finalizing', 'complete',
  ]);
  assert.deepEqual(events.filter(event => event.phase === 'embedding').map(event => [event.completed, event.total, event.percent]), [
    [0, 7, 0], [1, 7, 14], [2, 7, 28], [3, 7, 42], [4, 7, 57], [5, 7, 71], [6, 7, 85], [7, 7, 100],
  ]);
  assert.ok(events.every(event => Number.isFinite(event.elapsedMs)));
  assert.deepEqual(events.filter(event => event.phase === 'embedding').map(event => [event.cache, event.cacheHit, event.cacheMiss]), [
    ['none', 0, 0], ['miss', 0, 1], ['miss', 0, 2], ['miss', 0, 3], ['miss', 0, 4], ['miss', 0, 5], ['miss', 0, 6], ['miss', 0, 7],
  ]);
  const rebuildEvents = [];
  await h.service.rebuild('pal', {onProgress: event => rebuildEvents.push(event)});
  assert.equal(rebuildEvents.some(event => event.phase === 'building-index'), true);
  assert.equal(rebuildEvents.at(-1).phase, 'complete');
});

test('reuses embeddings for duplicate compact embedding inputs while preserving metadata', async () => {
  const h = setup();
  const events = [];
  const input = [
    {id: 'one', text: ' First   chunk\nwith spacing ', embedding_text: 'ignored', sourceLabel: 'A', page: 1, metadata: {keep: true}},
    {id: 'two', text: ' First chunk with spacing ', embedding_text: 'also ignored', sourceLabel: 'B', page: 2, metadata: {keep: false}},
  ];
  await h.service.ingest('pal', input, '  Compact   title ', {onProgress: event => events.push(event)});
  assert.equal(h.embeddings, 1);
  const snapshot = JSON.parse([...h.entries.values()].find(value => value.includes('"chunks"')));
  assert.equal(snapshot.chunks[0].metadata.keep, true);
  assert.equal(snapshot.chunks[1].metadata.keep, false);
  assert.deepEqual(events.filter(event => event.phase === 'embedding').map(event => [event.cache, event.cacheHit, event.cacheMiss]), [
    ['none', 0, 0], ['miss', 0, 1], ['hit', 1, 1],
  ]);
});

test('progress callbacks cannot fail ingestion or hide indexing failures', async () => {
  const h = setup();
  await assert.doesNotReject(h.service.ingest('pal', [{text: 'safe'}], 'Safe', {onProgress: () => { throw new Error('callback failed'); }}));
  h.native.buildIndex = async () => { throw new Error('index failed'); };
  await assert.rejects(h.service.ingest('pal', [{text: 'broken'}], 'Broken', {force: true, onProgress: () => { throw new Error('callback failed'); }}), /index failed/);
});

test('emits complete only after embedding context cleanup succeeds', async () => {
  const h = setup();
  const events = [];
  const context = {
    embedding: async () => ({embedding: Array.from({length: 8}, (_, i) => i + 1)}),
    release: async () => { throw new Error('release failed'); },
  };
  h.service = createRagService({
    native: h.native,
    ensureModel: async () => ({path: '/embedding.gguf', fingerprint: 'model-v1'}),
    initLlama: async () => context,
  });
  await assert.rejects(h.service.ingest('pal', [{text: 'cleanup'}], 'Cleanup', {onProgress: event => events.push(event)}), /release failed/);
  assert.equal(events.some(event => event.phase === 'complete'), false);
});

test('imports StudyPal pages with metadata and preserves low-text warnings', async () => {
  const h = setup();
  h.native.importStudyBook = async () => ({
    name: 'algebra.pdf', sourceURL: 'file:///algebra.pdf', checksum: 'abc123',
    warnings: [{page: 2, reason: 'low_text'}],
    pages: [{page: 1, text: 'Solve x + 1 = 2'}, {page: 2, text: ''}],
  });
  const manifest = await h.service.importStudyBook('study', {name: 'Algebra', subject: 'Maths', chapter: 'Linear equations', edition: '2024'});
  assert.equal(manifest.domain, 'studypal');
  assert.equal(manifest.checksum, 'abc123');
  assert.deepEqual(manifest.warnings, [{page: 2, reason: 'low_text'}]);
  const snapshot = JSON.parse([...h.entries.values()].find(value => value.includes('contains no extractable text')));
  assert.equal(snapshot.chunks[0].subject, 'Maths');
  assert.match(snapshot.chunks[1].text, /contains no extractable text/);
});

test('splits oversized StudyPal pages into cited embedding chunks', async () => {
  const h = setup({tokenize: async text => ({tokens: {length: String(text).trim().split(/\s+/).filter(Boolean).length}})});
  h.native.importStudyBook = async () => ({
    name: 'dense.pdf', sourceURL: 'file:///dense.pdf', checksum: 'dense-checksum', warnings: [],
    pages: [{page: 7, text: Array.from({length: 4000}, (_, index) => `concept-${index}`).join(' ')}],
  });
  const manifest = await h.service.importStudyBook('study', {name: 'Dense', subject: 'science'});
  assert.ok(manifest.chunkCount > 1);
  const snapshot = JSON.parse([...h.entries.values()].find(value => value.includes('"chunks"')));
  assert.equal(snapshot.chunks.every(chunk => chunk.page === 7), true);
  assert.equal(new Set(snapshot.chunks.map(chunk => chunk.chunkId)).size, snapshot.chunks.length);
});

test('splits whitespace-free StudyPal text with a character fallback', async () => {
  const h = setup({tokenize: async text => ({tokens: {length: String(text).length}})});
  h.native.importStudyBook = async () => ({
    name: 'scan.pdf', sourceURL: 'file:///scan.pdf', checksum: 'scan-checksum', warnings: [],
    pages: [{page: 3, text: 'x'.repeat(6000)}],
  });
  const manifest = await h.service.importStudyBook('study', {name: 'Scanned', subject: 'science'});
  assert.ok(manifest.chunkCount > 1);
  const snapshot = JSON.parse([...h.entries.values()].find(value => value.includes('"chunks"')));
  assert.equal(snapshot.chunks.every(chunk => chunk.text.length < 1800), true);
  assert.equal(new Set(snapshot.chunks.map(chunk => chunk.chunkId)).size, snapshot.chunks.length);
});
