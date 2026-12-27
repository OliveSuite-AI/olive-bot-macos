const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const babel = require('@babel/core');
function setup({server = false, fetchImpl, fallbackSpeech = false, extraSpeech = false} = {}) {
  const tables = new Map();
  let sequence = 0, pendingCompletion, modelReleases = 0, stopCalls = 0, whisperStarts = 0, recordingStarts = 0, transcriptionCalls = 0, removeModelCalls = 0, removeModelFailure = null, removeModelGate = null, releaseRemoveModel = null, writeFailure = null, recordingStartGate = null, releaseRecordingStart = null, speechStopGate = null, releaseSpeechStop = null, ttsStopFailure = null, batchFailure = null, writeGate = null, releaseWrite = null, writeStartedResolve = null, writeStarted = Promise.resolve();
  const keepAwakeEvents = [], speechCalls = [], speechCleanupCalls = [], eventHandlers = new Map();
  const recordSpeech = async (...args) => { speechCalls.push(args); };
  const table = name => {
    if (!tables.has(name)) tables.set(name, []);
    const rows = tables.get(name);
    return {
      query: (...clauses) => ({fetch: async () => rows.filter(row => clauses.every(c => !c?.field || ({id: row.id, key: row.key, session_id: row.sessionId})[c.field] === c.value))}),
      find: async id => rows.find(r => r.id === id),
      create: async assign => { const row = {id: String(++sequence), update: async fn => fn(row), destroyPermanently: async () => { const index = rows.indexOf(row); if (index >= 0) rows.splice(index, 1); }, prepareDestroyPermanently: () => ({apply: () => { const index = rows.indexOf(row); if (index >= 0) rows.splice(index, 1); }})}; assign(row); rows.push(row); return row; },
    };
  };
  const database = {get: table, write: async fn => { if (writeFailure) throw writeFailure; if (writeGate) { writeStartedResolve?.(); await writeGate; } return fn(); }, batch: async operations => { if (batchFailure) throw batchFailure; operations.filter(Boolean).forEach(operation => operation.apply()); }};
  const platform = {
    dataPath: '/test',
    keepAwake: value => { keepAwakeEvents.push(value); },
    listModels: async () => [],
    getDownloads: async () => [],
    hardwareInfo: async () => ({memory: 16e9}),
    startWhisper: async () => { whisperStarts++; return {host: '127.0.0.1', port: 8092}; },
    stopWhisper: async () => {},
    stopLLM: async () => {},
    removeModel: async () => { removeModelCalls++; if (removeModelGate) await removeModelGate; if (removeModelFailure) throw removeModelFailure; },
    pauseSpeech: async () => {},
    resumeSpeech: async () => {},
    stopSpeech: async () => { speechCleanupCalls.push('native'); },
    synthesizeSpeech: fallbackSpeech ? undefined : recordSpeech,
  };
  const audioRuntime = {
    stopPcmStream: async () => { speechCleanupCalls.push('pcm'); },
    stopWavPlayback: async () => { speechCleanupCalls.push('wav'); },
    synthesizeStreamText: fallbackSpeech ? recordSpeech : undefined,
  };
  if (extraSpeech) {
    platform.startSpeechEngine = async (engine, language) => {
      speechCalls.push([engine, language]);
      return {host: '127.0.0.1', port: 31000, token: 'session-token'};
    };
    platform.stopSpeechEngine = async engine => { speechCalls.push(['stop', engine]); };
    platform.stopRecording = async () => ({path: '/test/recording.wav'});
    platform.transcribeTinyASR = async (...args) => { speechCalls.push(args); return {text: 'ନମସ୍କାର'}; };
    if (!fallbackSpeech) platform.synthesizeSpeechRequest = recordSpeech;
    else audioRuntime.synthesizeStreamRequest = recordSpeech;
  }
  let llmStartArgs, llmStartCalls = 0, completionCalls = 0;
  if (server) platform.startLLM = async (...args) => { llmStartCalls++; llmStartArgs = args; return {host: '127.0.0.1', port: 8090}; };
  const context = {release: async () => {modelReleases++;}, stopCompletion: async () => {stopCalls++; pendingCompletion?.resolve({text: 'Partial reply'});}, completion: (params, onToken) => { completionCalls++; return new Promise(resolve => {pendingCompletion = {resolve, onToken, params};}); }};
  const EventEmitter = class {
    addListener(name, handler) { const handlers = eventHandlers.get(name) || []; handlers.push(handler); eventHandlers.set(name, handlers); return {remove: () => eventHandlers.set(name, (eventHandlers.get(name) || []).filter(value => value !== handler))}; }
  };
  const imports = {
    'react-native': {NativeModules: {DesktopPlatform: platform, LocalAIRuntime: audioRuntime}, NativeEventEmitter: EventEmitter},
    'mobx': require('mobx'), '@nozbe/watermelondb': {Q: {where: (field, value) => ({field, value}), sortBy: () => ({}), desc: 'desc', asc: 'asc'}},
    'llama.rn': {initLlama: async () => context}, './database': {database},
    '../src/services/tts': {omniVoiceEngine: {configure(){}, loadInto: async () => {}, getVoices: async () => [{id:'auto'}], play: async () => {}}, ttsRuntime: {stop: async () => {speechCleanupCalls.push('tts'); if (speechStopGate) await speechStopGate; if (ttsStopFailure) throw ttsStopFailure;}, release: async () => {}}},
    '../src/services/whisper': {
      WHISPER_PORT: 8092,
      WHISPER_URL: 'http://127.0.0.1:8092',
      WHISPER_MODEL_FILENAME: 'ggml-whisper-small-or.bin',
      whisperService: {
        startRecording: async () => { recordingStarts++; if (recordingStartGate) await recordingStartGate; },
        stopAndTranscribe: async () => { transcriptionCalls++; return {text: 'ନମସ୍କାର', language: 'or'}; },
        cancelRecording: async () => {},
      },
    },
    './policy.cjs': require('../app/policy.cjs'),
    './rag/service.cjs': {createRagService: () => ({read: async () => null})},
  };
  const exports = {};
  const file = path.resolve(__dirname, '../app/DesktopStore.js');
  const {code} = babel.transformSync(fs.readFileSync(file, 'utf8'), {filename:file, configFile:false, babelrc:false, presets:[require.resolve('@react-native/babel-preset')]});
  vm.runInNewContext(code, {exports, require: id => {if (id.startsWith('@babel/runtime/')) return require(id); if (!(id in imports)) throw new Error(id); return imports[id];}, console, Date, fetch: fetchImpl, AbortController, TextDecoder});
  return {store: new exports.DesktopStore(), parseLLMResponseText: exports.parseLLMResponseText, newStore: () => new exports.DesktopStore(), tables, table, context, completion: () => pendingCompletion, completionCalls: () => completionCalls, releases: () => modelReleases, stopCalls: () => stopCalls, whisperStarts: () => whisperStarts, recordingStarts: () => recordingStarts, transcriptionCalls: () => transcriptionCalls, removeModelCalls: () => removeModelCalls, failRemoveModel: error => { removeModelFailure = error || new Error('remove failed'); }, clearRemoveModelFailure: () => { removeModelFailure = null; }, speechCalls, speechCleanupCalls, failTtsStop: error => { ttsStopFailure = error || new Error('runtime stop failed'); }, keepAwakeEvents, llmStartArgs: () => llmStartArgs, llmStartCalls: () => llmStartCalls, emit: (name, payload) => (eventHandlers.get(name) || []).forEach(handler => handler(payload)), failBatch: error => { batchFailure = error || new Error('batch failed'); }, failWrite: error => { writeFailure = error; }, holdRemoveModel: () => { removeModelGate = new Promise(resolve => { releaseRemoveModel = resolve; }); }, releaseRemoveModel: () => { releaseRemoveModel?.(); removeModelGate = null; releaseRemoveModel = null; }, holdWrite: () => { writeStarted = new Promise(resolve => { writeStartedResolve = resolve; }); writeGate = new Promise(resolve => { releaseWrite = resolve; }); }, waitForWrite: () => writeStarted, releaseWrite: () => { const release = releaseWrite; writeGate = null; releaseWrite = null; writeStartedResolve = null; release?.(); }, holdRecordingStart: () => { recordingStartGate = new Promise(resolve => { releaseRecordingStart = resolve; }); }, releaseRecordingStart: () => { releaseRecordingStart?.(); recordingStartGate = null; }, holdSpeechStop: () => { speechStopGate = new Promise(resolve => { releaseSpeechStop = resolve; }); }, releaseSpeechStop: () => { releaseSpeechStop?.(); speechStopGate = null; }};
}
const tick = () => new Promise(resolve => setImmediate(resolve));
const seedSession = async (h, {activePalId = ''} = {}) => {
  const session = await h.table('chat_sessions').create(row => { row.title = 'Test chat'; row.activePalId = activePalId; });
  const message = await h.table('messages').create(row => { row.sessionId = session.id; row.author = 'user'; row.text = 'Saved message'; row.metadata = '{}'; });
  const settings = await h.table('completion_settings').create(row => { row.sessionId = session.id; row.value = '{}'; });
  return {session, message, settings};
};

