import {OmniVoiceEngine} from './engines/omnivoice';
export const omniVoiceEngine = new OmniVoiceEngine();
export const getAllEngines = () => [omniVoiceEngine];
export const getEngine = (id: string) => {
  if (id !== 'omnivoice') throw new Error(`Speech engine unavailable on macOS: ${id}`);
  return omniVoiceEngine;
};
