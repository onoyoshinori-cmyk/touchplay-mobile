import type { Difficulty, Handedness } from '../../core/settings.ts';
import { clampToSafeArea, DEFAULT_SAFE_MARGINS } from '../../core/touch-tracker.ts';

export interface Vec2 {
  x: number;
  y: number;
}

export interface SwipeStepResult {
  sound?: 'grab' | 'score' | 'complete';
  roundCleared?: boolean;
  allCleared?: boolean;
}

export interface SwipeRoundRecord {
  round: number;
  durationMs: number;
  regrabCount: number;
}

export interface SwipeMatchState {
  phase: 'idle' | 'playing' | 'complete';
  round: number;
  totalRounds: number;
  ball: Vec2 & { radius: number; color: string };
  target: Vec2 & { radius: number };
  holding: boolean;
  insideTarget: boolean;
  holdProgress: number; // 0..1
  records: readonly SwipeRoundRecord[];
}

const BALL_COLORS = ['#ff6b6b', '#4d96ff', '#ffb703', '#2ec4b6', '#9b5de5'] as const;

export class SwipeMatchEngine {
  readonly totalRounds = 5;
  private width = 360;
  private height = 560;
  private difficulty: Difficulty = 'gentle';
  private handedness: Handedness = 'right';
  private phase: 'idle' | 'playing' | 'complete' = 'idle';
  private round = 1;
  private ballX = 100;
  private ballY = 420;
  private targetX = 240;
  private targetY = 140;
  private targetBaseX = 240;
  private targetBaseY = 140;
  private targetPhase = 0;
  private activePointerId: number | null = null;
  private grabOffset: Vec2 = { x: 0, y: 0 };
  private insideSinceMs: number | null = null;
  private holdProgress = 0;
  private roundStartedAtMs = 0;
  private regrabCount = 0;
  private records: SwipeRoundRecord[] = [];

  constructor(width = 360, height = 560, difficulty: Difficulty = 'gentle', handedness: Handedness = 'right') {
    this.width = Math.max(240, width);
    this.height = Math.max(280, height);
    this.difficulty = difficulty;
    this.handedness = handedness;
    this.setupRound(1, 0);
  }

  private getConfig() {
    if (this.difficulty === 'gentle') {
      return { ballRadius: 34, targetRadius: 54, settleHoldMs: 180, hitSlop: 20, moving: false };
    }
    if (this.difficulty === 'normal') {
      return { ballRadius: 30, targetRadius: 43, settleHoldMs: 260, hitSlop: 16, moving: false };
    }
    return { ballRadius: 27, targetRadius: 38, settleHoldMs: 320, hitSlop: 14, moving: true };
  }

  setConfig(difficulty: Difficulty, handedness: Handedness): void {
    this.difficulty = difficulty;
    this.handedness = handedness;
  }

  resize(width: number, height: number): void {
    const oldW = this.width;
    const oldH = this.height;
    this.width = Math.max(240, width);
    this.height = Math.max(280, height);
    const sx = this.width / oldW;
    const sy = this.height / oldH;
    const { ballRadius, targetRadius } = this.getConfig();
    const b = clampToSafeArea(this.ballX * sx, this.ballY * sy, this.width, this.height, ballRadius, DEFAULT_SAFE_MARGINS);
    const t = clampToSafeArea(
      this.targetBaseX * sx,
      this.targetBaseY * sy,
      this.width,
      this.height,
      targetRadius,
      DEFAULT_SAFE_MARGINS,
    );
    this.ballX = b.x;
    this.ballY = b.y;
    this.targetBaseX = t.x;
    this.targetBaseY = t.y;
    this.targetX = t.x;
    this.targetY = t.y;
  }

  start(nowMs = 0): void {
    this.phase = 'playing';
    this.records = [];
    this.setupRound(1, nowMs);
  }

  private setupRound(round: number, nowMs: number): void {
    this.round = round;
    this.activePointerId = null;
    this.insideSinceMs = null;
    this.holdProgress = 0;
    this.regrabCount = 0;
    this.roundStartedAtMs = nowMs;
    this.targetPhase = (round - 1) * 1.1;

    const { ballRadius, targetRadius } = this.getConfig();
    const usableW = this.width - DEFAULT_SAFE_MARGINS.left - DEFAULT_SAFE_MARGINS.right;
    const usableH = this.height - DEFAULT_SAFE_MARGINS.top - DEFAULT_SAFE_MARGINS.bottom;
    const leftX = DEFAULT_SAFE_MARGINS.left + usableW * 0.24;
    const centerX = DEFAULT_SAFE_MARGINS.left + usableW * 0.5;
    const rightX = DEFAULT_SAFE_MARGINS.left + usableW * 0.76;
    const bottomY = DEFAULT_SAFE_MARGINS.top + usableH * 0.76;
    const topY = DEFAULT_SAFE_MARGINS.top + usableH * 0.22;
    const midY = DEFAULT_SAFE_MARGINS.top + usableH * 0.48;

    const layouts: readonly [Vec2, Vec2][] =
      this.handedness === 'right'
        ? [
            [{ x: centerX, y: bottomY }, { x: centerX, y: topY }],
            [{ x: rightX, y: bottomY }, { x: leftX, y: topY }],
            [{ x: leftX, y: bottomY }, { x: rightX, y: topY }],
            [{ x: leftX, y: midY + 45 }, { x: rightX, y: topY + 20 }],
            [{ x: rightX, y: bottomY - 15 }, { x: centerX, y: topY + 10 }],
          ]
        : [
            [{ x: centerX, y: bottomY }, { x: centerX, y: topY }],
            [{ x: leftX, y: bottomY }, { x: rightX, y: topY }],
            [{ x: rightX, y: bottomY }, { x: leftX, y: topY }],
            [{ x: rightX, y: midY + 45 }, { x: leftX, y: topY + 20 }],
            [{ x: leftX, y: bottomY - 15 }, { x: centerX, y: topY + 10 }],
          ];

    const [rawBall, rawTarget] = layouts[(round - 1) % layouts.length];
    const b = clampToSafeArea(rawBall.x, rawBall.y, this.width, this.height, ballRadius, DEFAULT_SAFE_MARGINS);
    const t = clampToSafeArea(rawTarget.x, rawTarget.y, this.width, this.height, targetRadius, DEFAULT_SAFE_MARGINS);
    this.ballX = b.x;
    this.ballY = b.y;
    this.targetBaseX = t.x;
    this.targetBaseY = t.y;
    this.targetX = t.x;
    this.targetY = t.y;
  }

