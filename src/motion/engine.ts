import type { Config } from './catalog.ts';
import { angle, center, delta, dist, pt, type Point, type Sample } from './input.ts';

export const version = 'motion-1';
export const limit = 20000;
export const middle = pt(0.5, 0.5),
  left = pt(0.24, 0.5),
  right = pt(0.76, 0.5);
export const wave = (x: number) => 0.5 - 0.15 * Math.sin(((x - 0.15) * Math.PI * 2) / 0.7);
export const tip = (base: Point, a: number) => pt(base.x + 0.32 * Math.cos(a), base.y + 0.32 * Math.sin(a));
export type Result = { outcome: 'hit' | 'miss' | 'cancel'; ms: number; reason: string };
export function summarize(rows: Result[]) {
  const valid = rows.filter((r) => r.outcome !== 'cancel');
  const wins = valid.filter((r) => r.outcome === 'hit');
  const times = wins.map((r) => r.ms).sort((a, b) => a - b);
  const mid = Math.floor(times.length / 2);
  return {
    count: valid.length,
    hits: wins.length,
    cancels: rows.length - valid.length,
    score: valid.length ? Math.round((100 * wins.length) / valid.length) : null,
    totalMs: valid.reduce((s, r) => s + r.ms, 0),
    medianMs: times.length ? (times[mid] + times[times.length - 1 - mid]) / 2 : null,
  };
}

