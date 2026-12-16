import type { Note } from './music';

export class Playback {
  private context?: AudioContext;
  private nodes: AudioScheduledSourceNode[] = [];
  private timer = 0;

  async play(notes: Note[], bpm: number, onEnd: () => void) {
    this.stop();
    if (typeof AudioContext === 'undefined') throw new Error('このブラウザでは音声を再生できません。iPhoneのSafariなど、Web Audioに対応したブラウザで開いてください。');
    const context = this.context ??= new AudioContext();
    await context.resume();
    const origin = context.currentTime + 0.08;
    for (const note of notes) {
      const start = origin + note.start * 60 / bpm;
      const duration = Math.max(0.001, note.duration * 60 / bpm);
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = 'triangle';
      oscillator.frequency.value = 440 * 2 ** ((note.midi - 69) / 12);
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(0.18, start + Math.min(0.012, duration * 0.2));
      gain.gain.exponentialRampToValueAtTime(0.05, start + duration * 0.8);
      gain.gain.linearRampToValueAtTime(0, start + duration);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(start);
      oscillator.stop(start + duration + 0.02);
      oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
      this.nodes.push(oscillator);
    }
    const end = Math.max(...notes.map(n => n.start + n.duration)) * 60 / bpm;
    this.timer = window.setTimeout(() => { this.nodes = []; onEnd(); }, (end + 0.15) * 1000);
  }

  stop() {
    clearTimeout(this.timer);
    for (const node of this.nodes) { try { node.stop(); } catch { /* Already ended. */ } }
    this.nodes = [];
  }
}
