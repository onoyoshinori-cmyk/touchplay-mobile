import { Trial, left, right, middle, tip, wave } from './engine.ts';
import { pt, type Point } from './input.ts';

const blue = '#3557d8',
  green = '#047d65',
  ink = '#172955',
  coral = '#c53759';
export function draw(canvas: HTMLCanvasElement, t: Trial, at: number, video?: HTMLVideoElement) {
  const size = Math.round(canvas.clientWidth * Math.min(devicePixelRatio, 2));
  if (!size) return;
  if (canvas.width !== size) canvas.width = canvas.height = size;
  const c = canvas.getContext('2d')!;
  c.setTransform(size / 400, 0, 0, size / 400, 0, 0);
  c.clearRect(0, 0, 400, 400);
  if (video && video.readyState >= 2) {
    const w = video.videoWidth,
      h = video.videoHeight,
      d = Math.min(w, h);
    c.save();
    c.translate(400, 0);
    c.scale(-1, 1);
    c.globalAlpha = 0.32;
    c.drawImage(video, (w - d) / 2, (h - d) / 2, d, d, 0, 0, 400, 400);
    c.restore();
  }
  c.lineCap = 'round';
  c.lineJoin = 'round';
  function line(ps: Point[], color: string, width = 4, dash = false) {
    c.beginPath();
    ps.forEach((p) => c.lineTo(p.x * 400, p.y * 400));
    c.strokeStyle = color;
    c.lineWidth = width;
    c.setLineDash(dash ? [5, 10] : []);
    c.stroke();
    c.setLineDash([]);
  }
  function circle(p: Point, r: number, fill: string, stroke = 'transparent', width = 2) {
    c.beginPath();
    c.arc(p.x * 400, p.y * 400, r * 400, 0, Math.PI * 2);
    c.fillStyle = fill;
    c.fill();
    c.lineWidth = width;
    c.strokeStyle = stroke;
    c.stroke();
  }
  function label(p: Point, text: string, color = ink, font = 16) {
    c.font = 'bold ' + font + 'px system-ui';
    c.fillStyle = color;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(text, p.x * 400, p.y * 400, 368);
  }
  function mark(p: Point, color: string, word: string, r = t.radius) {
    circle(p, r, color + '1c', color, 3);
    circle(p, 0.018, color);
    if (word) label(pt(p.x, p.y > 0.72 ? p.y - r - 0.055 : p.y + r + 0.055), word, color);
  }
  const id = t.id,
    goal = t.target(at),
    start = t.startPoint;
  if (['A-2', 'G-2', 'G-1', 'D-1', 'H-6', 'H-4'].includes(id)) {
    line([start, goal], '#8494c3', 3, true);
    const k = goal.x > start.x ? 1 : -1;
    line([pt(0.5 - 0.02 * k, 0.476), pt(0.5 + 0.008 * k, 0.5), pt(0.5 - 0.02 * k, 0.524)], ink, 4);
    mark(start, blue, id === 'H-4' || id === 'G-1' ? '次はここ' : id === 'A-2' ? 'つまむ' : 'ここから');
    mark(goal, green, id === 'G-2' ? '止める' : id === 'A-2' ? '放す' : '');
  } else if (id === 'E-1' || id === 'E-2') {
    const path =
      id === 'E-1'
        ? Array.from({ length: 81 }, (_, i) => {
            const x = 0.15 + (i * 0.7) / 80;
            return pt(x, wave(x));
          })
        : [start, goal];
    line(path, '#3557d81c', t.radius * 0.72 * 800);
    line(path, ink, 3, true);
    mark(start, blue, '', 0.047);
    mark(goal, green, '', 0.047);
  } else if (id === 'H-1') {
    circle(middle, 0.3, 'transparent', '#3557d824', t.radius * 800);
    circle(middle, 0.3, 'transparent', blue, 3);
    label(middle, t.hint || '一周', ink, 20);
  } else if (id === 'C-1' || id === 'H-3') {
    t.rods.forEach((p, i) => {
      const q = tip(p, t.axes[i]),
        color = i ? coral : blue;
      line([p, q], color, 10);
      circle(p, 0.052, 'white', color, 5);
      circle(q, 0.036, i ? color : 'white', color, 4);
    });
  } else if (id === 'H-2' || id === 'H-5') {
    line([pt(0.1, 0.5), pt(0.9, 0.5)], ink, 2, true);
    if (id === 'H-2') {
      mark(left, blue, '左');
      mark(right, green, '右');
    } else {
      mark(left, blue, '支える');
      mark(pt(0.76, 0.74), blue, 'ここから');
      mark(goal, green, '運ぶ');
    }
  } else if (id === 'A-1' || id === 'A-3' || id === 'G-3' || id === 'I-1') {
    mark(goal, id === 'A-1' ? blue : green, id === 'G-3' ? 'タッチ' : id === 'I-1' ? '斜めに放す' : 'はさむ');
    if (id === 'I-1') {
      line([pt(0.34, 0.66), pt(0.66, 0.34)], green, 6);
      line([tip(goal, t.angleGuide + Math.PI), tip(goal, t.angleGuide)], blue, 4);
    }
    if (id === 'A-1')
      for (const x of [0.24, 0.76]) {
        circle(pt(x, 0.5), 0.05, 'white', blue);
        label(pt(x, 0.5), x < 0.5 ? '→' : '←', blue, 22);
      }
  } else if (id.startsWith('B')) {
    const points = [pt(0.5, 0.7), pt(0.38, 0.34), pt(0.62, 0.34)];
    points.forEach((p, i) => {
      line([p, middle], '#8292bf', 3, true);
      circle(p, 0.064, 'white', blue);
      label(p, String(i + 1), blue, 19);
    });
    label(pt(0.5, 0.16), id === 'B-3' ? '3点を回す' : '3本の指先', ink, 20);
  } else if (id.startsWith('F')) {
    label(pt(0.5, 0.35), t.hint || '左右に傾ける', ink, 21);
    if (id === 'F-2') mark(goal, green, 'タッチ');
  } else {
    label(
      middle,
      t.hint ||
        (
          { 'I-3': '口を閉じる', 'I-4': '静かに待つ', 'I-2': 'グー', 'D-2': '手を開く' } as Record<
            string,
            string
          >
        )[id],
      ink,
      24,
    );
  }
  if (t.points.length === 2 && id !== 'C-1') line(t.points, '#223c85', 2, true);
  t.points.forEach((p, i) => circle(p, 0.031, i ? coral : blue, 'white', 3));
  if (t.cursor) circle(t.cursor, t.grabbed ? 0.048 : 0.022, t.grabbed ? '#ffcc57' : ink, 'white', 3);
  if (t.result) {
    const color = t.result.outcome === 'hit' ? green : ink;
    c.fillStyle = color;
    c.beginPath();
    c.roundRect(30, 24, 340, 46, 23);
    c.fill();
    label(pt(0.5, 47 / 400), t.result.reason, 'white', 17);
  }
}
