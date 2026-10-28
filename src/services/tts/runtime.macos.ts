import {omniVoiceEngine} from './engineRegistry.macos';
export const ttsRuntime = {
  stop: () => omniVoiceEngine.stop(),
  release: () => omniVoiceEngine.release(),
};
