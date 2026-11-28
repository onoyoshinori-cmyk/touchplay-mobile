import type { Handedness } from '../../core/settings.ts';
import type { TouchPoint } from '../../core/touch-tracker.ts';
import { clampToSafeArea, DEFAULT_SAFE_MARGINS } from '../../core/touch-tracker.ts';

export type TwoHandMode = 'simultaneous' | 'relay';

export interface TwoHandRoundRecord {
  round: number;
  mode: TwoHandMode;
  durationMs: number;
  regrabCount: number;
}

export interface TwoHandState {
  phase: 'idle' | 'playing' | 'complete';
  mode: TwoHandMode;
  round: number;
  totalRounds: number;
  relayStep: 'first' | 'second';
  relayPassed: boolean;
  ball: { x: number; y: number; radius: number };
  relayZone: { x: number; y: number; radius: number };
  goal: { x: number; y: number; radius: number };
  leftPinchCount: number;
  rightPinchCount: number;
  leftReady: boolean;
  rightReady: boolean;
  carrying: boolean;
  holdProgress: number;
  guidance: string;
  records: readonly TwoHandRoundRecord[];
}

export interface TwoHandStepResult {
  sound?: 'grab' | 'ready' | 'score' | 'complete';
  roundCleared?: boolean;
  allCleared?: boolean;
}

export class TwoHandGoalEngine {
  readonly totalRounds = 3;
  private width = 360;
  private height = 540;
  private mode: TwoHandMode = 'simultaneous';
  private handedness: Handedness = 'right';
  private phase: 'idle' | 'playing' | 'complete' = 'idle';
  private round = 1;

  private ball = { x: 180, y: 400, radius: 28 };
  private relayZone = { x: 180, y: 270, radius: 52 };
  private goal = { x: 180, y: 120, radius: 58 };

  private leftIds: number[] = [];
  private rightIds: number[] = [];
  private relayIds: number[] = [];
  private relayStep: 'first' | 'second' = 'first';
  private waitingHandSwitch = false;
  private holdSinceMs: number | null = null;
  private roundStartedAtMs = 0;
  private regrabCount = 0;
  private records: TwoHandRoundRecord[] = [];
  private latestPoints: readonly TouchPoint[] = [];

  constructor(width = 360, height = 540, mode: TwoHandMode = 'simultaneous', handedness: Handedness = 'right') {
    this.width = Math.max(240, width);
    this.height = Math.max(280, height);
    this.mode = mode;
    this.handedness = handedness;
    this.setupRound(1, 0);
  }

  setMode(mode: TwoHandMode, nowMs = 0): void {
    this.mode = mode;
    if (this.phase === 'playing') {
      this.setupRound(this.round, nowMs);
    } else {
      this.layoutRound(this.round);
    }
  }

  setHandedness(handedness: Handedness): void {
    this.handedness = handedness;
  }

  resize(width: number, height: number): void {
    const oldW = this.width;
    const oldH = this.height;
    this.width = Math.max(240, width);
    this.height = Math.max(280, height);
    const sx = this.width / oldW;
    const sy = this.height / oldH;
    const b = clampToSafeArea(this.ball.x * sx, this.ball.y * sy, this.width, this.height, this.ball.radius, DEFAULT_SAFE_MARGINS);
    this.ball.x = b.x;
    this.ball.y = b.y;
    this.layoutTargets(this.round);
  }

  start(nowMs = 0): void {
    this.phase = 'playing';
    this.records = [];
    this.setupRound(1, nowMs);
  }

  private layoutTargets(round: number): void {
    const usableW = this.width - DEFAULT_SAFE_MARGINS.left - DEFAULT_SAFE_MARGINS.right;
    const usableH = this.height - DEFAULT_SAFE_MARGINS.top - DEFAULT_SAFE_MARGINS.bottom;
    const cx = DEFAULT_SAFE_MARGINS.left + usableW * 0.5;
    const goalOffsets = [0, -usableW * 0.2, usableW * 0.2];
    const gx = cx + goalOffsets[(round - 1) % goalOffsets.length];
    const gy = DEFAULT_SAFE_MARGINS.top + usableH * 0.18;
    const gClamped = clampToSafeArea(gx, gy, this.width, this.height, this.goal.radius, DEFAULT_SAFE_MARGINS);
    this.goal.x = gClamped.x;
    this.goal.y = gClamped.y;

    const rx = this.mode === 'relay' ? cx : cx;
    const ry = DEFAULT_SAFE_MARGINS.top + usableH * 0.48;
    this.relayZone.x = rx;
    this.relayZone.y = ry;
  }

