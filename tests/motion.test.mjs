import test from 'node:test';
import assert from 'node:assert/strict';
import { Trial, summarize, wave, left, right, middle } from '../.test-dist/motion/engine.js';
import { HandInput, pt as p } from '../.test-dist/motion/input.js';
import { tasks } from '../.test-dist/motion/catalog.js';
import { TouchTracker } from '../.test-dist/core/touch-tracker.js';
import { SwipeMatchEngine } from '../.test-dist/games/swipe-match/engine.js';

test('immutable snapshots, final position and capture loss', () => {
  const el = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 300, height: 300 }),
  });
  const events = [];
  const tracker = new TouchTracker(el, (e) => events.push(e));
  for (const [type, x] of [
    ['pointerdown', 60],
    ['pointermove', 120],
    ['pointerup', 150],
    ['lostpointercapture', 0],
    ['pointerdown', 60],
    ['lostpointercapture', 0],
  ]) {
    el.dispatchEvent(
      Object.assign(new Event(type), { pointerId: 1, pointerType: 'touch', clientX: x, clientY: 80 }),
    );
  }
  assert.deepEqual(
    events.map((e) => e.kind),
    ['down', 'move', 'up', 'down', 'cancel'],
  );
  assert.equal(events[0].points[0].x, 60);
  assert.equal(events[2].changed.x, 150);
  assert.equal(events[2].points.length, 0);
  tracker.destroy();
});
test('canceled swipe cannot finish by settling in target', () => {
  const g = new SwipeMatchEngine();
  g.start(0);
  const { ball, target } = g.getState();
  g.onPointerDown(1, ball.x, ball.y, 1);
  g.onPointerMove(1, target.x, target.y, 10);
  g.onPointerCancel(1);
  g.tick(20, 10);
  g.tick(2000, 1980);
  assert.equal(g.getState().round, 1);
});
const sample = (at, points = [], kind = 'move', extra = {}) => ({ at, points, kind, ...extra });
const pair = (x, d) => [p(x, 0.5 - d), p(x, 0.5 + d)];
const feed = (t, ...rows) => {
  for (const row of rows) t.feed(row);
  return t.result;
};
const trial = (id, source = 'touch', level = 0) => new Trial({ id, source, level }, 0);
const transport = [sample(10, pair(0.24, 0.2)), sample(80, pair(0.24, 0.12)), sample(500, pair(0.76, 0.12))];
test('A-2 requires both explicit lifts. A dropout, capture loss or replacement never scores', () => {
  const up = sample(510, pair(0.76, 0.12), 'up', { remaining: 1 });
  const final = sample(570, [p(0.76, 0.62)], 'up', { remaining: 0 });
  assert.equal(feed(trial('A-2'), ...transport, up, final).outcome, 'hit');
  for (const event of [sample(540, [], 'cancel'), sample(541, [middle], 'move'), { ...final, at: 631 }]) {
    assert.equal(feed(trial('A-2'), ...transport, up, event, final).outcome, 'cancel');
  }
});
test('camera A-2 requires observed opening, stable pinch and reopening. Stale samples cannot score', () => {
  const camera = (at, x, ratio) => sample(at, pair(x, 0.05), 'frame', { ratio });
  const frames = [
    camera(0, 0.24, 0.8),
    camera(80, 0.24, 0.7),
    camera(160, 0.24, 0.3),
    camera(240, 0.24, 0.3),
    camera(320, 0.48, 0.3),
    camera(400, 0.76, 0.32),
    camera(480, 0.76, 0.8),
  ];
  const a = trial('A-2', 'camera');
  feed(a, ...frames, frames.at(-1));
  assert.equal(a.result, null);
  assert.equal(feed(a, camera(560, 0.76, 0.8)).outcome, 'hit');
  assert.equal(feed(trial('A-2', 'camera'), ...frames, camera(850, 0.76, 0.8)).outcome, 'cancel');
  assert.equal(feed(trial('A-2', 'camera'), ...frames.slice(2), camera(560, 0.76, 0.8)), null);
});
test('camera mirror and hand identity are independent of array order', () => {
  const h = (x) => Array.from({ length: 21 }, (_, i) => p(x, i === 9 ? 0.3 : 0.5));
  const input = new HandInput();
  const a = input.read('H-2', [h(0.2), h(0.8)], 0);
  assert.deepEqual(a.points, input.read('H-2', [h(0.8), h(0.2)], 100).points);
  assert.equal(input.read('H-2', [h(0.49), h(0.51)], 200), null);
  assert.equal(new HandInput().read('G-2', [h(0.2)], 0).points[0].x, 0.8);
});
test('5 valid trials, no credit or penalty for lost tracking, median of successful times', () => {
  const rows = [1000, 1200, 1800, 2000, 5000, 100].map((ms, i) => ({
    ms,
    outcome: i < 4 ? 'hit' : i === 4 ? 'miss' : 'cancel',
  }));
  assert.deepEqual(summarize(rows), {
    hits: 4,
    count: 5,
    score: 80,
    medianMs: 1500,
    totalMs: 11000,
    cancels: 1,
  });
  assert.equal(summarize([rows.at(-1)]).score, null);
});
test('difficulty changes the hold threshold; static camera frames are not touch holds', () => {
  for (const l of [0, 1, 2]) {
    const t = trial('G-2', 'touch', l);
    feed(t, sample(0, [left]), sample(20, [right]), sample(320, [right], 'hold'));
    assert.equal(!!t.result, l === 0);
  }
  const cam = trial('G-2', 'camera');
  feed(cam, sample(0, [left]), sample(20, [right]));
  cam.tick(500);
  assert.equal(cam.result.outcome, 'cancel');
});
test('every exercise has a reachable success and a finite timeout', () => {
  const checked = new Set(['A-2', 'G-2']);
  function check(id, rows, source = tasks[id][1][0]) {
    const t = trial(id, source);
    assert.equal(feed(t, ...rows)?.outcome, 'hit', id + ' ' + JSON.stringify(t.result));
    checked.add(id);
  }
  const moves = (...ps) => ps.map((v, i) => sample(i * 150, Array.isArray(v) ? v : [v]));
  const tri = (r, a = 0) => [0, 2, 4].map((z) => p(0.5 + r * Math.cos(z + a), 0.5 + r * Math.sin(z + a)));
  check('A-1', moves(pair(0.5, 0.2), pair(0.5, 0.1)));
  check('A-3', moves(pair(0.5, 0.2), pair(0.5, 0.1)));
  check('B-1', moves(tri(0.2), tri(0.1), tri(0.1)));
  const b = (y) => [p(0.5, y), p(0.42, 0.34), p(0.58, 0.34)];
  check('B-2', moves(b(0.7), b(0.5), b(0.7)));
  check('B-3', moves(tri(0.2), tri(0.2, 0.6)));
  check(
    'B-4',
    Array.from({ length: 8 }, (_, i) => sample(i * 120, tri(0.05))),
  );
  const rods = [p(0.3, 0.7), p(0.7, 0.7)];
  const a = Math.acos(0.2 / 0.32);
  check(
    'C-1',
    [
      sample(0, [left, right], 'frame', { axes: [-1.5, -1.6] }),
      ...[100, 250, 450].map((at) => sample(at, rods, 'frame', { axes: [-a, a - Math.PI] })),
    ],
    'camera',
  );
  check('D-1', moves(left, left, left, right));
  const poses = (steps) =>
    steps.flatMap((fingers, i) => [0, 150].map((d) => sample(i * 300 + d, [middle], 'frame', { fingers })));
  check(
    'D-2',
    poses(['11111', '01111', '00111', '00011', '00001', '00000', '00001', '00011', '00111', '01111', '11111']),
  );
  check(
    'E-1',
    moves(
      ...Array.from({ length: 21 }, (_, i) => {
        const x = 0.15 + i * 0.035;
        return p(x, wave(x));
      }),
    ),
  );
  check('E-2', [
    ...moves(...[0.16, 0.33, 0.5, 0.67].map((x) => p(x, 0.5))),
    sample(500, [p(0.84, 0.5)], 'up'),
    ...[0.16, 0.33, 0.5, 0.67].map((y, i) => sample(600 + i * 100, [p(0.5, y)])),
    sample(1100, [p(0.5, 0.84)], 'up'),
  ]);
  const sensor = (at, value) => sample(at, [], 'sensor', { value });
  check('F-1', [sensor(0, 9), sensor(100, 0)]);
  check('F-2', [sensor(0, 9), sample(100, [p(0.76, 0.75)], 'down')]);
  check('G-1', moves(left, right, left));
  check('G-3', [sample(0, [middle], 'down')]);
  check(
    'H-1',
    moves(...Array.from({ length: 25 }, (_, i) => tri(0.3, (i * Math.PI) / 12)[0]), p(0.8, 0.5), p(0.8, 0.5)),
  );
  const flat = [left, right];
  check('H-2', moves([left, p(0.8, 0.2)], flat, flat, flat));
  const parallel = [p(0.2, 0.38), p(0.8, 0.28)];
  check('H-3', moves([p(0.36, 0.41), p(0.64, 0.31)], parallel, parallel, parallel));
  check('H-4', [sample(0, [left], 'down'), sample(10, [left], 'up'), sample(100, [right], 'down')]);
  const supported = [left, p(0.76, 0.27)];
  check('H-5', moves([left, p(0.76, 0.75)], supported, supported, supported));
  check('H-6', moves(left, right));
  const tilted = [p(0.4, 0.6), p(0.6, 0.4)];
  check('I-1', [sample(0, tilted), sample(10, tilted, 'up'), sample(50, [tilted[1]], 'up', { remaining: 0 })]);
  check('I-2', poses(['00000', '01100', '11111']));
  check('I-3', [sensor(0, 0), sensor(100, 0.6), sensor(250, 0.6), sensor(400, 0.6)]);
  check('I-4', [sensor(0, 0), sensor(1200, 0.06)]);
  assert.equal(checked.size, 27);
  for (const id of Object.keys(tasks)) {
    const t = trial(id);
    t.tick(20000);
    assert.equal(t.result.outcome, 'miss');
  }
});
test('C-1 four contacts require two rotations and translation; parallel alone is insufficient', () => {
  const pose = (x, y, a) => [
    p(x - 0.09 * Math.cos(a), y - 0.09 * Math.sin(a)),
    p(x + 0.09 * Math.cos(a), y + 0.09 * Math.sin(a)),
  ];
  const initial = [...pose(0.2, 0.6, -1.5), ...pose(0.8, 0.6, -1.5)];
  const a = Math.acos(0.2 / 0.32);
  const aligned = [...pose(0.3, 0.7, -a), ...pose(0.7, 0.7, a - Math.PI)];
  const t = trial('C-1', 'four');
  feed(t, sample(0, initial), sample(500, initial));
  assert.equal(t.result, null);
  assert.equal(feed(t, sample(600, aligned), sample(920, aligned)).outcome, 'hit');
  const second = trial('C-1', 'four');
  assert.equal(
    feed(second, sample(0, initial), sample(100, aligned), sample(210, aligned, 'up')).outcome,
    'cancel',
  );
});
test('C-1 staged touch requires explicit lift between position and angle stages', () => {
  const t = trial('C-1');
  const aligned = [p(0.49, 0.45), p(0.51, 0.45)];
  const handles = [p(0.3, 0.7), p(0.7, 0.7)];
  feed(
    t,
    sample(0, [left, right]),
    sample(100, handles),
    sample(120, handles, 'up', { remaining: 1 }),
    sample(160, [handles[1]], 'up', { remaining: 0 }),
  );
  assert.equal(t.phase, 2);
  assert.equal(
    feed(t, sample(300, [p(0.3, 0.4), p(0.7, 0.4)]), sample(400, aligned), sample(750, aligned)).outcome,
    'hit',
  );
});
