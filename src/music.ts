export interface DetectedNote {
  startTimeSeconds: number;
  durationSeconds: number;
  pitchMidi: number;
  amplitude: number;
}

export interface Note {
  id: string;
  midi: number;
  start: number; // quarter-note beats; original rhythm keeps the recording's zero
  duration: number;
  velocity: number;
}

export interface ScoreSettings {
  title: string;
  bpm: number;
  meter: 3 | 4;
}

export interface AudioEnvelope {
  frameSeconds: number;
  rms: number[];
}

export function audioEnvelope(samples: Float32Array, sampleRate: number): AudioEnvelope {
  const size = Math.max(1, Math.round(sampleRate * 0.01));
  const rms: number[] = [];
  for (let start = 0; start < samples.length; start += size) {
    const end = Math.min(samples.length, start + size);
    let energy = 0;
    for (let i = start; i < end; i++) energy += samples[i] * samples[i];
    rms.push(Math.sqrt(energy / (end - start)));
  }
  return { frameSeconds: size / sampleRate, rms };
}

export function mergeSustainedDetections(input: DetectedNote[], envelope: AudioEnvelope): DetectedNote[] {
  const result: DetectedNote[] = [];
  const valuesBetween = (start: number, end: number) => envelope.rms.slice(
    Math.max(0, Math.floor(start / envelope.frameSeconds)),
    Math.min(envelope.rms.length, Math.ceil(end / envelope.frameSeconds)),
  );
  const median = (values: number[]) => values.length ? [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] : 0;
  const voicedPieces = (note: DetectedNote): DetectedNote[] => {
    if (!envelope.rms.length) return [{ ...note }];
    const end = note.startTimeSeconds + note.durationSeconds;
    const levels = valuesBetween(note.startTimeSeconds, end).sort((a, b) => a - b);
    const reference = levels[Math.floor(levels.length * 0.8)] ?? 0;
    if (reference <= 0.0001) return [];
    const pieces: DetectedNote[] = [];
    let cursor = note.startTimeSeconds;
    let quietStart: number | undefined;
    const finishQuiet = (quietEnd: number) => {
      if (quietStart === undefined) return;
      const start = Math.max(note.startTimeSeconds, quietStart);
      const stop = Math.min(end, quietEnd);
      if (stop - start >= 0.02 - 1e-6) {
        if (start > cursor) pieces.push({ ...note, startTimeSeconds: cursor, durationSeconds: start - cursor });
        cursor = stop;
      }
      quietStart = undefined;
    };
    // Model note events can straddle an actual pause. Split out the pause
    // before merging, so an early detected onset cannot bridge two sung notes.
    for (let i = Math.max(0, Math.floor(note.startTimeSeconds / envelope.frameSeconds)); i * envelope.frameSeconds < end && i < envelope.rms.length; i++) {
      if (envelope.rms[i] < reference * 0.2) quietStart ??= i * envelope.frameSeconds;
      else finishQuiet(i * envelope.frameSeconds);
    }
    finishQuiet(end);
    if (cursor < end) pieces.push({ ...note, startTimeSeconds: cursor, durationSeconds: end - cursor });
    return pieces;
  };
  for (const note of [...input].sort((a, b) => a.startTimeSeconds - b.startTimeSeconds).flatMap(voicedPieces)) {
    const previous = result.at(-1);
    const end = previous ? previous.startTimeSeconds + previous.durationSeconds : 0;
    const gap = note.startTimeSeconds - end;
    let continuous = false;
    if (previous?.pitchMidi === note.pitchMidi && gap >= -1e-6 && gap <= 0.12) {
      const before = median(valuesBetween(Math.max(previous.startTimeSeconds, end - 0.15), end - 0.03));
      const after = median(valuesBetween(note.startTimeSeconds + 0.03, Math.min(note.startTimeSeconds + note.durationSeconds, note.startTimeSeconds + 0.15)));
      const boundary = valuesBetween(end - 0.03, note.startTimeSeconds + 0.03);
      const reference = Math.min(before, after);
      // Merge only with audio evidence. A dip below 30% of the surrounding
      // voice is treated as an intentional break/reattack, even for a short gap.
      continuous = reference > 0.0001 && boundary.length > 0 && boundary.every(rms => rms >= reference * 0.3);
    }
    if (previous && continuous) {
      previous.durationSeconds = note.startTimeSeconds + note.durationSeconds - previous.startTimeSeconds;
      previous.amplitude = Math.max(previous.amplitude, note.amplitude);
    } else result.push({ ...note });
  }
  return result.filter(note => note.durationSeconds >= 0.09);
}