  private isInsideTarget(): boolean {
    const { ballRadius, targetRadius } = this.getConfig();
    const dist = Math.hypot(this.ballX - this.targetX, this.ballY - this.targetY);
    return dist <= Math.max(12, targetRadius - ballRadius * 0.25);
  }

  onPointerDown(pointerId: number, x: number, y: number, nowMs: number): SwipeStepResult {
    if (this.phase !== 'playing' || this.activePointerId !== null) return {};
    const { ballRadius, hitSlop } = this.getConfig();
    const dist = Math.hypot(x - this.ballX, y - this.ballY);
    if (dist > ballRadius + hitSlop) return {};

    this.activePointerId = pointerId;
    this.grabOffset = { x: this.ballX - x, y: this.ballY - y };
    if (this.isInsideTarget()) {
      this.insideSinceMs ??= nowMs;
    }
    return { sound: 'grab' };
  }

  onPointerMove(pointerId: number, x: number, y: number, nowMs: number): SwipeStepResult {
    if (this.phase !== 'playing' || this.activePointerId !== pointerId) return {};
    const { ballRadius } = this.getConfig();
    const clamped = clampToSafeArea(
      x + this.grabOffset.x,
      y + this.grabOffset.y,
      this.width,
      this.height,
      ballRadius,
      DEFAULT_SAFE_MARGINS,
    );
    this.ballX = clamped.x;
    this.ballY = clamped.y;

    if (this.isInsideTarget()) {
      this.insideSinceMs ??= nowMs;
    } else {
      this.insideSinceMs = null;
      this.holdProgress = 0;
    }
    return {};
  }

  onPointerCancel(pointerId: number): void {
    if (this.activePointerId !== pointerId) return;
    this.activePointerId = null;
    this.insideSinceMs = null;
    this.holdProgress = 0;
  }

  onPointerUp(pointerId: number, nowMs: number): SwipeStepResult {
    if (this.phase !== 'playing' || this.activePointerId !== pointerId) return {};
    this.activePointerId = null;

    if (this.isInsideTarget()) {
      return this.completeRound(nowMs);
    }
    this.insideSinceMs = null;
    this.holdProgress = 0;
    this.regrabCount += 1;
    return {};
  }

  tick(nowMs: number, dtMs: number): SwipeStepResult {
    if (this.phase !== 'playing') return {};
    const { moving, settleHoldMs, targetRadius } = this.getConfig();

    if (moving) {
      this.targetPhase += (dtMs / 1000) * 1.45;
      const amp = Math.min(54, this.width * 0.16);
      const nextX = this.targetBaseX + Math.sin(this.targetPhase) * amp;
      const clamped = clampToSafeArea(nextX, this.targetBaseY, this.width, this.height, targetRadius, DEFAULT_SAFE_MARGINS);
      this.targetX = clamped.x;
      this.targetY = clamped.y;
    }

    if (this.activePointerId !== null && this.isInsideTarget()) {
      this.insideSinceMs ??= nowMs;
      const held = Math.max(0, nowMs - this.insideSinceMs);
      this.holdProgress = Math.min(1, held / settleHoldMs);
      if (held >= settleHoldMs) {
        return this.completeRound(nowMs);
      }
    } else {
      this.insideSinceMs = null;
      this.holdProgress = 0;
    }
    return {};
  }

  private completeRound(nowMs: number): SwipeStepResult {
    this.records.push({
      round: this.round,
      durationMs: Math.max(0, Math.round(nowMs - this.roundStartedAtMs)),
      regrabCount: this.regrabCount,
    });
    this.activePointerId = null;
    this.insideSinceMs = null;
    this.holdProgress = 0;

    if (this.round >= this.totalRounds) {
      this.phase = 'complete';
      return { sound: 'complete', roundCleared: true, allCleared: true };
    }
    this.setupRound(this.round + 1, nowMs);
    return { sound: 'score', roundCleared: true, allCleared: false };
  }

  getState(): SwipeMatchState {
    const { ballRadius, targetRadius } = this.getConfig();
    return {
      phase: this.phase,
      round: this.round,
      totalRounds: this.totalRounds,
      ball: {
        x: this.ballX,
        y: this.ballY,
        radius: ballRadius,
        color: BALL_COLORS[(this.round - 1) % BALL_COLORS.length],
      },
      target: {
        x: this.targetX,
        y: this.targetY,
        radius: targetRadius,
      },
      holding: this.activePointerId !== null,
      insideTarget: this.isInsideTarget(),
      holdProgress: this.holdProgress,
      records: this.records,
    };
  }
}