  private layoutRound(round: number): void {
    this.layoutTargets(round);
    const usableW = this.width - DEFAULT_SAFE_MARGINS.left - DEFAULT_SAFE_MARGINS.right;
    const usableH = this.height - DEFAULT_SAFE_MARGINS.top - DEFAULT_SAFE_MARGINS.bottom;
    const startX =
      this.mode === 'relay'
        ? DEFAULT_SAFE_MARGINS.left + usableW * (this.handedness === 'right' ? 0.22 : 0.78)
        : DEFAULT_SAFE_MARGINS.left + usableW * 0.5;
    const startY = DEFAULT_SAFE_MARGINS.top + usableH * 0.76;
    const b = clampToSafeArea(startX, startY, this.width, this.height, this.ball.radius, DEFAULT_SAFE_MARGINS);
    this.ball.x = b.x;
    this.ball.y = b.y;

    if (this.mode === 'relay') {
      const gx = DEFAULT_SAFE_MARGINS.left + usableW * (this.handedness === 'right' ? 0.78 : 0.22);
      const gy = DEFAULT_SAFE_MARGINS.top + usableH * 0.22;
      const gClamped = clampToSafeArea(gx, gy, this.width, this.height, this.goal.radius, DEFAULT_SAFE_MARGINS);
      this.goal.x = gClamped.x;
      this.goal.y = gClamped.y;
    }
  }

  private setupRound(round: number, nowMs: number): void {
    this.round = round;
    this.leftIds = [];
    this.rightIds = [];
    this.relayIds = [];
    this.relayStep = 'first';
    this.waitingHandSwitch = false;
    this.holdSinceMs = null;
    this.roundStartedAtMs = nowMs;
    this.regrabCount = 0;
    this.layoutRound(round);
  }

  private findClosestPair(candidates: readonly TouchPoint[], targetX: number, targetY: number, maxRadius: number): number[] {
    const near = candidates
      .filter((p) => Math.hypot(p.x - targetX, p.y - targetY) <= maxRadius)
      .sort((a, b) => Math.hypot(a.x - targetX, a.y - targetY) - Math.hypot(b.x - targetX, b.y - targetY));
    if (near.length < 2) return [];
    const span = Math.hypot(near[0].x - near[1].x, near[0].y - near[1].y);
    if (span > 155) return [];
    return [near[0].id, near[1].id];
  }

  onPointersChange(points: readonly TouchPoint[], nowMs: number): TwoHandStepResult {
    this.latestPoints = points;
    if (this.phase !== 'playing') return {};

    if (this.mode === 'simultaneous') {
      const wasCarrying = this.leftIds.length === 2 && this.rightIds.length === 2;
      this.leftIds = this.leftIds.filter((id) => points.some((p) => p.id === id));
      this.rightIds = this.rightIds.filter((id) => points.some((p) => p.id === id));

      const handleOffset = Math.min(72, this.width * 0.18);
      if (this.leftIds.length < 2) {
        const leftCandidates = points.filter((p) => !this.rightIds.includes(p.id) && p.x <= this.ball.x + 28);
        const pair = this.findClosestPair(leftCandidates, this.ball.x - handleOffset, this.ball.y, 130);
        if (pair.length === 2) this.leftIds = pair;
      }
      if (this.rightIds.length < 2) {
        const rightCandidates = points.filter((p) => !this.leftIds.includes(p.id) && p.x >= this.ball.x - 28);
        const pair = this.findClosestPair(rightCandidates, this.ball.x + handleOffset, this.ball.y, 130);
        if (pair.length === 2) this.rightIds = pair;
      }

      const nowCarrying = this.leftIds.length === 2 && this.rightIds.length === 2;
      if (wasCarrying && !nowCarrying) {
        this.regrabCount += 1;
        this.holdSinceMs = null;
      }

      if (nowCarrying) {
        const lp0 = points.find((p) => p.id === this.leftIds[0])!;
        const lp1 = points.find((p) => p.id === this.leftIds[1])!;
        const rp0 = points.find((p) => p.id === this.rightIds[0])!;
        const rp1 = points.find((p) => p.id === this.rightIds[1])!;
        const leftMid = { x: (lp0.x + lp1.x) / 2, y: (lp0.y + lp1.y) / 2 };
        const rightMid = { x: (rp0.x + rp1.x) / 2, y: (rp0.y + rp1.y) / 2 };
        const center = clampToSafeArea(
          (leftMid.x + rightMid.x) / 2,
          (leftMid.y + rightMid.y) / 2,
          this.width,
          this.height,
          this.ball.radius,
          DEFAULT_SAFE_MARGINS,
        );
        this.ball.x = center.x;
        this.ball.y = center.y;

        if (!wasCarrying) {
          return { sound: 'grab' };
        }
      }

      if (this.isGoalMet()) {
        this.holdSinceMs ??= nowMs;
      } else {
        this.holdSinceMs = null;
      }
      return {};
    }

    // Relay mode: 2-finger pinch per hand sequentially
    if (this.waitingHandSwitch) {
      if (points.length === 0) {
        this.waitingHandSwitch = false;
      } else {
        return {};
      }
    }

    const wasCarrying = this.relayIds.length === 2;
    this.relayIds = this.relayIds.filter((id) => points.some((p) => p.id === id));
    if (this.relayIds.length < 2) {
      const pair = this.findClosestPair(points, this.ball.x, this.ball.y, 115);
      if (pair.length === 2) {
        this.relayIds = pair;
      }
    }
    const nowCarrying = this.relayIds.length === 2;
    if (wasCarrying && !nowCarrying) {
      this.regrabCount += 1;
      this.holdSinceMs = null;
    }

    if (nowCarrying) {
      const p0 = points.find((p) => p.id === this.relayIds[0])!;
      const p1 = points.find((p) => p.id === this.relayIds[1])!;
      const next = clampToSafeArea(
        (p0.x + p1.x) / 2,
        (p0.y + p1.y) / 2,
        this.width,
        this.height,
        this.ball.radius,
        DEFAULT_SAFE_MARGINS,
      );
      this.ball.x = next.x;
      this.ball.y = next.y;
      if (!wasCarrying) return { sound: 'grab' };
    }

    if (this.isGoalMet()) {
      this.holdSinceMs ??= nowMs;
    } else {
      this.holdSinceMs = null;
    }
    return {};
  }

