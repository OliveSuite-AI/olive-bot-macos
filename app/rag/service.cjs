'use strict';

const core = require('./core.cjs');

const MAX_DIMENSION = 1024;
const CONTEXT_MAX_CHARS = 6000;
const STUDYPAL_CONTEXT_MAX_CHARS = 9000;
const BINARY_BRIDGE_THRESHOLD = 100;
let generationSequence = 0;

const json = value => JSON.stringify(value);
const parse = value => {
  if (value == null || value === '') return null;
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { throw new Error('RAG knowledge entry is invalid JSON'); }
};
// Keep this deliberately dependency-free: this module also runs in Hermes.
const hash = value => {
  let h = 2166136261;
  for (let i = 0; i < String(value).length; i += 1) h = Math.imul(h ^ String(value).charCodeAt(i), 16777619);
  return (h >>> 0).toString(16).padStart(8, '0');
};
const keyFor = (palId, generation) => `${palId}-rag-${generation}`;
const cacheKeyFor = palId => `${palId}-rag-embedding-cache`;
const asNumber = value => typeof value === 'number' && Number.isFinite(value) ? value : null;

function studyPageMetadata(text, subject, pageNumber) {
  const lines = String(text || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const chapter = String(text || '').match(/\b(?:chapter|unit)\s+([0-9]+)\s*[:.\-]?\s*([^\n]*)/i);
  const exercise = String(text || '').match(/\bexercise\s+([0-9]+(?:\.[0-9]+)*)/i);
  const heading = lines.find(line => line.length >= 3 && line.length <= 120 && !/^page\s+\d+$/i.test(line));
  return {
    subject,
    grade: 10,
    curriculum: 'NCERT',
    ...(chapter ? {chapter: Number(chapter[1]), chapterTitle: chapter[2].trim() || undefined} : {}),
    ...(exercise ? {exercise: exercise[1]} : {}),
    ...(heading ? {section: heading} : {}),
    page: pageNumber,
  };
}

function validateVector(vector) {
  if (!Array.isArray(vector) || !vector.length || vector.length > MAX_DIMENSION || vector.length % 8) throw new Error('Invalid embedding dimension');
  if (vector.some(value => asNumber(value) === null)) throw new Error('Embedding contains a non-finite value');
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  if (!norm) throw new Error('Embedding is zero');
  return vector.map(value => value / norm);
}

async function embed(context, text) {
  const queued = await context.embedding(text);
  const result = queued?.promise ? await queued.promise : await queued;
  return validateVector(result?.embedding || result);
}

function encodeFloat32Base64(vectors) {
  const dimension = vectors[0]?.length || 0;
  const bytes = new Uint8Array(vectors.length * dimension * 4);
  const view = new DataView(bytes.buffer);
  let offset = 0;
  for (const vector of vectors) {
    if (vector.length !== dimension) throw new Error('Embedding dimensions do not match');
    for (const value of vector) {
      view.setFloat32(offset, value, true);
      offset += 4;
    }
  }
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let result = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index];
    const b = index + 1 < bytes.length ? bytes[index + 1] : 0;
    const c = index + 2 < bytes.length ? bytes[index + 2] : 0;
    const triple = (a << 16) | (b << 8) | c;
    result += alphabet[(triple >>> 18) & 63] + alphabet[(triple >>> 12) & 63]
      + (index + 1 < bytes.length ? alphabet[(triple >>> 6) & 63] : '=')
      + (index + 2 < bytes.length ? alphabet[triple & 63] : '=');
  }
  return result;
}

async function release(context) { if (context?.release) await context.release(); }