test('deleteSession removes its messages, completion settings, and session and clears active chat state', async () => {
  const h = setup();
  const {session} = await seedSession(h, {activePalId: 'pal'});
  h.store.sessions = [session];
  await h.store.selectSession(session);
  assert.equal(h.store.messages.length, 1);
  assert.equal(h.store.selectedPal, 'pal');

  await h.store.deleteSession(session);

  assert.equal(h.tables.get('messages').length, 0);
  assert.equal(h.tables.get('completion_settings').length, 0);
  assert.equal(h.tables.get('chat_sessions').length, 0);
  assert.equal(h.store.sessions.length, 0);
  assert.equal(h.store.activeSession, null);
  assert.deepEqual(h.store.messages, []);
  assert.equal(h.store.selectedPal, '');
});

test('deleteSession preserves the active session and messages when deleting a non-active session', async () => {
  const h = setup();
  const active = await seedSession(h, {activePalId: 'active-pal'});
  const target = await seedSession(h, {activePalId: 'target-pal'});
  h.store.sessions = [active.session, target.session];
  await h.store.selectSession(active.session);
  const messagesBefore = h.store.messages;

  await h.store.deleteSession(target.session);

  assert.equal(h.tables.get('messages').length, 1);
  assert.equal(h.tables.get('completion_settings').length, 1);
  assert.deepEqual(h.tables.get('chat_sessions').map(row => row.id), [active.session.id]);
  assert.equal(h.store.activeSession.id, active.session.id);
  assert.equal(h.store.selectedPal, 'active-pal');
  assert.deepEqual(h.store.messages, messagesBefore);
  assert.deepEqual(h.store.sessions.map(row => row.id), [active.session.id]);
});

