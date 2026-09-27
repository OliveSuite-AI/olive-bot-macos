const test = require('node:test');
const assert = require('node:assert/strict');
const fixture = require('./fixtures/agromet-hybrid.json');
const { normalizeChunks, prepareEmbeddingText, extractQuery, filterCandidates, lexicalSearch, fuseRanks, buildContext } = require('../app/rag/core.cjs');

test('normalizes root and nested records with stable string ids', () => {
  const chunks = normalizeChunks(fixture);
  assert.equal(chunks.length, 8);
  assert.ok(chunks.every((chunk) => typeof chunk.id === 'string'));
  assert.equal(normalizeChunks(fixture)[1].id, chunks[1].id);
});

test('extracts known terms even when corpus is empty', () => {
  const query = extractQuery('weather warning for maize with thunderstorm', []);
  assert.equal(query.filters.type, 'weather_warning');
  assert.equal(query.filters.crop, 'maize');
  assert.ok(query.terms.includes('thunderstorm'));
});

test('prepares a canonical compact embedding input without mutating the chunk', () => {
  const chunk = {text: 'persisted', embedding_text: '  Same\n  input  ', metadata: {keep: true}};
  assert.equal(prepareEmbeddingText('  My   title ', chunk), 'title: My title | text: persisted');
  assert.deepEqual(chunk, {text: 'persisted', embedding_text: '  Same\n  input  ', metadata: {keep: true}});
});

test('strict filters select both positives and reject no-match combinations', () => {
  const chunks = normalizeChunks(fixture);
  assert.equal(filterCandidates(chunks, { district: 'Koraput', crop: 'rice', type: 'weather_warning', day: 1 }).length, 2);
  assert.equal(filterCandidates(chunks, { district: 'Koraput', crop: 'rice', day: null }).length, 0);
  assert.equal(filterCandidates(chunks, { district: 'Nowhere' }).length, 0);
});

test('lexical search uses BM25 and ranks warning positives', () => {
  const results = lexicalSearch(normalizeChunks(fixture), 'Koraput rice day 1 heavy rain thunderstorm warning', 20);
  assert.ok(results.length > 0);
  assert.deepEqual(new Set(results.slice(0, 2).map((result) => result.chunk.id)), new Set(['positive-heavy-rain', 'positive-thunderstorm']));
  assert.ok(results[0].score > 0);
});

test('lexical search preserves Odia Unicode terms instead of dropping the query', () => {
  const chunks = normalizeChunks([
    {id: 'odia-weather', text: 'ଓଡ଼ିଶାରେ ଭାରୀ ବର୍ଷା ପାଇଁ ସତର୍କତା ଜାରି ହୋଇଛି'},
    {id: 'english', text: 'The market opens on Monday.'},
  ]);
  const results = lexicalSearch(chunks, 'ଭାରୀ ବର୍ଷା ସତର୍କତା', 5);
  assert.equal(results[0].chunk.id, 'odia-weather');
});

test('fuseRanks uses equal-rank RRF and returns bounded top matches', () => {
  const chunks = normalizeChunks(fixture);
  const lexical = [{ chunk: chunks[1], score: 10 }, { chunk: chunks[2], score: 9 }];
  const vector = [{ chunk: chunks[2], score: 0.9 }, { chunk: chunks[1], score: 0.8 }];
  const fused = fuseRanks(lexical, vector, '', 4);
  assert.equal(fused.length, 2);
  assert.equal(fused[0].score, fused[1].score);
  assert.ok(fused.every((x) => x.score > 0));
});

test('context respects budget and marks synthetic chunks', () => {
  const matches = normalizeChunks(fixture).slice(1, 3).map((chunk) => ({ chunk, score: 1 }));
  const context = buildContext(matches, 1200);
  assert.ok(context.length <= 1200);
  assert.match(context, /\[1\] \[SYNTHETIC\]/);
});
test('generic context cites StudyPal source metadata', () => {
  const context = buildContext([{chunk: {
    id: 'math-1', text: 'x = 2', sourceURL: 'file:///book.pdf', subject: 'Maths', chapter: 'Algebra', section: 'Linear equations', exercise: '3.1', page: 42, edition: '2024'
  }}], 1200);
  assert.match(context, /file:\/\/\/book\.pdf/);
  assert.match(context, /Maths · Algebra · Linear equations · 3\.1/);
  assert.match(context, /page 42/);
});
test('StudyPal corpus does not apply Agribot hard filters', () => {
  const chunks = normalizeChunks([{id: 'biology', domain: 'studypal', subject: 'science', grade: 10, curriculum: 'NCERT', text: 'Rice reproduces through flowering and seed formation.'}]);
  const parsed = extractQuery('How does rice reproduce?', chunks);
  assert.equal(parsed.filters.crop, undefined);
  assert.equal(filterCandidates(chunks, parsed.filters).length, 1);
});
test('current sample gives 315 records; children inherit bulletin and synthetic metadata', () => {
  assert.equal(normalizeChunks(require('../chunck.json')).length, 315);
  const chunks = normalizeChunks({bulletin_no: 'TEST', metadata: {synthetic: true}, records: [{id: 'child', text: 'Test'}]});
  assert.equal(chunks[0].bulletin_no, 'TEST'); assert.equal(chunks[0].synthetic, true);
  assert.equal(chunks[0].embedding_text, 'Test');
  assert.throws(() => normalizeChunks([{id: 'x', text: 'same', day: 1}, {id: 'x', text: 'same', day: 2}]), /Conflicting/);
});
test('natural query extracts day=1 and excludes all five contrast records', () => {
  const chunks = normalizeChunks(fixture);
  const parsed = extractQuery('What is the day=1 weather warning for rice in Koraput?', chunks);
  assert.equal(parsed.filters.day, 1);
  assert.deepEqual(filterCandidates(chunks, parsed.filters).map(c => c.id), ['positive-heavy-rain', 'positive-thunderstorm']);
  assert.equal(filterCandidates(chunks, extractQuery('weather warning rice day 1 Rayagada', chunks).filters).length, 0);
  assert.equal(extractQuery('Koraputville', chunks).filters.district, undefined);
  assert.deepEqual(extractQuery({text: 'rice in Puri day 2', filters: {district: 'Koraput', day: 1}}, chunks).filters, {district: 'Koraput', day: 1, crop: 'rice'});
});