// One measured attempt. All timestamps come from the caller, including stillness and expiry.
export class Trial {
  result: Result | null = null;
  points: Point[] = [];
  cursor?: Point;
  progress = 0;
  hint = '';
  rods = [pt(0.2, 0.68), pt(0.8, 0.58)];
  axes = [-1.15, -2.15];
  phase = 0;
  grabbed = false;
  private since: number | null = null;
  private last = -Infinity;
  private origin: Point[] = [];
  private reference?: Point;
  private previous?: Point;
  private prevAt = 0;
  private rotation = 0;
  private firstUp?: { at: number; p: Point; angle: number };
  private closedAt?: number;
  private closePoint?: Point;
  private openedAt?: number;
  private opening?: { at: number; p: Point; angle: number };
  private ready = false;
  private noise = 0;
  private samples = 0;
  private lastSensor = -Infinity;
  private lastTilt = 0;
  private targetAngle = 0;
  private pairs?: number[][];
  private turned = [false, false];
  private shifted = [false, false];
  constructor(
    readonly config: Config,
    readonly start: number,
  ) {}
  get l() {
    return this.config.level;
  }
  get radius() {
    return [0.15, 0.115, 0.085][this.l];
  }
  get hold() {
    return [300, 500, 750][this.l];
  }
  get cam() {
    return this.config.source === 'camera';
  }
  get id() {
    return this.config.id;
  }
  get condition() {
    const radius = '的の半径 ' + Math.round(100 * this.radius) + '%';
    const hold = '静止 ' + this.hold / 1000 + '秒';
    switch (this.id) {
      case 'A-1':
      case 'A-2':
      case 'A-3':
        return radius + (this.cam ? '' : ' · 幅を' + [20, 30, 40][this.l] + '%縮める');
      case 'B-1':
        return '3点の半径を各' + [17, 26, 35][this.l] + '%縮める';
      case 'B-2':
        return '間隔を' + [28, 39, 50][this.l] + '%縮めて戻す';
      case 'B-3':
        return '回転 ' + [25, 45, 65][this.l] + '°';
      case 'B-4':
        return '保持 ' + (this.hold + 400) / 1000 + '秒';
      case 'C-1':
        return '先端の距離 ' + [10, 7.5, 5][this.l] + '%以内 · ' + hold;
      case 'H-3':
        return '角度差 約' + [20, 14, 9][this.l] + '°以内 · ' + hold;
      case 'D-2':
      case 'I-2':
        return '各姿勢を ' + [0.12, 0.22, 0.32][this.l] + '秒保持';
      case 'E-1':
      case 'E-2':
        return '線からのずれ ' + Math.round(this.radius * 72) + '%以内';
      case 'F-1':
      case 'F-2':
        return '傾き ' + [7, 11, 15][this.l] + '°以上';
      case 'G-1':
        return this.l + 1 + '往復';
      case 'G-3':
        return radius + ' · 速度 ' + ['低', '中', '高'][this.l];
      case 'H-1':
      case 'H-2':
      case 'I-3':
        return hold;
      case 'H-4':
        return '左右 ' + (this.l + 1) + 'セット';
      case 'H-6':
        return '右向きに毎秒 ' + [65, 100, 150][this.l] + '%以上';
      case 'I-1':
        return '右上がり45° · ' + radius;
      case 'I-4':
        return '音量のしきい値 ' + ['低', '中', '高'][this.l];
      default:
        return radius + ' · ' + hold;
    }
  }
  get angleGuide() {
    return this.targetAngle;
  }
  get startPoint() {
    switch (this.id) {
      case 'E-1':
        return pt(0.15, 0.5);
      case 'E-2':
        return this.phase ? pt(0.5, 0.16) : pt(0.16, 0.5);
      case 'G-1':
      case 'H-4':
        return this.phase % 2 ? right : left;
      case 'A-1':
        return middle;
      default:
        return left;
    }
  }
  target(at: number) {
    switch (this.id) {
      case 'A-1':
      case 'I-1':
        return middle;
      case 'A-3':
      case 'G-3':
        return pt(0.5 + 0.28 * Math.sin((at - this.start) * (0.001 + this.l * 0.00045)), 0.5);
      case 'H-5':
        return pt(0.76, 0.27);
      case 'F-2':
        return pt(0.76, 0.75);
      case 'E-1':
        return pt(0.85, 0.5);
      case 'E-2':
        return this.phase ? pt(0.5, 0.84) : pt(0.84, 0.5);
      case 'G-1':
      case 'H-4':
        return this.phase % 2 ? left : right;
      default:
        return right;
    }
  }
  private finish(at: number, outcome: Result['outcome'], reason: string) {
    this.result ??= { outcome, reason, ms: Math.max(0, Math.round(at - this.start)) };
  }
  cancel(at: number, reason = '入力が途切れました') {
    this.finish(at, 'cancel', reason);
  }
  private hit(at: number) {
    this.finish(at, 'hit', 'できました');
  }
  private miss(at: number, reason = '途中で離れました') {
    this.finish(at, 'miss', reason);
  }
  tick(at: number) {
    if (this.result) return;
    if (this.cam && at - (this.last === -Infinity ? this.start : this.last) > 300)
      return this.cancel(at, '映像の更新が止まりました');
    if (this.firstUp && at - this.firstUp.at > 120) return this.cancel(at, '片方の指が離れました');
    if (at - this.start >= limit) this.miss(this.start + limit, '時間切れ');
  }
  private held(ok: boolean, at: number, ms = this.hold) {
    if (!ok) {
      this.since = null;
      this.progress = 0;
      return false;
    }
    this.since ??= at;
    this.progress = ms === 0 ? 1 : Math.min(1, (at - this.since) / ms);
    return this.progress >= 1;
  }
  private stable(p: Point, at: number) {
    if (!this.reference || dist(this.reference, p) > 0.035) {
      this.reference = p;
      this.since = null;
    }
    if (this.held(true, at)) this.hit(at);
  }
  feed(s: Sample) {
    const { at, points: ps, kind } = s;
    if (this.result || at < this.start || at < this.last || (this.cam && at === this.last)) return;
    if (kind === 'cancel') return this.cancel(at);
    this.tick(at);
    if (this.result) return;
    this.last = at;
    this.points = ps;
    if (ps.some((p) => !Number.isFinite(p.x + p.y) || p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1))
      return this.cancel(at, '操作範囲の外です');
    if (this.id.startsWith('F') || this.id === 'I-3' || this.id === 'I-4') return this.sensor(s);
    if (!ps.length) return;
    if (this.id.startsWith('A') || this.id === 'I-1') return this.pinch(s);
    if (this.id.startsWith('B')) return this.three(s);
    if (['C-1', 'H-2', 'H-3', 'H-5'].includes(this.id)) return this.dual(s);
    if (this.id === 'D-2' || this.id === 'I-2') return this.shape(s);
    if (this.id === 'E-2' || this.id === 'E-1') return this.trace(s);
    if (ps.length > 1) return this.cancel(at, '1点で操作してください');
    const p = ps[0],
      end = kind === 'up';
    this.cursor = p;
    const near = (goal: Point) => dist(p, goal) <= this.radius;
    switch (this.id) {
      case 'G-2':
        if (!this.phase && near(left)) {
          this.phase = 1;
          this.hint = '緑の中で止めます';
        }
        if (this.phase && near(right) && !end) this.stable(p, at);
        else {
          this.since = null;
          this.progress = 0;
        }
        break;
      case 'G-1':
        if (near(this.startPoint)) {
          this.phase++;
          this.hint = '往復 ' + Math.floor((this.phase - 1) / 2) + ' / ' + (this.l + 1);
          if (this.phase >= 3 + 2 * this.l) this.hit(at);
        }
        break;
      case 'G-3':
        if (this.cam) {
          if (this.held(near(this.target(at)), at, 140)) this.hit(at);
        } else if (kind === 'down') {
          if (near(this.target(at))) this.hit(at);
          else this.miss(at, '的の外です');
        }
        return;
      case 'H-4':
        if (this.cam ? this.ready : kind === 'down') {
          if (near(this.startPoint)) {
            this.ready = false;
            if (++this.phase >= 2 + 2 * this.l) this.hit(at);
            this.hint = (this.phase % 2 ? '右' : '左') + 'に触れます';
          } else if (!this.cam) this.miss(at, '反対側です');
        }
        if (!near(left) && !near(right)) this.ready = true;
        return;
      case 'H-1': {
        const a = angle(middle, p);
        if (Math.abs(dist(p, middle) - 0.3) > this.radius) {
          if (this.previous) this.miss(at, '円を外れました');
          return;
        }
        if (this.previous) {
          const step = delta(a - angle(middle, this.previous));
          if (Math.abs(step) > Math.PI / 2) return this.cancel(at, '動きが飛びました');
          this.rotation += step;
        }
        this.previous = p;
        this.hint = Math.round((Math.abs(this.rotation) * 180) / Math.PI) + '° / 360°';
        if (Math.abs(this.rotation) >= Math.PI * 1.94) {
          this.hint = '止めます';
          this.stable(p, at);
        } else {
          this.since = null;
          this.progress = 0;
        }
        break;
      }
      case 'D-1':
      case 'H-6': {
        if (!this.phase && this.held(near(left), at, this.id === 'D-1' ? this.hold : 0)) {
          this.phase = 1;
          this.hint = '右へ払います';
          this.previous = p;
          this.prevAt = at;
        }
        if (this.phase && this.previous) {
          if (p.x < 0.36) {
            this.previous = p;
            this.prevAt = at;
          } else if (near(right)) {
            const dt = at - this.prevAt;
            if (
              this.id === 'D-1' ||
              (dt > 0 && ((p.x - this.previous.x) * 1000) / dt >= [0.65, 1, 1.5][this.l])
            )
              this.hit(at);
            else this.miss(at, 'もう少し速く');
          }
        }
        break;
      }
    }
    if (end) this.miss(at);
  }
  private pinch(s: Sample) {
    const { points: ps, at, kind } = s;
    if (this.firstUp) {
      if (kind !== 'up' || s.remaining !== 0 || dist(ps[0], this.firstUp.p) > 0.24)
        return this.cancel(at, '2点が途切れました');
      return this.release(at, this.firstUp.p, this.firstUp.angle);
    }
    if (ps.length > 2) return this.cancel(at, '2点で操作してください');
    if (ps.length < 2) {
      if (kind === 'up') this.miss(at);
      return;
    }
    const p = center(ps),
      gap = dist(ps[0], ps[1]);
    const a = s.axes?.[0] ?? angle(ps[0], ps[1]);
    this.cursor = p;
    this.targetAngle = a;
    if (kind === 'up') {
      if (gap < 0.045) return this.cancel(at, '接点が近すぎます');
      if (!this.grabbed) return this.miss(at);
      if (gap > dist(this.origin[0], this.origin[1]) * 0.9 && this.id !== 'I-1')
        return this.cancel(at, '指の間隔を確認してください');
      this.firstUp = { at, p, angle: a };
      return;
    }
    if (this.cam) {
      if (s.ratio === undefined) return this.cancel(at);
      if (!this.ready) {
        if (s.ratio >= 0.64) {
          this.openedAt ??= at;
          this.ready = at - this.openedAt >= 60;
        } else this.openedAt = undefined;
        this.hint = '指を開きます';
        return;
      }
      if (this.grabbed) {
        if (s.ratio >= 0.64) {
          this.opening ??= { at, p, angle: a };
          if (at - this.opening.at >= 60) this.release(at, this.opening.p, this.opening.angle);
        } else this.opening = undefined;
        return;
      }
      if (s.ratio > 0.42) {
        this.closedAt = undefined;
        this.hint = '親指と人さし指を閉じます';
        return;
      }
      if (this.closedAt === undefined) {
        this.closedAt = at;
        this.closePoint = p;
      }
      if (at - this.closedAt < 60) return;
    } else {
      if (!this.origin.length) {
        if (gap < 0.16) {
          this.hint = '2点をもっと広げます';
          return;
        }
        this.origin = ps;
      }
      const initial = dist(this.origin[0], this.origin[1]);
      if (this.grabbed) {
        if (this.id !== 'I-1' && gap > initial * 0.9) this.miss(at, '運ぶ途中で開きました');
        return;
      }
      if (this.id !== 'I-1') {
        const shrink = 1 - gap / initial,
          goal = [0.2, 0.3, 0.4][this.l];
        this.progress = Math.max(0, Math.min(1, shrink / goal));
        this.hint = '2点を寄せます　' + Math.round(this.progress * 100) + '%';
        const base = center(this.origin);
        if (
          shrink < goal ||
          ps.some((v, i) => dist(v, base) > initial / 2 - 0.012 || dist(v, this.origin[i]) < 0.012)
        )
          return;
      }
    }
    if (this.id === 'I-1') {
      this.grabbed = true;
      this.hint = '緑の線に合わせて放します';
      return;
    }
    const target = this.id === 'A-3' ? this.target(this.closedAt ?? at) : this.startPoint;
    if (dist(this.closePoint ?? p, target) > this.radius) return this.miss(at, '中心が的の外です');
    if (this.id !== 'A-2') return this.hit(at);
    this.grabbed = true;
    this.hint = '緑まで運び、放します';
    this.progress = 0;
  }
  private release(at: number, p: Point, a: number) {
    this.cursor = p;
    if (dist(p, this.target(at)) > this.radius) return this.miss(at, '目標の外で放しました');
    if (this.id === 'I-1' && Math.abs(Math.sin(a + Math.PI / 4)) > [0.48, 0.32, 0.18][this.l])
      return this.miss(at, '角度が違います');
    this.hit(at);
  }