test('deleteSession safely ignores a missing session id', async () => {
  const h = setup();
  const {session} = await seedSession(h, {activePalId: 'pal'});
  h.store.sessions = [session];
  await h.store.selectSession(session);
  const messagesBefore = h.store.messages;

  await h.store.deleteSession({id: 'missing-session'});

  assert.equal(h.tables.get('messages').length, 1);
  assert.equal(h.tables.get('completion_settings').length, 1);
  assert.equal(h.tables.get('chat_sessions').length, 1);
  assert.equal(h.store.activeSession.id, session.id);
  assert.equal(h.store.selectedPal, 'pal');
  assert.deepEqual(h.store.messages, messagesBefore);
  assert.deepEqual(h.store.sessions.map(row => row.id), [session.id]);
});

test('deleteSession invalidates a pending session selection', async () => {
  const h = setup();
  const {session} = await seedSession(h, {activePalId: 'pal'});
  h.store.sessions = [session];
  h.holdSpeechStop();
  const selecting = h.store.selectSession(session);
  await tick();

  await h.store.deleteSession(session);
  h.releaseSpeechStop();
  await selecting;

  assert.equal(h.store.activeSession, null);
  assert.deepEqual(h.store.messages, []);
  assert.equal(h.tables.get('chat_sessions').length, 0);
});

test('deleteSession leaves persisted records intact when the atomic batch fails', async () => {
  const h = setup();
  const {session} = await seedSession(h, {activePalId: 'pal'});
  h.store.sessions = [session];
  await h.store.selectSession(session);
  h.failBatch(new Error('database unavailable'));

  await assert.rejects(h.store.deleteSession(session), /database unavailable/);

  assert.equal(h.tables.get('messages').length, 1);
  assert.equal(h.tables.get('completion_settings').length, 1);
  assert.equal(h.tables.get('chat_sessions').length, 1);
  assert.equal(h.store.activeSession.id, session.id);
  assert.equal(h.store.messages.length, 1);
});

test('deleteSession rejects while generating or sending', async () => {
  const h = setup();
  const {session} = await seedSession(h);

  h.store.generating = true;
  await assert.rejects(h.store.deleteSession(session), /Stop the current response before deleting chats/);
  h.store.generating = false;
  h.store.sending = true;
  await assert.rejects(h.store.deleteSession(session), /Stop the current response before deleting chats/);
});

test('removeModel deletes natively before clearing its preference', async () => {
  const h = setup();
  const model = {name: 'model.gguf', path: '/test/model.gguf'};
  h.store.preferences = {...h.store.preferences, model: model.path};
  await h.store.removeModel(model);
  assert.equal(h.removeModelCalls(), 1);
  assert.equal(h.store.preferences.model, '');
});

test('removeModel preserves preferences when native deletion fails', async () => {
  const h = setup();
  const model = {name: 'model.gguf', path: '/test/model.gguf'};
  h.store.preferences = {...h.store.preferences, model: model.path};
  h.failRemoveModel(new Error('permission denied'));
  await assert.rejects(h.store.removeModel(model), /permission denied/);
  assert.equal(h.store.preferences.model, model.path);
});

test('removeModel clears in-memory preferences and retries after native deletion succeeded but preference persistence failed', async () => {
  const h = setup();
  const model = {name: 'model.gguf', path: '/test/model.gguf'};
  h.store.preferences = {...h.store.preferences, model: model.path};
  h.failWrite(new Error('database unavailable'));
  await assert.rejects(h.store.removeModel(model), /database unavailable/);
  assert.equal(h.store.preferences.model, '');

  h.failWrite(null);
  h.failRemoveModel({code: 'MODEL_NOT_FOUND', message: 'The model file does not exist'});
  await h.store.removeModel(model);
  assert.equal(h.store.preferences.model, '');
  assert.equal(h.removeModelCalls(), 2);
});

test('removeModel serializes a concurrent model load across native deletion', async () => {
  const h = setup();
  const model = {name: 'model.gguf', path: '/test/model.gguf'};
  h.holdRemoveModel();
  const removing = h.store.removeModel(model);
  await tick();
  const loading = h.store.loadModel(model);
  await tick();
  assert.equal(h.releases(), 0);
  h.releaseRemoveModel();
  await removing;
  await loading;
  assert.equal(h.store.loadedModel, model.path);
});

test('removeModel rejects while recording, transcribing, or starting a server', async () => {
  const model = {name: 'model.gguf', path: '/test/model.gguf'};
  for (const state of ['sending', 'recording', 'recordingStarting', 'transcribing']) {
    const h = setup(); h.store[state] = true;
    await assert.rejects(h.store.removeModel(model), /Stop the current operation first/);
  }
  const h = setup(); h.store.llmState = 'starting';
  await assert.rejects(h.store.removeModel(model), /Stop the current operation first/);
});

test('model mutation lock covers transient downloads and does not block idle stores', async () => {
  const h = setup();
  assert.equal(h.store.modelMutationLocked, false);
  h.store.ttsState = 'downloading';
  assert.equal(h.store.modelMutationLocked, true);
  h.store.ttsState = 'stopped';
  h.store.whisperState = 'loading';
  assert.equal(h.store.modelMutationLocked, true);
});

test('route changes preserve dirty Pal or Settings drafts until explicitly discarded', () => {
  const h = setup();
  h.store.route = 'Pals';
  h.store.setRouteDirty(true, 'draft');
  h.store.route = 'Settings';
  assert.equal(h.store.route, 'Pals');
  assert.equal(h.store.routeRequest, 'Settings');
  h.store.confirmRouteChange();
  assert.equal(h.store.route, 'Settings');
  assert.equal(h.store.routeRequest, '');
});

test('savePal persists a curated color pair inside the database write', async () => {
  const h = setup();
  await h.store.savePal('', 'Forest guide', 'Answer calmly.', ['#E7F0D8', '#6F8F4B']);
  const [pal] = h.tables.get('local_pals');
  assert.equal(pal.color, JSON.stringify(['#E7F0D8', '#6F8F4B']));
});

