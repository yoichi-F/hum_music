import * as tf from '@tensorflow/tfjs';
import { BasicPitch, noteFramesToTime, outputToNotesPoly } from '@spotify/basic-pitch';
import { transcribeCrepe } from './crepe';
import type { Engine } from './engines';

// One worker per transcription: terminating it releases all model/tensor memory,
// including intermediate tensors retained by the upstream inference code.
self.onmessage = async ({ data }: MessageEvent<{ samples: Float32Array; modelUrl: string; engine?: Engine }>) => {
  try {
    await tf.setBackend('cpu');
    await tf.ready();
    if (data.engine === 'crepe') {
      const notes = await transcribeCrepe(data.samples, data.modelUrl, progress => self.postMessage({ type: 'progress', progress }));
      self.postMessage({ type: 'result', notes });
      return;
    }
    const basicPitch = new BasicPitch(data.modelUrl);
    await basicPitch.model;
    const frames: number[][] = [];
    const onsets: number[][] = [];
    await basicPitch.evaluateModel(data.samples, (f, o) => {
      frames.push(...f);
      onsets.push(...o);
    }, progress => self.postMessage({ type: 'progress', progress }));
    const notes = frames.length ? noteFramesToTime(outputToNotesPoly(frames, onsets, 0.3, 0.25, 8)) : [];
    self.postMessage({ type: 'result', notes });
  } catch (error) {
    self.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};