export function joinNextNote(notes: Note[], index: number): Note[] {
  const current = notes[index];
  const next = notes[index + 1];
  if (!current || !next || current.midi !== next.midi) return notes;
  const joined = { ...current, duration: next.start + next.duration - current.start,
    velocity: Math.max(current.velocity, next.velocity) };
  return [...notes.slice(0, index), joined, ...notes.slice(index + 2)];
}

export const noteName = (midi: number) =>
  `${['ド', 'ド♯', 'レ', 'レ♯', 'ミ', 'ファ', 'ファ♯', 'ソ', 'ソ♯', 'ラ', 'ラ♯', 'シ'][midi % 12]}${Math.floor(midi / 12) - 1}`;

export function melodyFromDetections(input: DetectedNote[], duration: number): DetectedNote[] {
  const candidates = input.filter(n =>
    Number.isFinite(n.startTimeSeconds) && Number.isFinite(n.durationSeconds) &&
    Number.isFinite(n.amplitude) && Number.isInteger(n.pitchMidi) &&
    n.pitchMidi >= 36 && n.pitchMidi <= 96 && n.durationSeconds >= 0.09 &&
    n.amplitude >= 0.12 && n.startTimeSeconds < duration &&
    n.startTimeSeconds + n.durationSeconds > 0,
  ).map(n => ({ ...n, startTimeSeconds: Math.max(0, n.startTimeSeconds),
    durationSeconds: Math.min(duration, n.startTimeSeconds + n.durationSeconds) - Math.max(0, n.startTimeSeconds) }));
  // Basic Pitch is polyphonic. Keep one dominant voice for a hummed melody.
  const boundaries = [...new Set(candidates.flatMap(n => [n.startTimeSeconds, n.startTimeSeconds + n.durationSeconds]))].sort((a, b) => a - b);
  const segments: (DetectedNote & { source: number })[] = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    const start = boundaries[i];
    const end = boundaries[i + 1];
    const middle = (start + end) / 2;
    let winner = -1;
    candidates.forEach((n, index) => {
      if (n.startTimeSeconds <= middle && n.startTimeSeconds + n.durationSeconds > middle &&
        (winner < 0 || n.amplitude > candidates[winner].amplitude)) winner = index;
    });
    if (winner < 0) continue;
    const previous = segments.at(-1);
    if (previous?.source === winner && Math.abs(previous.startTimeSeconds + previous.durationSeconds - start) < 1e-6) {
      previous.durationSeconds += end - start;
    } else segments.push({ ...candidates[winner], startTimeSeconds: start, durationSeconds: end - start, source: winner });
  }
  return segments.filter(n => n.durationSeconds >= 0.09).map(({ source: _, ...n }) => n);
}

