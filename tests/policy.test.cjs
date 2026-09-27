const {test} = require('node:test');
const assert = require('node:assert/strict');
const {validateSettings, speechText, capabilities, ttsVoice} = require('../app/policy.cjs');
const defaults = {temperature: .7, contextSize: 4096, maxTokens: 512, threads: 0, steps: 10, language: 'auto', voice: 'male'};
test('inference settings reject invalid numbers and impossible output budgets', () => {
  assert.equal(validateSettings(defaults), defaults);
  for (const invalid of [{steps: 0}, {threads: -1}, {temperature: NaN}, {contextSize: 511}, {maxTokens: 4096}, {threads: 2.5}, {language: 'bad'}, {voice: 'robot'}]) {
    assert.throws(() => validateSettings({...defaults, ...invalid}));
  }
});
test('maps supported voice preferences to OmniVoice speaker prompts', () => {
  assert.equal(ttsVoice('male'), 'male, speaker olive');
  assert.equal(ttsVoice('female'), 'female, speaker laxmi');
});
test('speech excludes closed and unfinished reasoning while retaining Odia', () => {
  assert.equal(speechText('<think>private reasoning</think>ନମସ୍କାର'), 'ନମସ୍କାର');
  assert.equal(speechText('Hello <think>unfinished'), 'Hello');
});
test('deferred capabilities are unavailable rather than implicitly enabled', () => {
  for (const key of ['accounts', 'camera', 'bluetooth', 'server']) assert.equal(capabilities[key], false);
  assert.equal(capabilities.chat, true);
});
