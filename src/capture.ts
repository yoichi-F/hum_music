export const MAX_SECONDS = 30;

export class Capture {
  private stream?: MediaStream;
  private context?: AudioContext;
  private source?: MediaStreamAudioSourceNode;
  private node?: AudioWorkletNode;
  private analyser?: AnalyserNode;
  private chunks: Float32Array[] = [];
  private sampleCount = 0;
  private frame = 0;
  private finishFlush?: () => void;
  private stopping?: Promise<AudioBuffer>;

  async start(onLevel: (level: number) => void): Promise<void> {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      throw new Error('録音にはHTTPS接続が必要です。HTTPSのURLで開くか、音声ファイルを読み込んでください。');
    }
    if (typeof AudioContext === 'undefined') throw new Error('このブラウザでは録音できません。iPhoneのSafariなど、Web Audioに対応したブラウザで開いてください。');
    // Create/resume inside the tap event for iOS Safari's audio policy.
    this.context = new AudioContext();
    await this.context.resume();
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: {
        channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false,
      } });
      await this.context.audioWorklet.addModule(`${import.meta.env.BASE_URL}capture-worklet.js`);
      this.node = new AudioWorkletNode(this.context, 'hum-capture');
      this.node.port.onmessage = ({ data }) => {
        if (data === 'flushed') { this.finishFlush?.(); return; }
        const chunk = data as Float32Array;
        const remaining = Math.max(0, MAX_SECONDS * this.context!.sampleRate - this.sampleCount);
        if (remaining) {
          const samples = chunk.subarray(0, remaining);
          this.chunks.push(samples);
          this.sampleCount += samples.length;
        }
      };
      this.source = this.context.createMediaStreamSource(this.stream);
      this.analyser = this.context.createAnalyser();
      this.analyser.fftSize = 512;
      this.source.connect(this.analyser);
      this.source.connect(this.node);
      const mute = this.context.createGain();
      mute.gain.value = 0;
      this.node.connect(mute).connect(this.context.destination);
      const samples = new Float32Array(this.analyser.fftSize);
      const meter = () => {
        this.analyser!.getFloatTimeDomainData(samples);
        const rms = Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length);
        onLevel(Math.min(1, rms * 6));
        this.frame = requestAnimationFrame(meter);
      };
      meter();
    } catch (error) {
      await this.release();
      throw error;
    }
  }

  stop(): Promise<AudioBuffer> {
    if (this.stopping) return this.stopping;
    this.stopping = this.finish();
    return this.stopping;
  }

  private async finish(): Promise<AudioBuffer> {
    cancelAnimationFrame(this.frame);
    this.stream?.getTracks().forEach(track => track.stop());
    if (!this.context || !this.node) throw new Error('録音が開始されていません。');
    try {
      await new Promise<void>(resolve => {
        const timeout = window.setTimeout(resolve, 250);
        this.finishFlush = () => { clearTimeout(timeout); resolve(); };
        this.node!.port.postMessage('flush');
      });
      if (this.sampleCount < this.context.sampleRate * 0.3) throw new Error('録音が短すぎます。1秒以上、鼻歌を歌ってください。');
      const buffer = this.context.createBuffer(1, this.sampleCount, this.context.sampleRate);
      let offset = 0;
      for (const chunk of this.chunks) {
        buffer.getChannelData(0).set(chunk, offset);
        offset += chunk.length;
      }
      return buffer;
    } finally { await this.release(); }
  }

  private async release() {
    cancelAnimationFrame(this.frame);
    this.stream?.getTracks().forEach(track => track.stop());
    this.source?.disconnect();
    this.node?.disconnect();
    this.node?.port.close();
    if (this.context && this.context.state !== 'closed') await this.context.close();
  }
}

export async function resample(buffer: AudioBuffer, rate = 22050): Promise<Float32Array> {
  if (buffer.duration > MAX_SECONDS + 0.1) throw new Error('30秒以内の音声を選んでください。');
  const context = new OfflineAudioContext(1, Math.ceil(buffer.duration * rate), rate);
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(context.destination);
  source.start();
  const rendered = await context.startRendering();
  return rendered.getChannelData(0).slice();
}

export async function decodeFile(file: File): Promise<AudioBuffer> {
  if (file.size > 20 * 1024 * 1024) throw new Error('20MB以内の音声ファイルを選んでください。');
  if (typeof AudioContext === 'undefined') throw new Error('このブラウザでは音声を読み込めません。iPhoneのSafariなど、Web Audioに対応したブラウザで開いてください。');
  const context = new AudioContext();
  try {
    return await context.decodeAudioData(await file.arrayBuffer());
  } catch { throw new Error('音声を読み込めませんでした。Safariで再生できるM4A・MP3・WAVなどを選んでください。'); }
  finally { await context.close(); }
}

export function toWav(buffer: AudioBuffer): Blob {
  const length = buffer.length;
  const bytes = new ArrayBuffer(44 + length * 2);
  const view = new DataView(bytes);
  const write = (offset: number, value: string) => [...value].forEach((v, i) => view.setUint8(offset + i, v.charCodeAt(0)));
  write(0, 'RIFF'); view.setUint32(4, 36 + length * 2, true);
  write(8, 'WAVE'); write(12, 'fmt '); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, buffer.sampleRate, true); view.setUint32(28, buffer.sampleRate * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  write(36, 'data'); view.setUint32(40, length * 2, true);
  const samples = buffer.getChannelData(0);
  samples.forEach((sample, index) => view.setInt16(44 + index * 2, Math.max(-1, Math.min(1, sample)) * (sample < 0 ? 32768 : 32767), true));
  return new Blob([bytes], { type: 'audio/wav' });
}
