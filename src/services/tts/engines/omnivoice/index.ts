import {LocalAIRuntime} from '../../../../native/LocalAIRuntime.macos';
import type {Engine, Voice, StreamingHandle} from '../../types.macos';
export class OmniVoiceEngine implements Engine {
  readonly id = 'omnivoice' as const;
  private config = {model: '', codec: '', threads: 0, steps: 10};
  configure(config: typeof this.config) { this.config = config; }
  async isInstalled() { return Boolean(this.config.model && this.config.codec); }
  async getVoices(): Promise<Voice[]> {
    return [{id: 'auto', name: 'Automatic', engine: this.id, language: 'auto'}, {id: 'en', name: 'English', engine: this.id, language: 'en'}, {id: 'or', name: 'Odia', engine: this.id, language: 'or'}];
  }
  async loadInto() {
    const {model, codec, threads, steps} = this.config;
    if (!model || !codec) throw new Error('Select an OmniVoice model and codec in Settings');
    await LocalAIRuntime.omniInit(model, codec, threads, steps);
  }
  async play(text: string, voice: Voice) {
    await LocalAIRuntime.omniSynthesize(text, voice.language || 'auto', voice.id, this.config.steps);
  }
  playStreaming(voice: Voice, waitFor = Promise.resolve()): StreamingHandle {
    let text = '', ended = false;
    return {
      appendText(chunk) { if (!ended) text += chunk; },
      finalize: async () => { if (ended) return; ended = true; await waitFor; if (text.trim()) await this.play(text, voice); },
      cancel: async () => { ended = true; text = ''; await this.stop(); },
    };
  }
  stop() { return LocalAIRuntime.omniCancel(); }
  release() { return LocalAIRuntime.omniDestroy(); }
}