test('refresh idempotently provisions a capability-marked StudyPal', async () => {
  const h = setup();
  await h.store.refresh();
  await h.store.refresh();
  const studyPals = h.tables.get('local_pals').filter(pal => JSON.parse(pal.capabilities || '{}').studyPal);
  assert.equal(studyPals.length, 1);
  assert.equal(studyPals[0].name, 'StudyPal');
});

test('StudyPal subject selection persists in desktop preferences', async () => {
  const h = setup();
  await h.store.selectStudyPalSubject('science');
  assert.equal(h.store.studyPalSubject, 'science');
  assert.equal(JSON.parse(h.tables.get('global_settings')[0].value).studyPalSubject, 'science');
  await assert.rejects(h.store.selectStudyPalSubject('history'), /Unsupported StudyPal subject/);
});

test('StudyPal RAG keys satisfy the native identifier contract', async () => {
  const h = setup();
  h.store.pals = [{id: 'study-pal', capabilities: JSON.stringify({studyPal: true})}];
  assert.equal(h.store.studyPalRagKey, 'study-pal-mathematics');
  assert.match(h.store.studyPalRagKey, /^[A-Za-z0-9_-]+$/);
  await h.store.selectStudyPalSubject('science');
  assert.equal(h.store.studyPalRagKey, 'study-pal-science');
});

test('reopening a StudyPal conversation restores its persisted subject', async () => {
  const h = setup();
  const {session, message} = await seedSession(h, {activePalId: 'study-pal'});
  message.metadata = JSON.stringify({studySubject: 'science'});
  h.store.pals = [{id: 'study-pal', capabilities: JSON.stringify({studyPal: true})}];
  h.store.studyPalSubject = 'mathematics';
  await h.store.selectSession(session);
  assert.equal(h.store.studyPalSubject, 'science');
});

test('opening StudyPal does not reuse an unrelated active conversation', async () => {
  const h = setup();
  const {session} = await seedSession(h, {activePalId: 'agribot'});
  h.store.sessions = [session];
  h.store.pals = [
    {id: 'agribot', capabilities: '{}'},
    {id: 'study-pal', capabilities: JSON.stringify({studyPal: true})},
  ];
  await h.store.selectSession(session);
  await h.store.openStudyPalChat('science');
  assert.equal(h.store.activeSession, null);
  assert.deepEqual(h.store.messages, []);
  assert.equal(h.store.selectedPal, 'study-pal');
  assert.equal(h.store.route, 'Chat');
});

test('StudyPal cannot be edited or deleted through normal Pal APIs', async () => {
  const h = setup();
  const pal = {id: 'study', capabilities: JSON.stringify({studyPal: true})};
  h.store.pals = [pal];
  await assert.rejects(h.store.savePal('study', 'Changed', 'Prompt', null), /built-in Pal/);
  await assert.rejects(h.store.deletePal(pal), /built-in Pal/);
});