function createRagService({native, initLlama, ensureModel}) {
  if (!initLlama || !ensureModel) throw new Error('initLlama and ensureModel are required');
  let tail = Promise.resolve();
  const serial = task => { const next = tail.then(task, task); tail = next.catch(() => {}); return next; };

  const requireNative = () => { if (!native) throw new Error('RAG native platform is unavailable'); return native; };
  const readEntry = async key => parse(await requireNative().readKnowledge(key));
  const writeEntry = (key, value) => requireNative().writeKnowledge(key, json(value));
  const getManifest = async palId => readEntry(palId);
  const loadSnapshot = async manifest => {
    if (!manifest || manifest.status !== 'ready' || !manifest.snapshotKey) return null;
    return readEntry(manifest.snapshotKey);
  };
  const modelContext = async (knownModel) => {
    const model = knownModel || await ensureModel();
    if (!model?.path) throw new Error('RAG embedding model is unavailable');
    const context = await initLlama({model: model.path, embedding: true, n_ctx: 2048, n_gpu_layers: 0});
    return {model, context};
  };
  const tokenCheck = (context, text) => {
    if (typeof context.tokenize !== 'function') return;
    const tokens = context.tokenize(text);
    if (tokens && typeof tokens.then === 'function') return tokens.then(value => { if ((value?.tokens || value)?.length > 2048) throw new Error('RAG chunk exceeds embedding context'); });
    if ((tokens?.tokens || tokens)?.length > 2048) throw new Error('RAG chunk exceeds embedding context');
  };
  const tokenCount = async (context, text) => {
    if (typeof context.tokenize !== 'function') return null;
    try {
      const value = await context.tokenize(text);
      const tokens = value?.tokens || value;
      return Number.isFinite(tokens?.length) ? tokens.length : null;
    } catch {
      return Infinity;
    }
  };
  const studyChunkTokenLimit = 1800;
  const splitStudyChunk = async (chunk, name, context) => {
    if (chunk.domain !== 'studypal') return [chunk];
    const fullCount = await tokenCount(context, core.prepareEmbeddingText(name, chunk));
    if (fullCount == null || fullCount <= studyChunkTokenLimit) return [chunk];
    const words = String(chunk.text).split(/\s+/).filter(Boolean);
    const pieces = [];
    let current = '';
    const countText = value => tokenCount(context, core.prepareEmbeddingText(name, {...chunk, text: value, embedding_text: value}));
    for (const word of words) {
      const candidate = current ? current + ' ' + word : word;
      const candidateCount = await countText(candidate);
      if (current && candidateCount > studyChunkTokenLimit) { pieces.push(current); current = word; }
      else current = candidate;
    }
    if (current) pieces.push(current);
    const greedyParts = pieces.length ? pieces : [String(chunk.text)];
    const splitByCharacters = async value => {
      const characters = Array.from(String(value));
      const result = [];
      let offset = 0;
      while (offset < characters.length) {
        let low = 1;
        let high = characters.length - offset;
        let best = 0;
        while (low <= high) {
          const middle = Math.floor((low + high) / 2);
          const candidate = characters.slice(offset, offset + middle).join('');
          const candidateCount = await countText(candidate);
          if (candidateCount != null && candidateCount <= studyChunkTokenLimit) {
            best = middle;
            low = middle + 1;
          } else {
            high = middle - 1;
          }
        }
        if (!best) throw new Error('RAG chunk metadata exceeds embedding context');
        result.push(characters.slice(offset, offset + best).join(''));
        offset += best;
      }
      return result;
    };
    const parts = [];
    for (const piece of greedyParts) {
      const pieceCount = await countText(piece);
      if (pieceCount != null && pieceCount > studyChunkTokenLimit) parts.push(...await splitByCharacters(piece));
      else parts.push(piece);
    }
    return parts.map((text, index) => {
      const partId = chunk.chunkId + '-part-' + (index + 1);
      return {...chunk, id: partId, chunkId: partId, text, embedding_text: text, identity: hash([chunk.sourceLabel, chunk.page ?? '', text].join('\n'))};
    });
  };
  const splitStudyChunks = async (chunks, name, context) => {
    const result = [];
    for (const chunk of chunks) result.push(...await splitStudyChunk(chunk, name, context));
    return result;
  };
  const normalized = input => core.normalizeChunks(input).map((chunk, index) => {
    let text = String(chunk.text ?? chunk.content ?? '').trim();
    if (!text && chunk.domain === 'studypal') text = `[Page ${chunk.page ?? index + 1} contains no extractable text.]`;
    if (!text) throw new Error(`RAG chunk ${index} is empty`);
    const sourceLabel = chunk.sourceLabel || chunk.source || chunk.bulletin_no || chunk.name || 'Knowledge';
    const page = chunk.page == null ? chunk.source_page : chunk.page;
    const chunkId = chunk.chunkId || hash(`${sourceLabel}\n${page ?? ''}\n${text}`);
    return {...chunk, id: chunk.id || chunkId, chunkId: chunk.id || chunkId, text, sourceLabel, ...(page === undefined ? {} : {page}), identity: hash(`${sourceLabel}\n${page ?? ''}\n${text}`)};
  });

  const contextBudgetFor = manifest => manifest?.domain === 'studypal' ? STUDYPAL_CONTEXT_MAX_CHARS : CONTEXT_MAX_CHARS;

  async function ingestImpl(palId, input, name, {force = false, onProgress} = {}) {
    const startedAt = Date.now();
    let cacheHit = 0;
    let cacheMiss = 0;
    const progress = event => {
      if (typeof onProgress !== 'function') return;
      try {
        const result = onProgress({...event, cacheHit, cacheMiss, elapsedMs: Date.now() - startedAt});
        if (result && typeof result.catch === 'function') result.catch(() => {});
      } catch { /* progress reporting must never affect ingestion */ }
    };
    progress({phase: 'preparing'});
    const oldManifest = await getManifest(palId);
    const inputHash = await requireNative().hashText(json(input));
    const availableModel = await ensureModel();
    if (!force && oldManifest?.status === 'ready' && oldManifest.name === name && oldManifest.inputHash === inputHash && oldManifest.modelFingerprint === (availableModel.fingerprint || null)) {
      progress({phase: 'complete'});
      return oldManifest;
    }
    const rawChunks = normalized(input);
    if (!rawChunks.length) throw new Error('RAG corpus is empty');
    progress({phase: 'model'});
    const {model, context} = await modelContext(availableModel);
    let snapshotKey;
    let manifest;
    try {
      const chunks = await splitStudyChunks(rawChunks, name, context);
      const records = [];
      const embeddingCache = new Map();
      const usedEmbeddingTexts = new Set();
      const persistedCache = await readEntry(cacheKeyFor(palId));
      if (persistedCache?.modelFingerprint === model.fingerprint && Array.isArray(persistedCache.entries)) {
        for (const entry of persistedCache.entries) {
          if (typeof entry?.text === 'string' && Array.isArray(entry.vector)) {
            try { embeddingCache.set(entry.text, validateVector(entry.vector)); } catch { /* ignore stale cache entries */ }
          }
        }
      }
      progress({phase: 'embedding', completed: 0, total: chunks.length, percent: 0, cache: 'none'});
      for (const [index, chunk] of chunks.entries()) {
        const embeddingText = core.prepareEmbeddingText(name, chunk);
        usedEmbeddingTexts.add(embeddingText);
        let vector = embeddingCache.get(embeddingText);
        let cacheStatus = 'miss';
        if (vector) {
          cacheHit += 1;
          cacheStatus = 'hit';
        } else {
          cacheMiss += 1;
          await tokenCheck(context, embeddingText);
          vector = await embed(context, embeddingText);
          embeddingCache.set(embeddingText, vector);
        }
        records.push({...chunk, _embedding: vector});
        const completed = index + 1;
        progress({phase: 'embedding', completed, total: chunks.length, percent: Math.floor(completed / chunks.length * 100), cache: cacheStatus});
      }
      const generation = `${Date.now()}-${++generationSequence}-${hash(json(records.map(({identity}) => identity)))}`;
      snapshotKey = keyFor(palId, generation);
      const ids = records.map(chunk => chunk.chunkId);
      const persisted = records.map(({_embedding, ...chunk}) => chunk);
      progress({phase: 'persisting'});
      await writeEntry(snapshotKey, {version: 1, chunks: persisted, input, name, modelFingerprint: model.fingerprint || null});
      progress({phase: 'building-index'});
      const vectors = records.map(chunk => chunk._embedding);
      console.log(`[RAG DEBUG] Building Turbovec index: snapshotKey=${snapshotKey}, vectorCount=${vectors.length}, vectorDimension=${vectors[0]?.length || 0}`);
      const nativeApi = requireNative();
      if (vectors.length >= BINARY_BRIDGE_THRESHOLD && typeof nativeApi.buildIndexBase64 === 'function') {
        const dimension = vectors[0]?.length || 0;
        const startedBridgeAt = Date.now();
        await nativeApi.buildIndexBase64(snapshotKey, ids, encodeFloat32Base64(vectors), vectors.length, dimension);
        console.log(`[RAG DEBUG] TurboVec binary payload completed in ${Date.now() - startedBridgeAt}ms`);
      } else {
        await nativeApi.buildIndex(snapshotKey, ids, json(vectors));
      }
      await writeEntry(cacheKeyFor(palId), {
        version: 1,
        modelFingerprint: model.fingerprint || null,
        entries: [...usedEmbeddingTexts].map(text => ({text, vector: embeddingCache.get(text)})),
      });
      manifest = {
        version: 1,
        status: 'ready',
        name,
        domain: input?.domain || 'generic',
        subject: input?.subject || null,
        grade: input?.grade || null,
        curriculum: input?.curriculum || null,
        chunkCount: records.length,
        synthetic: !!input?.synthetic || records.some(chunk => chunk.synthetic),
        snapshotKey,
        modelFingerprint: model.fingerprint || null,
        inputHash,
        sourceURL: input?.sourceURL || input?.sourceUrl || null,
        checksum: input?.checksum || null,
        warnings: Array.isArray(input?.warnings) ? input.warnings : [],
      };
      console.log(`[RAG DEBUG] Turbovec index built successfully`);
      progress({phase: 'finalizing'});
      await writeEntry(palId, manifest);
      if (oldManifest?.snapshotKey && oldManifest.snapshotKey !== snapshotKey) {
        try { await requireNative().removeKnowledge(oldManifest.snapshotKey); } catch { /* old generation cleanup is best effort */ }
      }
    } catch (error) {
      if (snapshotKey) { try { await requireNative().removeKnowledge(snapshotKey); } catch { /* cleanup is best effort */ } }
      throw error;
    } finally { await release(context); }
    progress({phase: 'complete'});
    return manifest;
  }

  async function retrieveImpl(palId, query) {
    const manifest = await getManifest(palId);
    const snapshot = await loadSnapshot(manifest);
    if (!snapshot) throw new Error('RAG knowledge is not ready');
    const chunks = snapshot.chunks || [];
    const extracted = core.extractQuery(query, chunks);
    const filters = extracted?.filters || {};
    const searchQuery = extracted?.query || extracted?.text || String(query || '');
    const candidates = core.filterCandidates(chunks, filters);
    if (!candidates.length) return {context: '', matches: [], filters, candidateCount: 0, synthetic: !!manifest.synthetic};
    const lexical = core.lexicalSearch(candidates, searchQuery, 20);
    const {model, context} = await modelContext();
    try {
      if (manifest.modelFingerprint && model.fingerprint && manifest.modelFingerprint !== model.fingerprint) throw new Error('RAG embedding model fingerprint changed; rebuild required');
      const queryText = `task: search result | query: ${searchQuery}`;
      await tokenCheck(context, queryText);
      const queryVector = await embed(context, queryText);
      const candidateIds = candidates.map(chunk => chunk.chunkId);
      console.log(`[RAG DEBUG] Turbovec search: snapshotKey=${manifest.snapshotKey}, queryVectorLength=${queryVector?.length || 0}, candidateCount=${candidateIds.length}`);
      const vector = await requireNative().searchIndex(manifest.snapshotKey, queryVector, candidateIds, 20);
      console.log(`[RAG DEBUG] Turbovec search results: returned ${vector.length} matches`);
      if (vector.length > 0) {
        console.log(`[RAG DEBUG] Top match score: ${vector[0]?.score?.toFixed(4) || 'N/A'}`);
      }
      const vectorMatches = vector.map(hit => ({chunk: chunks.find(chunk => chunk.chunkId === hit.id), score: hit.score})).filter(match => match.chunk);
      const ranked = core.fuseRanks(lexical, vectorMatches, searchQuery, 4).map(match => {
        const chunk = match.chunk || chunks.find(item => item.chunkId === match.id) || match;
        return {...chunk, chunkId: chunk.chunkId, score: match.score, ...(match.lexicalScore === undefined ? {} : {lexicalScore: match.lexicalScore}), ...(match.vectorScore === undefined ? {} : {vectorScore: match.vectorScore})};
      });
      let matches = [];
      let contextText = '';
      for (const candidate of ranked) {
        const next = [...matches, candidate];
        const nextContext = core.buildContext(next, Number.MAX_SAFE_INTEGER);
        if (nextContext.length <= contextBudgetFor(manifest)) {
          matches = next;
        }
      }
      if (!matches.length && ranked.length) throw new Error('RAG evidence exceeds context budget');
      contextText = core.buildContext(matches, contextBudgetFor(manifest));
      console.log(`[RAG DEBUG] Final results: matches=${matches.length}, ranked=${ranked.length}, contextLength=${contextText.length}`);
      return {context: contextText, matches, filters, candidateCount: candidates.length, synthetic: !!manifest.synthetic};
    } finally { await release(context); }
  }

  return {
    ingest: (palId, input, name, options) => serial(() => ingestImpl(palId, input, name, options)),
    retrieve: (palId, query) => serial(() => retrieveImpl(palId, query)),
    read: palId => serial(async () => {
      const manifest = await getManifest(palId);
      if (!manifest || manifest.status !== 'ready') return null;
      const result = {
        name: manifest.name,
        chunkCount: manifest.chunkCount,
        synthetic: !!manifest.synthetic,
        status: 'ready',
        modelFingerprint: manifest.modelFingerprint || null,
      };
      if (manifest.domain === 'studypal') Object.assign(result, {
        domain: manifest.domain,
        subject: manifest.subject || null,
        grade: manifest.grade || null,
        curriculum: manifest.curriculum || null,
        sourceURL: manifest.sourceURL || null,
        checksum: manifest.checksum || null,
        warnings: Array.isArray(manifest.warnings) ? manifest.warnings : [],
      });
      return result;
    }),
    remove: palId => serial(async () => { const manifest = await getManifest(palId); if (manifest?.snapshotKey) await requireNative().removeKnowledge(manifest.snapshotKey); await requireNative().removeKnowledge(cacheKeyFor(palId)); await requireNative().removeKnowledge(palId); }),
    rebuild: (palId, options) => serial(async () => { const manifest = await getManifest(palId); const snapshot = await loadSnapshot(manifest); if (!snapshot) throw new Error('RAG knowledge is not ready'); return ingestImpl(palId, snapshot.input, manifest.name, {...options, force: true}); }),
    importStudyBook: (palId, metadata = {}, options = {}) => serial(async () => {
      const imported = await requireNative().importStudyBook();
      if (!imported) return null;
      let currentChapter;
      let currentChapterTitle;
      const pages = (imported.pages || []).map(page => {
        const inferred = studyPageMetadata(page.text, metadata.subject, page.page);
        if (inferred.chapter != null) {
          currentChapter = inferred.chapter;
          currentChapterTitle = inferred.chapterTitle;
        }
        return {
          ...page,
          ...metadata,
          ...inferred,
          ...(currentChapter == null ? {} : {chapter: currentChapter, chapterTitle: currentChapterTitle}),
          domain: 'studypal',
          sourceURL: page.sourceURL || imported.sourceURL,
          checksum: imported.checksum,
          warnings: imported.warnings || [],
        };
      });
      const input = {domain: 'studypal', sourceURL: imported.sourceURL, checksum: imported.checksum, warnings: imported.warnings || [], ...metadata, pages};
      const manifest = await ingestImpl(palId, input, metadata.name || imported.name || 'StudyPal book', options);
      return {...manifest, subject: metadata.subject || null, sourceURL: imported.sourceURL, checksum: imported.checksum, warnings: imported.warnings || []};
    }),
  };
}

module.exports = {createRagService};
