const COLORS = ['#ffd151', '#ff7eae', '#7cf7cf', '#bba8ff', '#fff2b0', '#66d8ff'];
const DURATION = 3800;

interface PaperPiece {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  spin: number;
  size: number;
  color: string;
  delay: number;
  shape: number;
}

export function mountCelebration(host: HTMLElement, reducedMotionOverride = false) {
  const canvas = document.createElement('canvas');
  canvas.className = 'celebration-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.hidden = true;
  host.append(canvas);
  const ctx = canvas.getContext('2d')!;
  const mediaReduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  let rafId = 0;
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  let started = 0;
  let papers: PaperPiece[] = [];
  let overrideReduced = reducedMotionOverride;

  function stop(): void {
    cancelAnimationFrame(rafId);
    rafId = 0;
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
      timeoutId = undefined;
    }
    papers = [];
    canvas.hidden = true;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  function draw(elapsed: number, still: boolean): void {
    const rect = host.getBoundingClientRect();
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    const cw = Math.round(w * ratio);
    const ch = Math.round(h * ratio);
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const baseAlpha = still ? 1 : Math.min(1, (DURATION - elapsed) / 700);
    const scale = Math.min(w, h) / 420;

    for (const p of papers) {
      const t = elapsed / 1000 - p.delay;
      if (!still && t < 0) continue;
      const x = still ? p.x : p.x + p.vx * t;
      const y = still ? p.y : p.y + p.vy * t + 0.34 * t * t;
      ctx.save();
      ctx.globalAlpha = Math.max(0, baseAlpha);
      ctx.translate(x * w, y * h);
      ctx.rotate(p.angle + (still ? 0 : p.spin * t));
      ctx.fillStyle = p.color;
      const size = p.size * scale;
      if (p.shape === 0) {
        ctx.beginPath();
        for (let j = 0; j < 10; j++) {
          const angle = (j * Math.PI) / 5 - Math.PI / 2;
          const r = size * (j % 2 ? 0.25 : 0.6);
          if (j === 0) ctx.moveTo(Math.cos(angle) * r, Math.sin(angle) * r);
          else ctx.lineTo(Math.cos(angle) * r, Math.sin(angle) * r);
        }
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.fillRect(-size / 2, -size / 4, size, size / 2);
      }
      ctx.restore();
    }
  }

  function tick(now: number): void {
    const elapsed = now - started;
    if (elapsed >= DURATION || document.hidden) {
      stop();
      return;
    }
    draw(elapsed, false);
    rafId = requestAnimationFrame(tick);
  }

  function start(forceReduced?: boolean): void {
    if (forceReduced !== undefined) overrideReduced = forceReduced;
    stop();
    canvas.hidden = false;
    started = performance.now();
    const still = overrideReduced || mediaReduced.matches;
    papers = Array.from({ length: still ? 32 : 120 }, (_, i) => {
      const left = i % 2 === 0;
      return {
        x: still ? 0.08 + ((i * 37) % 84) / 100 : left ? 0.08 : 0.92,
        y: still ? (i % 3 === 0 ? 0.16 : 0.78) : 0.85,
        vx: (left ? 1 : -1) * (0.12 + Math.random() * 0.28),
        vy: -0.68 - Math.random() * 0.42,
        angle: Math.random() * Math.PI,
        spin: (Math.random() - 0.5) * 9,
        size: 8 + Math.random() * 9,
        color: COLORS[i % COLORS.length],
        delay: (i % 3) * 0.25,
        shape: i % 3,
      };
    });
    if (still) {
      draw(0, true);
      timeoutId = setTimeout(stop, DURATION);
    } else {
      rafId = requestAnimationFrame(tick);
    }
  }

  return {
    start,
    stop,
    setReducedMotion(val: boolean) {
      overrideReduced = val;
    },
  };
}
