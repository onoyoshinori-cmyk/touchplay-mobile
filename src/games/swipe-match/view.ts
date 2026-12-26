import type { MobileAudio } from '../../core/audio.ts';
import type { AppSettings } from '../../core/settings.ts';
import { TouchTracker } from '../../core/touch-tracker.ts';
import { SwipeMatchEngine } from './engine.ts';

export interface GameViewController {
  pause?: () => void;
  destroy: () => void;
  onSettingsChange: (settings: AppSettings) => void;
}

export interface GameMountContext {
  stageHost: HTMLElement;
  settings: AppSettings;
  audio: MobileAudio;
  onCelebrate: () => void;
  onExit: () => void;
}

function setupHiDpiCanvas(canvas: HTMLCanvasElement, host: HTMLElement): { w: number; h: number; ctx: CanvasRenderingContext2D } {
  const rect = host.getBoundingClientRect();
  const w = Math.max(240, rect.width);
  const h = Math.max(280, rect.height);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cw = Math.round(w * dpr);
  const ch = Math.round(h * dpr);
  if (canvas.width !== cw || canvas.height !== ch) {
    canvas.width = cw;
    canvas.height = ch;
  }
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { w, h, ctx };
}

export function mountSwipeMatch(ctxArg: GameMountContext): GameViewController {
  const { stageHost, audio, onCelebrate, onExit } = ctxArg;
  let currentSettings = ctxArg.settings;

  stageHost.innerHTML = `
    <div class="game-layout">
      <div class="game-status-bar">
        <span class="pill" data-role="progress">1 / 5 もん</span>
        <span class="status-hint" data-role="hint">●を ゆびで 〇へ はこぼう</span>
      </div>
      <div class="canvas-stage" data-role="canvas-wrap">
        <canvas class="play-canvas" data-role="canvas"></canvas>
        <div class="stage-overlay" data-role="overlay">
          <div class="overlay-card">
            <h3>●と〇を あわせる</h3>
            <p>あかい●を ゆびで押さえて、点線の〇まで スワイプしてね。</p>
            <button type="button" class="primary-btn" data-action="start">はじめる</button>
          </div>
        </div>
      </div>
    </div>
  `;

  const canvasWrap = stageHost.querySelector<HTMLElement>('[data-role="canvas-wrap"]')!;
  const canvas = stageHost.querySelector<HTMLCanvasElement>('[data-role="canvas"]')!;
  const overlay = stageHost.querySelector<HTMLElement>('[data-role="overlay"]')!;
  const progressEl = stageHost.querySelector<HTMLElement>('[data-role="progress"]')!;
  const hintEl = stageHost.querySelector<HTMLElement>('[data-role="hint"]')!;

  const rect = canvasWrap.getBoundingClientRect();
  const engine = new SwipeMatchEngine(
    rect.width || 360,
    rect.height || 500,
    currentSettings.difficulty,
    currentSettings.handedness,
  );

  let rafId = 0;
  let lastFrameMs = performance.now();

  const showCompleteOverlay = () => {
    const st = engine.getState();
    const totalMs = st.records.reduce((acc, r) => acc + r.durationMs, 0);
    const totalSec = (totalMs / 1000).toFixed(1);
    const regrabs = st.records.reduce((acc, r) => acc + r.regrabCount, 0);
    overlay.hidden = false;
    overlay.innerHTML = `
      <div class="overlay-card">
        <div class="celebrate-badge">🎉 5もん クリア！</div>
        <h3>じょうずに できたね</h3>
        <p class="result-meta">かかった時間: ${totalSec}秒 / 持ちなおし: ${regrabs}回</p>
        <div class="overlay-actions">
          <button type="button" class="primary-btn" data-action="restart">もういちど</button>
          <button type="button" class="ghost-btn" data-action="home">ほかのあそび</button>
        </div>
      </div>
    `;
  };

  const handleStep = (res: ReturnType<SwipeMatchEngine['tick']>) => {
    if (res.sound) audio.play(res.sound);
    if (res.allCleared) {
      onCelebrate();
      showCompleteOverlay();
    }
  };

  const tracker = new TouchTracker(canvas, (snap) => {
    void audio.unlock();
    const p = snap.points.find((pt) => pt.id === snap.changedId);
    if (snap.kind === 'down' && p) {
      handleStep(engine.onPointerDown(snap.changedId, p.x, p.y, snap.atMs));
    } else if (snap.kind === 'move' && p) {
      handleStep(engine.onPointerMove(snap.changedId, p.x, p.y, snap.atMs));
    } else if (snap.kind === 'cancel') {
      engine.onPointerCancel(snap.changedId);
    } else if (snap.kind === 'up') {
      engine.onPointerMove(snap.changedId, snap.changed.x, snap.changed.y, snap.atMs);
      handleStep(engine.onPointerUp(snap.changedId, snap.atMs));
    }
  });

  const startPlay = async () => {
    await audio.unlock();
    audio.play('go');
    overlay.hidden = true;
    engine.setConfig(currentSettings.difficulty, currentSettings.handedness);
    engine.start(performance.now());
  };

  overlay.addEventListener('click', (ev) => {
    const btn = (ev.target as HTMLElement).closest<HTMLElement>('[data-action]');
    if (!btn) return;
    if (btn.dataset.action === 'start' || btn.dataset.action === 'restart') {
      void startPlay();
    } else if (btn.dataset.action === 'home') {
      onExit();
    }
  });

  const ro = new ResizeObserver(() => {
    const { w, h } = setupHiDpiCanvas(canvas, canvasWrap);
    engine.resize(w, h);
  });
  ro.observe(canvasWrap);

  const render = (now: number) => {
    const dt = now - lastFrameMs;
    lastFrameMs = now;
    const stepRes = engine.tick(now, dt);
    if (stepRes.sound || stepRes.allCleared) handleStep(stepRes);

    const { w, h, ctx } = setupHiDpiCanvas(canvas, canvasWrap);
    const st = engine.getState();
    progressEl.textContent = st.phase === 'complete' ? '5 / 5 クリア！' : `${st.round} / ${st.totalRounds} もん`;
    hintEl.textContent = st.insideTarget
      ? '入ったよ！そのまま少しキープ or はなそう'
      : st.holding
        ? 'そのまま 〇のなかへ 運ぼう'
        : '●に ゆびをのせて 〇へはこぼう';

    ctx.clearRect(0, 0, w, h);

    // Subtle guide line from ball to target
    ctx.save();
    ctx.setLineDash([6, 8]);
    ctx.strokeStyle = 'rgba(100, 116, 139, 0.25)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(st.ball.x, st.ball.y);
    ctx.lineTo(st.target.x, st.target.y);
    ctx.stroke();
    ctx.restore();

    // Target circle 〇
    ctx.save();
    ctx.beginPath();
    ctx.arc(st.target.x, st.target.y, st.target.radius, 0, Math.PI * 2);
    ctx.fillStyle = st.insideTarget ? 'rgba(34, 197, 94, 0.16)' : 'rgba(15, 23, 42, 0.04)';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.setLineDash([10, 7]);
    ctx.strokeStyle = st.insideTarget ? '#16a34a' : '#64748b';
    ctx.stroke();
    ctx.restore();

    // Outer progress ring around target (visible outside fingertip!)
    if (st.insideTarget && st.holdProgress > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(
        st.target.x,
        st.target.y,
        st.target.radius + 10,
        -Math.PI / 2,
        -Math.PI / 2 + Math.PI * 2 * st.holdProgress,
      );
      ctx.strokeStyle = '#16a34a';
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.restore();
    }

    // Ball ● + outer visibility halo when touched
    if (st.holding) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(st.ball.x, st.ball.y, st.ball.radius + 18, 0, Math.PI * 2);
      ctx.fillStyle = st.insideTarget ? 'rgba(34, 197, 94, 0.24)' : 'rgba(59, 130, 246, 0.20)';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = st.insideTarget ? '#16a34a' : '#3b82f6';
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.beginPath();
    ctx.arc(st.ball.x, st.ball.y, st.ball.radius, 0, Math.PI * 2);
    ctx.fillStyle = st.ball.color;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.restore();

    rafId = requestAnimationFrame(render);
  };

  rafId = requestAnimationFrame(render);

  return {
    onSettingsChange(next) {
      currentSettings = next;
      engine.setConfig(next.difficulty, next.handedness);
    },
    destroy() {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      tracker.destroy();
    },
  };
}
