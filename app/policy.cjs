const capabilities = Object.freeze({chat: true, models: true, pals: true, speech: true, benchmarks: true, accounts: false, camera: false, bluetooth: false, server: false});
function validateSettings(value) {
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
module.exports = {capabilities, validateSettings, speechText, ttsVoice};
