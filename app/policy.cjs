const capabilities = Object.freeze({chat: true, models: true, pals: true, speech: true, benchmarks: true, accounts: false, camera: false, bluetooth: false, server: false});
const mithiLanguages = {or: 'Odia', en: 'English', hi: 'Hindi', bn: 'Bengali', gu: 'Gujarati', kn: 'Kannada', ml: 'Malayalam', mr: 'Marathi', pa: 'Punjabi', ta: 'Tamil', te: 'Telugu'};
function validateSettings(value) {
  for (const [key, allowed] of Object.entries({
    asrEngine: ['whisper', 'tinyasr'], ttsEngine: ['omnivoice', 'mithi'],
    tinyLanguage: ['or', 'en', 'hi'], mithiLanguage: Object.keys(mithiLanguages), mithiVoice: ['satvik', 'charvi'],
  })) {
    if (value[key] !== undefined && !allowed.includes(value[key])) throw new Error(`Invalid ${key}`);
  }
  const numeric = {temperature: [0, 2], contextSize: [512, 32768], maxTokens: [1, 8192], threads: [0, 128], steps: [1, 100]};
  for (const [key, [min, max]] of Object.entries(numeric)) {
    if (!Number.isFinite(value[key]) || value[key] < min || value[key] > max || (key !== 'temperature' && !Number.isInteger(value[key]))) {
      throw new Error(`${key} must be ${min}–${max}${key === 'temperature' ? '' : ' (whole numbers)'}`);
    }
  }
  if (!['auto', 'en', 'or'].includes(value.language)) throw new Error('Choose a supported language');
  if (!['male', 'female'].includes(value.voice)) throw new Error('Choose a supported voice');
  if (value.maxTokens >= value.contextSize) throw new Error('Response limit must be smaller than the context size');
  return value;
}
function speechText(text) { return text.replace(/<think>[\s\S]*?(?:<\/think>|$)/g, '').trim(); }
const ttsVoice = voice => voice === 'female' ? 'female, speaker laxmi' : 'male, speaker olive';
module.exports = {capabilities, validateSettings, speechText, ttsVoice, mithiLanguages};