test('RAG context and citations reach server chat and survive reopen', async () => {
  let request;
  const h = setup({server: true, fetchImpl: async (url, options) => {request = JSON.parse(options.body); return {ok: true, text: async () => url.endsWith('/input_tokens') ? JSON.stringify({input_tokens: 128}) : JSON.stringify({choices: [{message: {content: 'Synthetic rain warning [1]'}}]})};}});
  h.store.loadedModel = '/test/model.gguf';
  h.store.pals = [{id: 'pal', name: 'Test', systemPrompt: 'Answer from records.'}];
  h.store.selectedPal = 'pal'; h.store.knowledge = {pal: {chunkCount: 2}};
  h.store.rag = {retrieve: async () => ({context: 'Synthetic evidence [1]: heavy rain.', candidateCount: 2, synthetic: true, matches: [{chunkId: 'rain', sourceLabel: 'TEST bulletin', page: 2}]})};
  await h.store.send('weather warning rice Koraput day 1');
  assert.match(request.messages.map(message => message.content).join(' '), /Synthetic evidence/);
  assert.match(request.messages.map(message => message.content).join(' '), /Answer from records/);
  const reopened = h.newStore(); await reopened.selectSession(h.tables.get('chat_sessions')[0]);
  assert.equal(JSON.parse(reopened.messages[1].metadata).rag.matches[0].chunkId, 'rain');
});
test('server prompt budget uses the model chat tokenizer when available', async () => {
  const calls = [];
  const h = setup({server: true, fetchImpl: async (url, options) => {
    calls.push({url, body: JSON.parse(options.body)});
    if (url.endsWith('/v1/chat/completions/input_tokens')) return {ok: true, text: async () => JSON.stringify({input_tokens: 12})};
    return {ok: true, text: async () => '{"choices":[{"message":{"content":"Answer"}}]}'};
  }});
  h.store.loadedModel = '/test/model.gguf';
  await h.store.send('Hello');
  assert.match(calls[0].url, /\/v1\/chat\/completions\/input_tokens$/);
  assert.equal(calls[0].body.messages.at(-1).content, 'Hello');
  assert.match(calls[1].url, /\/v1\/chat\/completions$/);
  assert.equal(calls[1].body.messages.at(-1).content, 'Hello');
});
test('direct llama context tokenizer is used when the server is unavailable', async () => {
  const h = setup();
  let formattedCalls = 0;
  h.store.context = h.context;
  h.store.preferences = {...h.store.preferences, contextSize: 512, maxTokens: 128};
  h.context.getFormattedChat = async messages => { formattedCalls += 1; return {prompt: messages.map(message => message.content).join('\n')}; };
  h.context.tokenize = async () => ({tokens: Array.from({length: 10})});
  const sending = h.store.send('x'.repeat(2000));
  for (let attempts = 0; attempts < 20 && !h.completion(); attempts += 1) await tick();
  assert.ok(h.completion());
  assert.equal(formattedCalls, 1);
  h.completion().resolve({text: 'Answer'});
  await sending;
});
test('cancelling during server token preflight does not persist an unanswered turn', async () => {
  let releasePreflight;
  let preflightOptions;
  let preflightStarted;
  const started = new Promise(resolve => { preflightStarted = resolve; });
  const gate = new Promise(resolve => { releasePreflight = resolve; });
  const h = setup({server: true, fetchImpl: async (url, options) => {
    if (url.endsWith('/v1/chat/completions/input_tokens')) {
      preflightOptions = options;
      preflightStarted();
      await gate;
      return {ok: true, text: async () => JSON.stringify({input_tokens: 12})};
    }
    return {ok: true, text: async () => '{"choices":[{"message":{"content":"Answer"}}]}'};
  }});
  h.store.loadedModel = '/test/model.gguf';
  const sending = h.store.send('cancel me');
  await started;
  await h.store.stopGeneration();
  assert.equal(preflightOptions.signal.aborted, true);
  releasePreflight();
  await sending;
  assert.equal(h.tables.get('chat_sessions')?.length || 0, 0);
  assert.equal(h.tables.get('messages')?.length || 0, 0);
});
test('cancelling while turn persistence is queued does not create an unanswered turn', async () => {
  const h = setup();
  h.store.context = h.context;
  h.holdWrite();
  const sending = h.store.send('queued cancel');
  await h.waitForWrite();
  await h.store.stopGeneration();
  h.releaseWrite();
  await sending;
  assert.equal(h.tables.get('chat_sessions')?.length || 0, 0);
  assert.equal(h.tables.get('messages')?.length || 0, 0);
});
test('cancelling while abstention persistence is queued removes the unsaved outcome', async () => {
  const h = setup();
  h.store.pals = [{id: 'pal', name: 'Pal'}]; h.store.selectedPal = 'pal';
  h.store.knowledge = {pal: {chunkCount: 0}};
  h.store.rag = {retrieve: async () => ({context: '', candidateCount: 0, matches: []})};
  h.holdWrite();
  const sending = h.store.send('question');
  await h.waitForWrite();
  await h.store.stopGeneration();
  h.releaseWrite();
  await sending;
  assert.equal(h.tables.get('chat_sessions')?.length || 0, 0);
  assert.equal(h.tables.get('messages')?.length || 0, 0);
});
test('non-ASCII RAG evidence uses the server tokenizer instead of rejecting default context', async () => {
  let request;
  const h = setup({server: true, fetchImpl: async (url, options) => { request = JSON.parse(options.body); return {ok: true, body: {}, text: async () => url.endsWith('/input_tokens') ? '{"input_tokens":2000}' : '{"choices":[{"message":{"content":"Answer"}}]}'}; }});
  h.store.loadedModel = '/test/model.gguf'; h.store.pals = [{id: 'pal', systemPrompt: 'Answer from records.'}]; h.store.selectedPal = 'pal'; h.store.knowledge = {pal: {chunkCount: 1}};
  h.store.rag = {retrieve: async () => ({context: 'ନମସ୍କାର '.repeat(220), candidateCount: 1, matches: [{chunkId: 'one'}]})};
  await h.store.send('ସାରାଂଶ ଦିଅ');
  assert.match(request.messages.map(message => message.content).join(' '), /ନମସ୍କାର/);
});
test('configured context above 4096 is honored for prompt budgeting and server startup', async () => {
  let request;
  const h = setup({server: true, fetchImpl: async (url, options) => { request = JSON.parse(options.body); return {ok: true, body: {}, text: async () => url.endsWith('/input_tokens') ? '{"input_tokens":2000}' : '{"choices":[{"message":{"content":"Answer"}}]}'}; }});
  h.store.preferences = {...h.store.preferences, contextSize: 8192}; h.store.loadedModel = '/test/model.gguf';
  h.store.messages = [{author: 'user', text: 'keep '.repeat(2400)}];
  await h.store.send('current question');
  assert.equal(h.llmStartArgs()[4], 8192);
  assert.match(request.messages.map(message => message.content).join(' '), /keep/);
});
test('changing context size stops a running server before saving', async () => {
  const h = setup({server: true});
  h.store.llmServerRunning = true;
  h.store.llmServerModel = '/test/model.gguf';
  await h.store.savePreferences({...h.store.preferences, contextSize: 8192});
  assert.equal(h.store.llmServerRunning, false);
  assert.equal(h.store.preferences.contextSize, 8192);
});
test('oversized prompt fails before persistence and can be retried cleanly', async () => {
  const h = setup();
  h.store.context = h.context;
  h.store.preferences = {...h.store.preferences, contextSize: 512, maxTokens: 128};
  await assert.rejects(h.store.send('x'.repeat(6000)), /prompt is too large/);
  assert.equal(h.tables.get('chat_sessions')?.length || 0, 0);
  assert.equal(h.tables.get('messages')?.length || 0, 0);

  h.store.preferences = {...h.store.preferences, contextSize: 4096};
  const retry = h.store.send('retry');
  await tick();
  h.completion().resolve({text: 'Answer'});
  await retry;
  assert.equal(h.tables.get('chat_sessions').length, 1);
  assert.equal(h.tables.get('messages').length, 2);
});
test('long history is trimmed even without RAG while retaining current user message', async () => {
  let request;
  const h = setup({server: true, fetchImpl: async (url, options) => {
    const body = JSON.parse(options.body);
    if (url.endsWith('/input_tokens')) return {ok: true, body: {}, text: async () => JSON.stringify({input_tokens: body.messages.some(message => message.content.startsWith('oldest')) ? 5000 : 100})};
    request = body;
    return {ok: true, body: {}, text: async () => '{"choices":[{"message":{"content":"Answer"}}]}'};
  }});
  h.store.loadedModel = '/test/model.gguf';
  h.store.messages = [{author: 'user', text: 'oldest '.repeat(1800)}, {author: 'assistant', text: 'middle'}];
  await h.store.send('current question');
  assert.equal(request.messages.at(-1).content, 'current question');
  assert.ok(request.messages.length < 3);
  assert.notEqual(request.messages[0]?.role, 'assistant');
});
test('RAG no candidates persists abstention without starting or completing an LLM turn', async () => {
  const h = setup({server: true}); h.store.context = h.context;
  h.store.pals = [{id: 'pal', systemPrompt: 'Test'}]; h.store.selectedPal = 'pal'; h.store.knowledge = {pal: {}};
  h.store.rag = {retrieve: async () => ({context: '', candidateCount: 0, matches: [], filters: {day: 9}})};
  await h.store.send('day 9');
  assert.equal(h.llmStartCalls(), 0);
  assert.equal(h.completionCalls(), 0);
  assert.match(h.store.messages.at(-1).text, /couldn’t find usable matching records/);
  assert.equal(JSON.parse(h.store.messages.at(-1).metadata).rag.outcome, 'abstained');
});
test('RAG direct completion receives the same context and persists retrieval errors without LLM calls', async () => {
  const h = setup(); h.store.context = h.context;
  h.store.pals = [{id: 'pal', systemPrompt: 'Test'}]; h.store.selectedPal = 'pal'; h.store.knowledge = {pal: {}};
  h.store.rag = {retrieve: async () => ({context: 'Evidence [1]', candidateCount: 1, matches: [{chunkId: 'one'}]})};
  const sent = h.store.send('day 1'); await tick();
  assert.match(h.completion().params.messages.map(message => message.content).join(' '), /Evidence/);
  h.completion().resolve({text: 'Answer'}); await sent;
  h.store.pals = [{id: 'pal', systemPrompt: 'Test'}];
  h.store.rag = {retrieve: async () => {throw new Error('Index damaged');}};
  await h.store.send('next question');
  assert.equal(h.llmStartCalls(), 0);
  assert.equal(h.completionCalls(), 1);
  assert.match(h.store.messages.at(-1).text, /Index damaged/);
  assert.equal(JSON.parse(h.store.messages.at(-1).metadata).rag.outcome, 'error');
  assert.equal(h.store.generating, false); assert.equal(h.store.sending, false);
});

