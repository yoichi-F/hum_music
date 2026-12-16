import * as tf from '@tensorflow/tfjs';
import { pitchTrackToNotes, type PitchFrame } from './pitch-track';

// CREPE's official browser model: 16 kHz, 1024-sample input, 360 pitch bins.
// Model and pitch-bin convention: https://github.com/marl/crepe (MIT).
export async function transcribeCrepe(samples: Float32Array, modelUrl: string, progress: (value: number) => void) {
  const model = await tf.loadLayersModel(modelUrl);
  const size = 1024;
  const rate = 16000;
  const hop = 320;
  const frames: PitchFrame[] = [];
  const count = Math.ceil(samples.length / hop);
  try {
    for (let frame = 0; frame < count; frame++) {
      const values = new Float32Array(size);
      let mean = 0;
      let energy = 0;
      for (let i = 0; i < size; i++) {
        const value = samples[frame * hop + i - size / 2] ?? 0;
        values[i] = value;
        mean += value;
        energy += value * value;
      }
      mean /= size;
      const deviation = Math.sqrt(Math.max(0, energy / size - mean * mean));
      if (deviation < 0.003) frames.push({ midi: null, confidence: 0 });
      else {
        for (let i = 0; i < size; i++) values[i] = (values[i] - mean) / deviation;
        const output = tf.tidy(() => {
          const input = tf.tensor2d(values, [1, size]);
          return model.predict(input) as tf.Tensor;
        });
        const activations = await output.data();
        output.dispose();
        let peak = 0;
        for (let bin = 1; bin < 360; bin++) if (activations[bin] > activations[peak]) peak = bin;
        const confidence = activations[peak];
        let weight = 0;
        let weightedBin = 0;
        for (let bin = Math.max(0, peak - 4); bin <= Math.min(359, peak + 4); bin++) {
          weight += activations[bin]; weightedBin += bin * activations[bin];
        }
        const cents = 1997.3794084376191 + 20 * weightedBin / Math.max(weight, 1e-9);
        const frequency = 10 * 2 ** (cents / 1200);
        const midi = Math.round(69 + 12 * Math.log2(frequency / 440));
        frames.push({ midi: confidence >= 0.5 && midi >= 36 && midi <= 96 ? midi : null, confidence });
      }
      if (frame % 5 === 0) progress((frame + 1) / count);
    }
    progress(1);
    return pitchTrackToNotes(frames, hop / rate, samples.length / rate);
  } finally { model.dispose(); }
}
