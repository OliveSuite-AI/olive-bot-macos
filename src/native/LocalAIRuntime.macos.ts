import {NativeModules} from 'react-native';
interface MacRuntime {
  omniInit(model: string, codec: string, threads: number, steps: number): Promise<void>;
  omniReady(): Promise<boolean>;
  omniSynthesize(text: string, language: string, instruct: string, steps: number): Promise<void>;
  omniCancel(): Promise<void>;
  omniDestroy(): Promise<void>;
}
export const LocalAIRuntime = NativeModules.LocalAIRuntime as MacRuntime;