  private isGoalMet(): boolean {
    if (this.mode === 'simultaneous') {
      if (this.leftIds.length < 2 || this.rightIds.length < 2) return false;
      return Math.hypot(this.ball.x - this.goal.x, this.ball.y - this.goal.y) <= this.goal.radius + 10;
    }
    if (this.relayIds.length < 2) return false;
    if (this.relayStep === 'first') {
      return Math.hypot(this.ball.x - this.relayZone.x, this.ball.y - this.relayZone.y) <= this.relayZone.radius + 10;
    }
    return Math.hypot(this.ball.x - this.goal.x, this.ball.y - this.goal.y) <= this.goal.radius + 10;
  }

  tick(nowMs: number): TwoHandStepResult {
    if (this.phase !== 'playing') return {};
    if (!this.isGoalMet()) {
      this.holdSinceMs = null;
      return {};
    }
    this.holdSinceMs ??= nowMs;
    if (nowMs - this.holdSinceMs < 140) return {};

    this.holdSinceMs = null;
    if (this.mode === 'relay' && this.relayStep === 'first') {
      this.relayStep = 'second';
      this.relayIds = [];
      this.waitingHandSwitch = true;
      return { sound: 'ready' };
    }

    this.records.push({
      round: this.round,
      mode: this.mode,
      durationMs: Math.max(0, Math.round(nowMs - this.roundStartedAtMs)),
      regrabCount: this.regrabCount,
    });
    if (this.round >= this.totalRounds) {
      this.phase = 'complete';
      return { sound: 'complete', roundCleared: true, allCleared: true };
    }
    this.setupRound(this.round + 1, nowMs);
    return { sound: 'score', roundCleared: true, allCleared: false };
  }

  getState(nowMs = performance.now()): TwoHandState {
    const leftReady = this.leftIds.length === 2;
    const rightReady = this.rightIds.length === 2;
    const carrying = this.mode === 'simultaneous' ? leftReady && rightReady : this.relayIds.length === 2;
    const holdProgress =
      this.phase === 'playing' && this.holdSinceMs !== null
        ? Math.max(0, Math.min(1, (nowMs - this.holdSinceMs) / 140))
        : 0;

    let guidance = '';
    if (this.mode === 'simultaneous') {
      if (!leftReady && !rightReady) {
        guidance = '左右それぞれの「2本ゆび」で ボールのわきをつまもう';
      } else if (!leftReady) {
        guidance = '右手OK！ 左手も 親指と人差し指の2本でつまもう';
      } else if (!rightReady) {
        guidance = '左手OK！ 右手も 親指と人差し指の2本でつまもう';
      } else {
        guidance = 'そのまま 両手をいっしょに動かして ゴール〇へ運ぼう！';
      }
    } else {
      if (this.waitingHandSwitch) {
        guidance = 'ナイスパス！ 一度ゆびをはなして 反対の手にかえよう';
      } else if (this.relayStep === 'first') {
        guidance = carrying
          ? 'そのまま 真ん中のパスまるへ 運ぼう'
          : '1つめの手の「2本ゆび」で ボールをつまもう';
      } else {
        guidance = carrying
          ? 'そのまま ゴールの〇へ 運ぼう！'
          : '反対の手の「2本ゆび」で ボールをつまもう';
      }
    }

    const leftPinchCount =
      this.mode === 'simultaneous'
        ? this.leftIds.length
        : this.relayStep === 'first'
          ? this.relayIds.length
          : 0;
    const rightPinchCount =
      this.mode === 'simultaneous'
        ? this.rightIds.length
        : this.relayStep === 'second'
          ? this.relayIds.length
          : 0;

    return {
      phase: this.phase,
      mode: this.mode,
      round: this.round,
      totalRounds: this.totalRounds,
      relayStep: this.relayStep,
      relayPassed: this.relayStep === 'second',
      ball: { ...this.ball },
      relayZone: { ...this.relayZone },
      goal: { ...this.goal },
      leftPinchCount: Math.max(leftPinchCount, this.latestPoints.filter((p) => p.x < this.ball.x).length > 0 && !leftReady ? 1 : leftPinchCount),
      rightPinchCount: Math.max(rightPinchCount, this.latestPoints.filter((p) => p.x >= this.ball.x).length > 0 && !rightReady ? 1 : rightPinchCount),
      leftReady,
      rightReady,
      carrying,
      holdProgress,
      guidance,
      records: this.records,
    };
  }
}