export function quantize(input: DetectedNote[], bpm: number, grid: number): Note[] {
  if (!Number.isFinite(bpm) || bpm < 40 || bpm > 200 || ![0.25, 0.5, 1].includes(grid)) throw new Error('テンポ・音符の細かさを確認してください。');
  const ordered = [...input].sort((a, b) => a.startTimeSeconds - b.startTimeSeconds);
  if (!ordered.length) return [];
  const origin = ordered[0].startTimeSeconds;
  const snap = (value: number) => Math.round(value / grid) * grid;
  const notes: Note[] = [];
  for (const n of ordered) {
    const start = Math.max(0, snap((n.startTimeSeconds - origin) * bpm / 60));
    const end = Math.max(start + grid, snap((n.startTimeSeconds + n.durationSeconds - origin) * bpm / 60));
    const previous = notes.at(-1);
    if (previous && previous.start === start) {
      if (previous.velocity >= n.amplitude) continue;
      notes.pop();
    }
    const last = notes.at(-1);
    if (last && last.start + last.duration > start) last.duration = start - last.start;
    notes.push({ id: `n${notes.length}-${start}`, midi: n.pitchMidi, start, duration: end - start, velocity: n.amplitude });
  }
  return notes;
}

function abcPitch(midi: number): string {
  const names = ['C', '^C', 'D', '^D', 'E', 'F', '^F', 'G', '^G', 'A', '^A', 'B'];
  const name = names[midi % 12];
  const octave = Math.floor(midi / 12) - 1;
  const accidental = name.startsWith('^') ? '^' : '=';
  const letter = name.at(-1)!;
  if (octave >= 5) return accidental + letter.toLowerCase() + "'".repeat(octave - 5);
  return accidental + letter + ','.repeat(Math.max(0, 4 - octave));
}

export function toAbcDocument(notes: Note[], settings: ScoreSettings) {
  const title = settings.title.replace(/[\r\n\[\]\\]/g, ' ').trim() || 'わたしのメロディ';
  const pitches = notes.map(n => n.midi).sort((a, b) => a - b);
  const clef = (pitches[Math.floor(pitches.length / 2)] ?? 64) < 60 ? 'bass' : 'treble';
  const barSize = settings.meter * 4;
  const tokens: { text: string; id?: string }[] = [];
  let cursor = 0;
  let bar = 0;
  function emit(pitch: string, length: number, id?: string) {
    let remaining = Math.max(1, Math.round(length));
    while (remaining > 0) {
      const space = barSize - (cursor % barSize);
      const available = Math.min(remaining, space);
      const part = [16, 12, 8, 6, 4, 3, 2, 1].find(v => v <= available)!;
      const tie = pitch !== 'z' && remaining > part ? '-' : '';
      tokens.push({ text: `${pitch}${part === 1 ? '' : part}${tie}`, id });
      cursor += part;
      remaining -= part;
      if (cursor % barSize === 0) {
        tokens.push({ text: '|' });
        bar++;
        if (bar % 2 === 0) tokens.push({ text: '\n' });
      }
    }
  }
  for (const n of [...notes].sort((a, b) => a.start - b.start)) {
    // Projection for engraving only. Precise performance times remain in notes.
    const at = Math.max(cursor, Math.round(n.start * 4));
    if (at > cursor) emit('z', at - cursor);
    const end = Math.max(at + 1, Math.round((n.start + n.duration) * 4));
    emit(abcPitch(n.midi), end - at, n.id);
  }
  if (!notes.length) emit('z', barSize);
  else if (cursor % barSize) emit('z', barSize - cursor % barSize);
  let abc = `X:1\nT:${title}\nM:${settings.meter}/4\nL:1/16\nQ:1/4=${settings.bpm}\nK:C clef=${clef}\n`;
  const spans: { start: number; end: number; id: string }[] = [];
  for (const token of tokens) {
    if (token.id) spans.push({ start: abc.length, end: abc.length + token.text.length, id: token.id });
    abc += token.text + ' ';
  }
  return { abc: abc.trimEnd() + ']', spans };
}

export const toAbc = (notes: Note[], settings: ScoreSettings) => toAbcDocument(notes, settings).abc;

export const DEMO_NOTES: DetectedNote[] = [60, 62, 64, 67, 69, 67, 64, 62, 60].map((pitchMidi, i) => ({
  pitchMidi, startTimeSeconds: 0.3 + i * 0.5, durationSeconds: i === 8 ? 1 : 0.44, amplitude: 0.7,
}));
