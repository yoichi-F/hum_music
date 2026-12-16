export type Engine = 'basic-pitch' | 'crepe';
export const ENGINE_NAMES: Record<Engine, string> = {
  'basic-pitch': 'Basic Pitch',
  crepe: 'CREPE（軽量版）',
};
export const isEngine = (value: unknown): value is Engine => value === 'basic-pitch' || value === 'crepe';
export const sampleRateFor = (engine: Engine) => engine === 'crepe' ? 16000 : 22050;