  private three({ points: ps, at, kind }: Sample) {
    if (kind === 'up') {
      if (ps.length === 3 && ps.some((p, i) => ps.some((q, j) => i !== j && dist(p, q) < 0.075)))
        return this.cancel(at, '接点が近すぎます');
      return this.miss(at);
    }
    if (ps.length > 3) return this.cancel(at, '3点で操作してください');
    if (ps.length < 3) return;
    const c = center(ps);
    const radii = ps.map((p) => dist(p, c));
    const mean = radii.reduce((a, b) => a + b) / 3;
    const span = dist(ps[0], center(ps.slice(1)));
    this.cursor = c;
    if (this.id === 'B-4') {
      if (this.held(mean < 0.08 && mean > 0.005, at, this.hold + 400)) this.hit(at);
      return;
    }
    if (!this.origin.length) {
      if (mean < 0.07 || (this.id === 'B-2' && span < 0.13)) {
        this.hint = '最初は広げます';
        return;
      }
      this.origin = ps;
    }
    const base = center(this.origin);
    const starts = this.origin.map((p) => dist(p, base));
    if (this.id === 'B-1') {
      if (
        this.held(
          radii.every((r, i) => r < starts[i] * [0.83, 0.74, 0.65][this.l]),
          at,
          120,
        )
      )
        this.hit(at);
    } else if (this.id === 'B-2') {
      const init = dist(this.origin[0], center(this.origin.slice(1)));
      const paired = dist(ps[1], ps[2]) < init * 0.75;
      if (!this.phase && paired && span < init * [0.72, 0.61, 0.5][this.l]) {
        this.phase = 1;
        this.hint = 'もう一度開きます';
      }
      if (this.phase && paired && span >= init * 0.9) this.hit(at);
    } else {
      const turns = ps.map((p, i) => delta(angle(c, p) - angle(base, this.origin[i])));
      const turn = turns.reduce((a, b) => a + b) / 3;
      this.hint = Math.round((Math.abs(turn) * 180) / Math.PI) + '° / ' + [25, 45, 65][this.l] + '°';
      if (
        Math.abs(turn) > ([25, 45, 65][this.l] * Math.PI) / 180 &&
        turns.every((t) => Math.abs(t - turn) < 0.5) &&
        radii.every((r, i) => Math.abs(r - starts[i]) < starts[i] * 0.6)
      )
        this.hit(at);
    }
  }
  private dual({ points, kind, at, axes, remaining }: Sample) {
    if (this.config.source === 'four') {
      if (kind === 'up' || points.length > 4) return this.cancel(at, '4点を保ってください');
      if (points.length < 4) {
        this.hint = '左右に2点ずつ置きます';
        return;
      }
      if (!this.pairs) {
        const order = [0, 1, 2, 3].sort((a, b) => points[a].x - points[b].x);
        this.pairs = [order.slice(0, 2), order.slice(2)].map((pair) =>
          pair.sort((a, b) => points[b].y - points[a].y),
        );
      }
      const sticks = this.pairs.map((pair) => pair.map((i) => points[i]));
      if (sticks.some(([a, b]) => dist(a, b) < 0.08)) return this.cancel(at, '指を少し離してください');
      axes = sticks.map(([a, b]) => angle(a, b));
      points = sticks.map(center);
      if (points[1].x - points[0].x < 0.15) return this.cancel(at, '左右が近すぎます');
    }
    if (points.length > 2) return this.cancel(at, '左右1点ずつ使います');
    if (points.length < 2) {
      if (kind === 'up' && this.id === 'C-1' && remaining === 0 && this.phase === 1) {
        this.phase = 2;
        this.hint = '左右の先端を回します';
      }
      return;
    }
    const ps = axes ? points : [...points].sort((a, b) => a.x - b.x);
    const [a, b] = ps;
    if (this.id === 'C-1' && this.config.source === 'touch' && this.phase < 2) {
      if (!this.origin.length) {
        if (ps.some((p, i) => dist(p, this.rods[i]) > 0.24)) {
          this.hint = '左右の根元から始めます';
          return;
        }
        this.origin = ps;
      }
      ps.forEach((p, i) => {
        if (dist(p, this.origin[i]) > 0.035) this.shifted[i] = true;
      });
      this.rods = ps;
      if (this.shifted.every(Boolean) && dist(a, b) < 0.64 && b.x - a.x > 0.3 && Math.abs(a.y - b.y) < 0.18) {
        this.phase = 1;
        this.hint = 'いったん両方離します';
      } else {
        this.phase = 0;
        this.hint = '両方の根元を動かし、高さを近づけます';
      }
      return;
    }
    if (kind === 'up') return this.miss(at);
    if (this.id === 'H-2') {
      const diff = Math.abs(a.y - b.y);
      if (diff > 0.18) {
        this.phase = 1;
        this.hint = '高さをそろえます';
      }
      if (this.held(!!this.phase && diff < this.radius * 0.6 && b.x - a.x > 0.2, at)) this.hit(at);
    } else if (this.id === 'H-5') {
      if (dist(a, left) < this.radius && b.y > 0.6) this.phase = 1;
      if (this.phase && dist(a, left) > this.radius) return this.miss(at, '支えが動きました');
      if (this.held(!!this.phase && dist(b, this.target(at)) < this.radius, at)) this.hit(at);
    } else {
      if (axes && this.id === 'C-1') this.rods = ps;
      const next = axes ?? ps.map((p, i) => angle(this.rods[i], p));
      if (!this.origin.length || !this.reference) {
        this.origin = ps;
        this.reference = pt(next[0], next[1]);
      }
      for (const i of [0, 1]) {
        if (dist(this.origin[i], ps[i]) > 0.035) this.shifted[i] = true;
        if (Math.abs(delta(next[i] - (i ? this.reference.y : this.reference.x))) > 0.16) this.turned[i] = true;
      }
      this.axes = next;
      const tips = this.rods.map((p, i) => tip(p, next[i]));
      const error = dist(tips[0], tips[1]);
      const parallel = Math.abs(Math.sin(next[0] - next[1]));
      const aligned =
        this.id === 'C-1'
          ? error < [0.1, 0.075, 0.05][this.l] && this.shifted.every(Boolean)
          : parallel < [0.35, 0.24, 0.15][this.l];
      this.hint = !this.turned.every(Boolean)
        ? '左右の両方を傾けます'
        : this.id === 'C-1'
          ? '棒の先を重ねます'
          : '平行にします';
      if (this.held(aligned && this.turned.every(Boolean), at)) this.hit(at);
    }
  }
  private trace({ points, kind, at, ratio }: Sample) {
    const p = center(points);
    this.cursor = p;
    let end = kind === 'up';
    if (this.cam && this.id === 'E-2') {
      if (ratio === undefined) return this.cancel(at);
      if (!this.grabbed) {
        if (ratio >= 0.64) this.ready = true;
        if (!this.ready || ratio > 0.42) return;
        this.grabbed = true;
      } else end = ratio >= 0.64;
    } else if (points.length !== 1) return this.cancel(at, '1点でなぞります');
    if (!this.previous) {
      if (dist(p, this.startPoint) > this.radius * 0.8) {
        if (!this.cam || this.grabbed) this.miss(at, '青から始めます');
        return;
      }
      this.previous = p;
    }
    const err = this.id === 'E-1' ? Math.abs(p.y - wave(p.x)) : Math.abs((this.phase ? p.x : p.y) - 0.5);
    if (err > this.radius * 0.72 || dist(this.previous, p) > 0.22) return this.miss(at, '線を外れました');
    this.previous = p;
    const goal = dist(p, this.target(at)) <= this.radius * 0.8;
    if (this.id === 'E-1' && goal) return this.hit(at);
    if (end) {
      if (!goal) return this.miss(at, '途中で離れました');
      if (this.phase) return this.hit(at);
      this.phase = 1;
      this.previous = undefined;
      this.grabbed = false;
      this.ready = false;
      this.hint = '上から下へ';
    }
  }
  private shape({ fingers, at }: Sample) {
    const sequence =
      this.id === 'I-2'
        ? ['0000', '1100', '1111']
        : ['11111', '01111', '00111', '00011', '00001', '00000', '00001', '00011', '00111', '01111', '11111'];
    const expected = sequence[this.phase];
    const actual = this.id === 'I-2' ? fingers?.slice(1) : fingers;
    this.hint =
      this.id === 'I-2'
        ? ['グー', 'チョキ', 'パー'][this.phase]
        : expected
            .split('')
            .map((c) => (c === '1' ? '開' : '閉'))
            .join('・') + '（親指から）';
    if (this.held(expected === actual, at, [120, 220, 320][this.l])) {
      this.since = null;
      if (++this.phase === sequence.length) this.hit(at);
    }
  }
  private sensor({ at, kind, points, value }: Sample) {
    if (this.id.startsWith('F')) {
      if (value !== undefined) {
        this.lastTilt = Math.abs(value);
        this.lastSensor = at;
      }
      const tilted = this.lastTilt >= [7, 11, 15][this.l];
      if (tilted) this.phase = 1;
      this.hint =
        this.lastTilt.toFixed(1) +
        '° / ' +
        [7, 11, 15][this.l] +
        '°' +
        (this.phase && this.id === 'F-1' ? '　戻します' : '');
      if (this.id === 'F-1' && this.phase && this.lastTilt <= 3) this.hit(at);
      if (this.id === 'F-2' && kind === 'down') {
        if (at - this.lastSensor > 500) return this.cancel(at, '傾き信号がありません');
        if (tilted && dist(points[0], this.target(at)) < this.radius) this.hit(at);
        else this.miss(at, '傾きと位置を確認してください');
      }
      return;
    }
    if (value === undefined) return;
    if (this.id === 'I-3') {
      if (value < 0.14) this.ready = true;
      this.hint = this.ready ? '口を開いて保ちます' : '口を閉じます';
      if (this.held(this.ready && value > [0.23, 0.34, 0.45][this.l], at)) this.hit(at);
    } else {
      if (at - this.start < 1000) {
        this.noise += value;
        this.samples++;
        this.hint = '静かにしてください';
        return;
      }
      const threshold = Math.max(0.012, (this.noise / Math.max(1, this.samples)) * 3) * [1, 1.5, 2][this.l];
      this.progress = Math.min(1, value / threshold);
      this.hint = '音を出します';
      if (value >= threshold) this.hit(at);
    }
  }
}
