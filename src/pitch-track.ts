import type { DetectedNote } from './music';

export interface PitchFrame {
  midi: number | null;
  confidence: number;
}

export function pitchTrackToNotes(frames: PitchFrame[], step: number, duration: number): DetectedNote[] {
  // Remove isolated pitch jumps without filling unvoiced gaps or changing a
  // sustained change of pitch. A quiet frame always remains a boundary.
  const pitches = frames.map((frame, i) => {
    if (frame.midi === null) return null;
    const before = frames[i - 1]?.midi;
    const after = frames[i + 1]?.midi;
    return before !== null && before !== undefined && before === after ? before : frame.midi;
  });
  const notes: DetectedNote[] = [];
  let start = 0;
  const finish = (end: number) => {
    const midi = pitches[start];
    const from = Math.max(0, start * step - step / 2);
    const to = Math.min(duration, end * step - step / 2);
    if (midi === null || to - from < 0.09) return;
    const amplitude = frames.slice(start, end).reduce((sum, frame) => sum + frame.confidence, 0) / (end - start);
    notes.push({ startTimeSeconds: from, durationSeconds: to - from, pitchMidi: midi, amplitude });
  };
  for (let i = 1; i <= pitches.length; i++) {
    if (i === pitches.length || pitches[i] !== pitches[start]) { finish(i); start = i; }
  }
  return notes;
}