test('selected Pal with missing corpus persists unavailable outcome without LLM calls', async () => {
  const h = setup({server: true});
  h.store.pals = [{id: 'pal', systemPrompt: 'Test'}]; h.store.selectedPal = 'pal';
  h.store.rag = {retrieve: async () => { throw new Error('RAG knowledge is not ready'); }};
  await h.store.send('question');
  assert.equal(h.llmStartCalls(), 0);
  assert.equal(h.completionCalls(), 0);
  assert.match(h.store.messages.at(-1).text, /unavailable or not ready/);
  assert.equal(JSON.parse(h.store.messages.at(-1).metadata).rag.outcome, 'unavailable');
});

test('protected evidence survives history trimming and rejects when evidence cannot fit', async () => {
  let request;
  const h = setup({server: true, fetchImpl: async (url, options) => {
    const body = JSON.parse(options.body);
    if (url.endsWith('/input_tokens')) return {ok: true, text: async () => JSON.stringify({input_tokens: body.messages.some(message => message.content.includes('protected evidence')) ? 100 : 5000})};
    request = body; return {ok: true, text: async () => '{"choices":[{"message":{"content":"Answer"}}]}'};
  }});
  h.store.loadedModel = '/test/model.gguf'; h.store.preferences = {...h.store.preferences, contextSize: 512, maxTokens: 128};
  h.store.pals = [{id: 'pal', systemPrompt: 'Test'}]; h.store.selectedPal = 'pal'; h.store.knowledge = {pal: {chunkCount: 1}};
  h.store.rag = {retrieve: async () => ({context: 'protected evidence', candidateCount: 1, matches: [{chunkId: 'one'}]})};
  h.store.messages = [{author: 'user', text: 'old '.repeat(2000)}];
  await h.store.send('question');
  assert.match(request.messages.map(message => message.content).join(' '), /protected evidence/);
  assert.equal(request.messages.at(-1).content, 'question');

  const oversized = setup({server: true});
  oversized.store.loadedModel = '/test/model.gguf'; oversized.store.preferences = {...oversized.store.preferences, contextSize: 256, maxTokens: 128};
  oversized.store.pals = [{id: 'pal'}]; oversized.store.selectedPal = 'pal'; oversized.store.knowledge = {pal: {chunkCount: 1}};
  oversized.store.rag = {retrieve: async () => ({context: 'protected evidence '.repeat(200), candidateCount: 1, matches: [{chunkId: 'one'}]})};
  await assert.rejects(oversized.store.send('question'), /prompt is too large/);
  assert.equal(oversized.llmStartCalls(), 1);
});
test('parses regular JSON responses without a stream reader', () => {
  const {parseLLMResponseText} = setup();
  const parsed = parseLLMResponseText('{"choices":[{"message":{"content":"Hello"}}]}');
  assert.equal(parsed.answer, 'Hello');
  assert.equal(parsed.payload.choices[0].message.content, 'Hello');
});
test('parses SSE response data frames and ignores DONE', () => {
  const {parseLLMResponseText} = setup();
  const parsed = parseLLMResponseText('data: {"choices":[{"delta":{"content":"Hel"}}]}\n\ndata: {"choices":[{"delta":{"content":"lo"}}]}\n\ndata: [DONE]\n');
  assert.equal(parsed.answer, 'Hello');
  assert.equal(parsed.payload.choices[0].delta.content, 'lo');
});
test('reports server error payloads and invalid or empty responses', () => {
  const {parseLLMResponseText} = setup();
  assert.throws(() => parseLLMResponseText('data: {"error":{"message":"Overloaded"}}\n\ndata: [DONE]'), /Overloaded/);
  assert.throws(() => parseLLMResponseText('not JSON'), /invalid response/);
  assert.throws(() => parseLLMResponseText('data: {"choices":[{"delta":{"content":"Hi"}}]}\n\ndata: malformed\n\ndata: [DONE]'), /invalid SSE frame/);
  assert.throws(() => parseLLMResponseText('data: [DONE]'), /empty response/);
});
test('send persists and displays SSE responses without a stream reader', async () => {
  const h = setup({server: true, fetchImpl: async () => ({ok: true, body: {}, text: async () => 'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\ndata: {"choices":[{"delta":{"content":"lo"}}]}\n\ndata: [DONE]'} )});
  h.store.loadedModel = '/test/model.gguf';
  await h.store.send('Hello');
  assert.equal(h.store.messages.at(-1).text, 'Hello');
  assert.equal(h.tables.get('messages')[1].text, 'Hello');
  assert.equal(h.store.generating, false);
  assert.deepEqual(h.keepAwakeEvents, [true, false]);
});
test('send records server errors and cleans up generation state', async () => {
  const h = setup({server: true, fetchImpl: async () => ({ok: true, body: {}, text: async () => 'data: {"error":{"message":"Overloaded"}}\n\ndata: [DONE]'})});
  h.store.loadedModel = '/test/model.gguf';
  await assert.rejects(h.store.send('Hello'), /Overloaded/);
  assert.equal(h.store.generating, false);
  assert.equal(h.store.generationAbort, null);
  assert.deepEqual(h.keepAwakeEvents, [true, false]);
  assert.match(h.tables.get('messages')[1].metadata, /Overloaded/);
});
test('send propagates useful non-2xx server error details', async () => {
  const h = setup({server: true, fetchImpl: async () => ({ok: false, status: 413, text: async () => '{"error":{"message":"prompt is too long"}}'})});
  h.store.loadedModel = '/test/model.gguf';
  await assert.rejects(h.store.send('Hello'), /HTTP 413: prompt is too long/);
});
test('settings and conversations survive a fresh store instance', async () => {
  const h = setup(); await h.store.init();
  await h.store.savePreferences({...h.store.preferences, onboarded:true, language:'or', voice:'female'});
  const saved = h.tables.get('global_settings')[0];
  assert.equal(JSON.parse(saved.value).language, 'or');
  assert.equal(JSON.parse(saved.value).voice, 'female');
  await h.store.loadModel({path:'/test/model.gguf'});
  const sent = h.store.send('Hello'); await tick();
  h.completion().resolve({text:'Hi', timings:{}}); await sent;
  assert.equal(h.tables.get('chat_sessions').length, 1);
  assert.equal(h.tables.get('messages')[1].text, 'Hi');
  const reopened = h.newStore(); await reopened.init();
  await reopened.selectSession(h.tables.get('chat_sessions')[0]);
  assert.equal(reopened.preferences.language, 'or');
  assert.equal(reopened.preferences.voice, 'female');
  assert.equal(reopened.messages[1].text, 'Hi');
});
test('speak passes the saved voice and steps without changing language', async () => {
  const h = setup(); h.store.ttsRunning = true; h.store.ttsUrl = 'http://127.0.0.1:8091';
  await h.store.savePreferences({...h.store.preferences, voice: 'female', language: 'or', steps: 4});
  await h.store.speak('ନମସ୍କାର');
  assert.equal(h.speechCalls.length, 1);
  assert.equal(h.speechCalls[0][1], 'omni-odia');
  assert.equal(h.speechCalls[0][3], 'female, speaker laxmi');
  assert.equal(h.speechCalls[0][4], 4);
  assert.equal(h.store.preferences.language, 'or');
  h.store.preferences = {...h.store.preferences, voice: 'male', language: 'en'};
  await h.store.speak('Hello');
  assert.equal(h.speechCalls[1][1], 'omni-odia');
  assert.equal(h.speechCalls[1][3], 'male, speaker olive');
});
test('speak passes the saved steps to the HTTP fallback', async () => {
  const h = setup({fallbackSpeech: true});
  h.store.ttsRunning = true;
  h.store.ttsUrl = 'http://127.0.0.1:8091';
  await h.store.savePreferences({...h.store.preferences, steps: 4});
  await h.store.speak('Hello');
  assert.deepEqual(h.speechCalls, [['http://127.0.0.1:8091', 'omni-odia', 'Hello', 'male, speaker olive', 4]]);
});
test('TinyASR receives the saved Odia language and its own credentials', async () => {
  const h = setup({extraSpeech: true});
  await h.store.selectSpeechEngine('asr', 'tinyasr');
  await h.store.startRecording();
  assert.equal(await h.store.stopRecording(), 'ନମସ୍କାର');
  assert.deepEqual(h.speechCalls, [
    ['tinyasr', 'or'],
    ['/test/recording.wav', 'http://127.0.0.1:31000', 'or', 'session-token'],
  ]);
  await h.store.selectSpeechEngine('asr', 'whisper');
  assert.deepEqual(h.speechCalls.at(-1), ['stop', 'tinyasr']);
});

