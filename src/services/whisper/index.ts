import {NativeModules} from 'react-native';

export const WHISPER_PORT = 8092;
export const WHISPER_URL = `http://127.0.0.1:${WHISPER_PORT}`;
export const WHISPER_MODEL_FILENAME = 'ggml-whisper-small-or.bin';

export type WhisperRecording = {
  path: string;
  format: 'wav';
  sampleRate: number;
  channels: number;
};

export type WhisperTranscription = {
  text: string;
  language?: string;
};

type NativeWhisperRuntime = {
  startRecording(): Promise<void>;
  stopRecording(): Promise<WhisperRecording>;
  cancelRecording(): Promise<void>;
  transcribeRecording(
    path: string,
    baseURL: string,
    language: string,
  ): Promise<WhisperTranscription>;
};

function runtime(): NativeWhisperRuntime {
  const native = NativeModules.DesktopPlatform as
    | NativeWhisperRuntime
    | undefined;
  if (!native) {
    throw new Error('Whisper audio runtime is unavailable in this build.');
  }
  return native;
}

/**
 * macOS microphone transcription façade.
 *
 * Capture and multipart encoding stay native so microphone PCM never travels
 * through the JS bridge as base64. The native boundary returns a normalized
 * 16 kHz mono WAV recording to whisper.cpp and parses its JSON response.
 */
export const whisperService = {
  startRecording(): Promise<void> {
    return runtime().startRecording();
  },

  async stopAndTranscribe(
    baseURL = WHISPER_URL,
    language = 'auto',
  ): Promise<WhisperTranscription> {
    const recording = await runtime().stopRecording();
    return runtime().transcribeRecording(recording.path, baseURL, language);
  },

  cancelRecording(): Promise<void> {
    return runtime().cancelRecording();
  },
};
