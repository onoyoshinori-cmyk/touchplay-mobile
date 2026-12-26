import { GyroSensor } from '../core/gyro-sensor.ts';
import type { Config } from './catalog.ts';
import { HandInput, type Sample } from './input.ts';

// One session per source. Late permission grants are immediately released.
export class Devices {
  private stream?: MediaStream;
  private worker?: Worker;
  private audio?: AudioContext;
  private gyro = new GyroSensor();
  private raf = 0;
  private timeout = 0;
  private stopped = false;
  private hands = new HandInput();
  video?: HTMLVideoElement;
  inference = 0;
  private times: number[] = [];
  get fps() {
    const t = this.times;
    return t.length > 1 ? ((t.length - 1) * 1000) / (t[t.length - 1] - t[0]) : 0;
  }
  constructor(
    private config: Config,
    private emit: (s: Sample | null) => void,
    private fault: (msg: string) => void,
  ) {}
  private guard(ms: number, message: string) {
    clearTimeout(this.timeout);
    this.timeout = window.setTimeout(() => this.fail(message), ms);
  }
  private fail(msg: string) {
    if (this.stopped) return;
    this.stop();
    this.fault(msg);
  }
  stop() {
    this.stopped = true;
    cancelAnimationFrame(this.raf);
    clearTimeout(this.timeout);
    this.stream?.getTracks().forEach((t) => t.stop());
    if (this.video) this.video.srcObject = null;
    this.worker?.terminate();
    this.gyro.stopListening();
    void this.audio?.close().catch(() => {});
  }
  async start() {
    try {
      if (!isSecureContext) return this.fail('この入力には、端末が信頼する HTTPS が必要です。');
      const { source, id } = this.config;
      this.guard(30000, '接続を確認できません。許可と端末の状態を確認してください。');
      if (source === 'tilt') {
        const permission = await this.gyro.requestPermission();
        if (this.stopped) {
          this.gyro.stopListening();
          return;
        }
        if (permission !== 'granted') return this.fail('傾きの許可と端末の対応を確認してください。');
        if (!(await this.gyro.waitForStableZero()))
          return this.fail('傾き信号がありません。端末を静止させて再試行してください。');
        if (this.stopped) return;
        this.gyro.subscribe((r) => {
          if (this.stopped) return;
          this.guard(5000, '傾き信号が止まりました。');
          this.emit({ kind: 'sensor', points: [], at: r.atMs, value: r.deltaDegX });
        });
        this.emit({ kind: 'sensor', points: [], at: performance.now(), value: 0 });
        this.guard(5000, '傾き信号がありません。');
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) return this.fail('このブラウザでは入力機器を使えません。');
      const mic = source === 'mic';
      if (mic) {
        this.audio = new AudioContext();
        void this.audio.resume().catch(() => this.fail('マイクの解析を開始できません。'));
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: mic,
        video: mic ? false : { facingMode: { ideal: 'user' }, width: { ideal: 640 }, height: { ideal: 480 } },
      });
      if (this.stopped) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      this.stream = stream;
      stream.getTracks().forEach((t) => (t.onended = () => this.fail('入力機器が切断されました。')));
      if (mic) {
        const context = this.audio!;
        const meter = context.createAnalyser();
        meter.fftSize = 2048;
        context.createMediaStreamSource(stream).connect(meter);
        const samples = new Float32Array(meter.fftSize);
        const read = () => {
          if (this.stopped) return;
          this.raf = requestAnimationFrame(read);
          if (context.state !== 'running') return;
          clearTimeout(this.timeout);
          meter.getFloatTimeDomainData(samples);
          const rms = Math.sqrt(samples.reduce((s, v) => s + v * v, 0) / samples.length);
          this.emit({ at: performance.now(), points: [], kind: 'sensor', value: rms });
        };
        read();
        return;
      }
      const video = (this.video = document.createElement('video'));
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      await video.play();
      if (this.stopped) return;
      const worker = (this.worker = new Worker(new URL('vision/worker.js', document.baseURI)));
      worker.onerror = () => this.fail('認識機能を読み込めません。再試行してください。');
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 480;
      const ctx = canvas.getContext('2d')!;
      let busy = false,
        last = -Infinity,
        lastTime = -1;
      const frame = async (at: number) => {
        if (this.stopped) return;
        this.raf = requestAnimationFrame(frame);
        if (busy || at - last < 65 || lastTime === video.currentTime || video.readyState < 2) return;
        lastTime = video.currentTime;
        last = at;
        busy = true;
        try {
          const w = video.videoWidth,
            h = video.videoHeight,
            size = Math.min(w, h);
          ctx.drawImage(video, (w - size) / 2, (h - size) / 2, size, size, 0, 0, 480, 480);
          const bitmap = await createImageBitmap(canvas);
          if (this.stopped) {
            bitmap.close();
            return;
          }
          worker.postMessage({ bitmap, at }, [bitmap]);
        } catch {
          this.fail('映像を取得できません。カメラを再接続してください。');
        }
      };
      worker.onmessage = ({ data }) => {
        if (this.stopped) return;
        if (data.error) return this.fail('モデルを読み込めないか、認識に失敗しました。');
        this.guard(6000, '映像の更新が止まりました。再接続してください。');
        if (data.ready) {
          this.raf = requestAnimationFrame(frame);
          return;
        }
        busy = false;
        this.inference = data.ms;
        this.times = this.times.filter((t) => data.at - t < 3000);
        this.times.push(data.at);
        if (performance.now() - data.at > 300) {
          this.hands = new HandInput();
          this.emit(null);
          return;
        }
        const s =
          id === 'I-3'
            ? Number.isFinite(data.jaw)
              ? { at: data.at, points: [], kind: 'frame' as const, value: data.jaw }
              : null
            : this.hands.read(id, data.hands, data.at);
        if (!s) this.hands = new HandInput();
        this.emit(s);
      };
      worker.postMessage({ face: id === 'I-3' });
    } catch (e) {
      const name = (e as Error).name;
      this.fail(
        name === 'NotAllowedError'
          ? '利用が許可されていません。ブラウザのサイト設定を確認してください。'
          : name === 'NotFoundError'
            ? '入力機器が見つかりません。'
            : '接続できません。他のアプリの使用状況を確認してください。',
      );
    }
  }
}