test('Mithi uses its own voice payload through either HTTP playback bridge', async () => {
  for (const fallbackSpeech of [false, true]) {
    const h = setup({extraSpeech: true, fallbackSpeech});
    await h.store.selectSpeechEngine('tts', 'mithi');
    await h.store.savePreferences({...h.store.preferences, mithiVoice: 'satvik', steps: 4});
    await h.store.speak('ନମସ୍କାର');
    assert.deepEqual(JSON.parse(JSON.stringify(h.speechCalls)), [
      ['mithi', 'or'],
      ['http://127.0.0.1:31000', {input: 'ନମସ୍କାର', language: 'or', voice: 'satvik', response_format: 'wav'}, 'session-token'],
    ]);
  }
});

test('tracks native speech playback telemetry and keeps chunk transitions active', async () => {
  const h = setup(); await h.store.init();
  h.emit('SpeechStateChanged', {phase: 'playing', state: 'playing', currentTime: 12, duration: 45, meter: -18, activity: true, segment: {duration: 45, fullResponseDurationAvailable: false}});
  assert.equal(h.store.speaking, true);
  assert.equal(h.store.speechPhase, 'playing');
  assert.equal(h.store.speechCurrentTime, 12);
  assert.equal(h.store.speechDuration, 45);
  await h.store.pauseSpeech();
  assert.equal(h.store.speechPhase, 'paused');
  await h.store.resumeSpeech();
  assert.equal(h.store.speechPhase, 'playing');
  h.emit('SpeechStateChanged', {phase: 'segmentComplete', state: 'segmentComplete', currentTime: 45, duration: 45, activity: false, segment: {duration: 45}});
  assert.equal(h.store.speaking, true);
  assert.equal(h.store.speechPhase, 'preparing');
  h.emit('SpeechStateChanged', {phase: 'idle', state: 'idle', currentTime: 0, duration: 0, activity: false});
  assert.equal(h.store.speaking, false);
  assert.equal(h.store.speechPhase, 'idle');
});
test('stopping during speech cleanup prevents a pending read from starting', async () => {
  const h = setup(); h.store.ttsRunning = true; h.store.ttsUrl = 'http://127.0.0.1:8091'; h.holdSpeechStop();
  const starting = h.store.speak('First sentence. Second sentence.'); await tick();
  const stopping = h.store.stopSpeech(); await tick();
  h.releaseSpeechStop(); await Promise.all([starting, stopping]);
  assert.equal(h.speechCalls.length, 0);
  assert.equal(h.store.speaking, false);
  assert.equal(h.store.speechPhase, 'idle');
});
test('speech cleanup attempts every native/runtime stop even when the TTS runtime rejects', async () => {
  const h = setup();
  h.store.speaking = true; h.store.speechPhase = 'playing';
  h.failTtsStop(new Error('runtime cleanup failed'));
  await h.store.stopSpeech();
  assert.deepEqual(h.speechCleanupCalls, ['tts', 'native', 'pcm', 'wav']);
  assert.equal(h.store.speaking, false);
  assert.equal(h.store.speechPhase, 'idle');
});
test('cancelling generation persists its partial reply and releases busy state', async () => {
  const h = setup(); await h.store.init(); await h.store.loadModel({path:'/test/model.gguf'});
  const sent = h.store.send('Tell me a story'); await tick();
  h.completion().onToken({token:'Partial reply'});
  await assert.rejects(h.store.selectSession(null), /Stop generation/);
  await h.store.stopGeneration(); await sent;
  assert.equal(h.store.generating, false);
  const reply = h.tables.get('messages')[1];
  assert.equal(reply.text, 'Partial reply');
  assert.equal(JSON.parse(reply.metadata).cancelled, true);
});
test('changing context size unloads native inference before saving', async () => {
  const h = setup(); await h.store.init(); await h.store.loadModel({path:'/test/model.gguf'});
  await h.store.savePreferences({...h.store.preferences, contextSize:8192});
  assert.equal(h.releases(), 1); assert.equal(h.store.loadedModel, '');
});
test('starts local Whisper and transcribes a microphone recording', async () => {
  const h = setup(); await h.store.init();
  await h.store.savePreferences({...h.store.preferences, whisperModel:'/test/ggml-whisper-small-or.bin', language:'or'});
  await h.store.startRecording();
  assert.equal(h.whisperStarts(), 1);
  assert.equal(h.recordingStarts(), 1);
  assert.equal(h.store.recordingStarting, false);
  assert.equal(h.store.recording, true);
  assert.equal(await h.store.stopRecording(), 'ନମସ୍କାର');
  assert.equal(h.transcriptionCalls(), 1);
  assert.equal(h.store.recording, false);
  assert.equal(h.store.transcribing, false);
});
test('cancelling while microphone permission is pending prevents a late recording', async () => {
  const h = setup(); await h.store.init();
  await h.store.savePreferences({...h.store.preferences, whisperModel:'/test/ggml-whisper-small-or.bin'});
  h.holdRecordingStart();
  const starting = h.store.startRecording();
  await tick();
  assert.equal(h.store.recordingStarting, true);
  await h.store.cancelRecording();
  h.releaseRecordingStart();
  await starting;
  assert.equal(h.store.recordingStarting, false);
  assert.equal(h.store.recording, false);
});
