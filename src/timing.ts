import type { DetectedNote, Note } from './music';

export type RhythmMode = 'original' | 'quantized';
export const isRhythmMode = (value: unknown): value is RhythmMode => value === 'original' || value === 'quantized';

export function originalRhythm(input: DetectedNote[], bpm: number): Note[] {
  // Keep the recording's time zero, including initial silence. No snapping.
  return [...input].sort((a, b) => a.startTimeSeconds - b.startTimeSeconds).map((note, i) => ({
    id: `original-${i}`, midi: note.pitchMidi,
    start: note.startTimeSeconds * bpm / 60,
    duration: note.durationSeconds * bpm / 60, velocity: note.amplitude,
  }));
}

export function moveNoteStart(notes: Note[], index: number, requestedBeat: number, bpm: number): Note[] {
  const note = notes[index];
  if (!note || !Number.isFinite(requestedBeat)) return notes;
  const minimum = 0.02 * bpm / 60;
  const end = note.start + note.duration;
  const earliest = index > 0 ? notes[index - 1].start + minimum : 0;
  const start = Math.max(earliest, Math.min(end - minimum, requestedBeat));
  const result = notes.map(n => ({ ...n }));
  result[index] = { ...note, start, duration: end - start };
  const previous = result[index - 1];
  if (previous && previous.start + previous.duration > start) previous.duration = start - previous.start;
  return result;
}

export function changeNotationTempo(notes: Note[], before: number, after: number): Note[] {
  // In original mode BPM changes notation, while absolute seconds stay fixed.
  return notes.map(note => ({ ...note, start: note.start * after / before, duration: note.duration * after / before }));
}
