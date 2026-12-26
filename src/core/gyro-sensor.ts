export type GyroPermissionState = 'idle' | 'granted' | 'denied' | 'unsupported';

export interface GyroReading {
  rawBeta: number;
  rawGamma: number;
  tiltX: number; // normalized [-1, 1] after calibration + deadzone
  tiltY: number; // normalized [-1, 1] after calibration + deadzone
  deltaDegX: number;
  deltaDegY: number;
  atMs: number;
}

interface OrientationSample {
  beta: number;
  gamma: number;
  atMs: number;
}

type OrientationEventCtorWithPermission = typeof DeviceOrientationEvent & {
  requestPermission?: () => Promise<'granted' | 'denied'>;
};

export class GyroSensor {
  permission: GyroPermissionState = 'idle';
  private listening = false;
  private zeroBeta = 0;
  private zeroGamma = 0;
  private calibrated = false;
  private smoothX = 0;
  private smoothY = 0;
  private recent: OrientationSample[] = [];
  private listeners = new Set<(reading: GyroReading) => void>();
  private maxAngleDeg = 22;
  private deadzoneDeg = 2.2;

  private handler = (ev: DeviceOrientationEvent) => {
    if (ev.beta === null || ev.gamma === null) return;
    const now = performance.now();
    const { xDeg, yDeg } = this.orientToScreen(ev.beta, ev.gamma);

    this.recent.push({ beta: yDeg, gamma: xDeg, atMs: now });
    const cutoff = now - 500;
    while (this.recent.length > 0 && this.recent[0].atMs < cutoff) {
      this.recent.shift();
    }

    if (!this.calibrated) {
      return;
    }

    const rawDeltaX = xDeg - this.zeroGamma;
    const rawDeltaY = yDeg - this.zeroBeta;

    // Low-pass filter to dampen hand tremor.
    this.smoothX = this.smoothX * 0.72 + rawDeltaX * 0.28;
    this.smoothY = this.smoothY * 0.72 + rawDeltaY * 0.28;

    const applyDeadzone = (deg: number) => {
      if (Math.abs(deg) <= this.deadzoneDeg) return 0;
      const effective = deg > 0 ? deg - this.deadzoneDeg : deg + this.deadzoneDeg;
      return Math.max(-1, Math.min(1, effective / (this.maxAngleDeg - this.deadzoneDeg)));
    };

    const reading: GyroReading = {
      rawBeta: yDeg,
      rawGamma: xDeg,
      tiltX: applyDeadzone(this.smoothX),
      tiltY: applyDeadzone(this.smoothY),
      deltaDegX: this.smoothX,
      deltaDegY: this.smoothY,
      atMs: now,
    };
    for (const cb of this.listeners) cb(reading);
  };

  private orientToScreen(beta: number, gamma: number): { xDeg: number; yDeg: number } {
    const angle = window.screen.orientation?.angle ?? window.orientation ?? 0;
    if (angle === 90) return { xDeg: beta, yDeg: -gamma };
    if (angle === 270 || angle === -90) return { xDeg: -beta, yDeg: gamma };
    if (angle === 180) return { xDeg: -gamma, yDeg: -beta };
    return { xDeg: gamma, yDeg: beta };
  }

  isSecureContextAvailable(): boolean {
    return window.isSecureContext && typeof window.DeviceOrientationEvent !== 'undefined';
  }

  async requestPermission(): Promise<GyroPermissionState> {
    if (!this.isSecureContextAvailable()) {
      this.permission = 'unsupported';
      return this.permission;
    }
    const ctor = window.DeviceOrientationEvent as OrientationEventCtorWithPermission;
    if (typeof ctor.requestPermission === 'function') {
      try {
        const res = await ctor.requestPermission();
        this.permission = res === 'granted' ? 'granted' : 'denied';
      } catch {
        this.permission = 'denied';
      }
    } else {
      this.permission = 'granted';
    }
    if (this.permission === 'granted') {
      this.startListening();
    }
    return this.permission;
  }

  startListening(): void {
    if (this.listening) return;
    window.addEventListener('deviceorientation', this.handler);
    this.listening = true;
  }

  stopListening(): void {
    if (!this.listening) return;
    window.removeEventListener('deviceorientation', this.handler);
    this.listening = false;
    this.recent = [];
    this.calibrated = false;
  }

  /**
   * Waits until live sensor samples arrive and stay reasonably steady for ~400ms,
   * then sets the average angle as the zero point. Returns false on timeout (e.g. non-HTTPS/desktop).
   */
  async waitForStableZero(timeoutMs = 2600): Promise<boolean> {
    this.calibrated = false;
    this.recent = [];
    this.startListening();
    const start = performance.now();

    return new Promise((resolve) => {
      const check = () => {
        const now = performance.now();
        if (now - start > timeoutMs) {
          resolve(false);
          return;
        }
        // Some browsers emit a reading only when the device moves.
        if (this.recent.length > 0 && now - this.recent[0].atMs >= 320) {
          const betas = this.recent.map((s) => s.beta);
          const gammas = this.recent.map((s) => s.gamma);
          const spanB = Math.max(...betas) - Math.min(...betas);
          const spanG = Math.max(...gammas) - Math.min(...gammas);
          if (spanB < 4.5 && spanG < 4.5) {
            this.zeroBeta = betas.reduce((a, b) => a + b, 0) / betas.length;
            this.zeroGamma = gammas.reduce((a, b) => a + b, 0) / gammas.length;
            this.smoothX = 0;
            this.smoothY = 0;
            this.calibrated = true;
            resolve(true);
            return;
          }
        }
        setTimeout(check, 60);
      };
      check();
    });
  }

  recalibrateNow(): boolean {
    if (this.recent.length === 0) return false;
    const latest = this.recent[this.recent.length - 1];
    this.zeroBeta = latest.beta;
    this.zeroGamma = latest.gamma;
    this.smoothX = 0;
    this.smoothY = 0;
    this.calibrated = true;
    return true;
  }

  subscribe(cb: (reading: GyroReading) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
}
