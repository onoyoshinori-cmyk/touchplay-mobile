export type SoundKind = 'tap' | 'grab' | 'ready' | 'score' | 'complete' | 'countdown' | 'go' | 'bump';

export class MobileAudio {
  private context: AudioContext | null = null;
  private gain: GainNode | null = null;
  private active = new Set<AudioScheduledSourceNode>();
  volume = 0.45;
  muted = false;

  async unlock(): Promise<boolean> {
    try {
      const AudioCtor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return false;
      this.context ??= new AudioCtor();
      if (!this.gain) {
        this.gain = this.context.createGain();
        this.gain.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') {
        await this.context.resume();
      }
      this.syncGain();
      return this.context.state === 'running';
    } catch {
      return false;
    }
  }

  setOutput(volume: number, muted: boolean): void {
    this.volume = Math.max(0, Math.min(1, volume));
    this.muted = muted;
    this.syncGain();
  }

  private syncGain(): void {
    if (!this.gain || !this.context) return;
    const level = this.muted ? 0 : this.volume * 0.28;
    this.gain.gain.setValueAtTime(level, this.context.currentTime);
  }

  play(kind: SoundKind): void {
    if (this.muted || !this.context || !this.gain || this.context.state !== 'running') return;
    const ctx = this.context;
    const master = this.gain;
    const origin = ctx.currentTime;

    const note = (
      freq: number,
      offset: number,
      duration: number,
      level: number,
      type: OscillatorType = 'sine',
      endFreq?: number,
    ) => {
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      const at = origin + offset;
      osc.type = type;
      osc.frequency.setValueAtTime(freq, at);
      if (endFreq !== undefined) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), at + duration);
      }
      env.gain.setValueAtTime(0, at);
      env.gain.linearRampToValueAtTime(level, at + 0.012);
      env.gain.exponentialRampToValueAtTime(0.001, at + duration);
      osc.connect(env);
      env.connect(master);
      osc.start(at);
      osc.stop(at + duration + 0.02);
      this.active.add(osc);
      osc.onended = () => {
        osc.disconnect();
        env.disconnect();
        this.active.delete(osc);
      };
    };

    if (kind === 'tap') {
      note(520, 0, 0.08, 0.45, 'triangle');
    } else if (kind === 'grab') {
      note(420, 0, 0.09, 0.4, 'sine', 560);
    } else if (kind === 'ready') {
      note(587.33, 0, 0.14, 0.45, 'triangle');
      note(783.99, 0.08, 0.16, 0.45, 'triangle');
    } else if (kind === 'countdown') {
      note(440, 0, 0.12, 0.45, 'triangle');
    } else if (kind === 'go') {
      note(880, 0, 0.36, 0.55, 'triangle');
      note(1318.5, 0.04, 0.32, 0.25, 'sine');
    } else if (kind === 'bump') {
      note(190, 0, 0.09, 0.35, 'sine', 120);
    } else if (kind === 'score') {
      note(659.25, 0, 0.18, 0.55, 'triangle');
      note(880, 0.09, 0.24, 0.6, 'triangle');
    } else if (kind === 'complete') {
      const melody: readonly [number, number, number][] = [
        [523.25, 0, 0.16],
        [523.25, 0.2, 0.16],
        [783.99, 0.4, 0.26],
        [659.25, 0.72, 0.2],
        [783.99, 0.96, 0.22],
        [1046.5, 1.24, 0.95],
      ];
      for (const [hz, at, dur] of melody) {
        note(hz, at, dur, 0.58, 'triangle');
        note(hz * 2, at, dur, 0.15, 'sine');
      }
      for (const hz of [261.63, 523.25, 659.25, 783.99]) {
        note(hz, 1.24, 1.0, 0.18, 'triangle');
      }
    }
  }

  stop(): void {
    for (const src of this.active) {
      try {
        src.stop();
      } catch {
        // Ignore already stopped sources.
      }
    }
    this.active.clear();
  }
}
