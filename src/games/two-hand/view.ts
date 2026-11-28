import { TouchTracker } from '../../core/touch-tracker.ts';
import type { GameMountContext, GameViewController } from '../swipe-match/view.ts';
import { TwoHandGoalEngine, type TwoHandMode } from './engine.ts';

function setupCanvas(canvas: HTMLCanvasElement, host: HTMLElement) {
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

export function mountTwoHandGoal(ctxArg: GameMountContext): GameViewController {
  const { stageHost, audio, onCelebrate, onExit } = ctxArg;

  stageHost.innerHTML = `
    <div class="game-layout">
      <div class="game-status-bar">
        <span class="pill" data-role="progress">1 / 3 もん</span>
        <span class="status-hint" data-role="hint">両手の親指で ボールをゴールへ</span>
      </div>
      <div class="verify-toolbar">
        <div class="segmented" role="group" aria-label="両手の遊び方">
          <button type="button" class="seg-btn active" data-mode="thumbs">基本：両親指</button>
          <button type="button" class="seg-btn" data-mode="four-fingers">発展①：4本</button>
          <button type="button" class="seg-btn" data-mode="relay">発展②：パス</button>
        </div>
      </div>
      <div class="canvas-stage" data-role="canvas-wrap">
        <canvas class="play-canvas" data-role="canvas"></canvas>
        <div class="stage-overlay" data-role="overlay">
          <div class="overlay-card">
            <span class="verify-tag">仮仕様・実機検証版</span>
            <h3>両手の親指で ゴールへ</h3>
            <p>スマホを両手で持ち、左右の親指を同時に置いてボールをゴールへ運びます。上部の切替で発展形（4本／パスリレー）も試せます。</p>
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
  const modeBtns = stageHost.querySelectorAll<HTMLButtonElement>('[data-mode]');

  const rect = canvasWrap.getBoundingClientRect();
  const engine = new TwoHandGoalEngine(
    rect.width || 360,
    rect.height || 460,
    'thumbs',
    ctxArg.settings.handedness,
  );

  let rafId = 0;

  const showComplete = () => {
    const st = engine.getState();
    const totalMs = st.records.reduce((a, r) => a + r.durationMs, 0);
    const regrabs = st.records.reduce((a, r) => a + r.regrabCount, 0);
    overlay.hidden = false;
    overlay.innerHTML = `
      <div class="overlay-card">
        <div class="celebrate-badge">🎉 3もん クリア！</div>
        <h3>両手でうまく 運べたね</h3>
        <p class="result-meta">時間: ${(totalMs / 1000).toFixed(1)}秒 / 持ちなおし: ${regrabs}回</p>
        <div class="overlay-actions">
          <button type="button" class="primary-btn" data-action="restart">もういちど</button>
          <button type="button" class="ghost-btn" data-action="home">ほかのあそび</button>
        </div>
      </div>
    `;
  };

  const handleStep = (res: ReturnType<TwoHandGoalEngine['tick']>) => {
    if (res.sound) audio.play(res.sound);
    if (res.allCleared) {
      onCelebrate();
      showComplete();
    }
  };

  const tracker = new TouchTracker(canvas, (snap) => {
    void audio.unlock();
    handleStep(engine.onPointersChange(snap.points, snap.atMs));
  });

  modeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.mode as TwoHandMode;
      modeBtns.forEach((b) => b.classList.toggle('active', b === btn));
      engine.setMode(mode, performance.now());
      audio.play('tap');
    });
  });

  overlay.addEventListener('click', async (ev) => {
    const btn = (ev.target as HTMLElement).closest<HTMLElement>('[data-action]');
    if (!btn) return;
    if (btn.dataset.action === 'start' || btn.dataset.action === 'restart') {
      await audio.unlock();
      audio.play('go');
      overlay.hidden = true;
      engine.start(performance.now());
    } else if (btn.dataset.action === 'home') {
      onExit();
    }
  });

  const ro = new ResizeObserver(() => {
    const { w, h } = setupCanvas(canvas, canvasWrap);
    engine.resize(w, h);
  });
  ro.observe(canvasWrap);

  const render = (now: number) => {
    handleStep(engine.tick(now));
    const { w, h, ctx } = setupCanvas(canvas, canvasWrap);
    const st = engine.getState(now);
    const pts = tracker.getPoints();

    progressEl.textContent = st.phase === 'complete' ? '3 / 3 クリア！' : `${st.round} / ${st.totalRounds} もん`;
    hintEl.textContent = st.guidance;

    ctx.clearRect(0, 0, w, h);

    // Relay zone (when in relay mode)
    if (st.mode === 'relay') {
      ctx.save();
      ctx.beginPath();
      ctx.arc(st.relayZone.x, st.relayZone.y, st.relayZone.radius, 0, Math.PI * 2);
      ctx.fillStyle = st.relayPassed ? 'rgba(34, 197, 94, 0.14)' : 'rgba(14, 165, 233, 0.1)';
      ctx.fill();
      ctx.setLineDash([6, 6]);
      ctx.lineWidth = 3;
      ctx.strokeStyle = st.relayPassed ? '#16a34a' : '#0284c7';
      ctx.stroke();
      ctx.fillStyle = '#0369a1';
      ctx.font = '700 13px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(st.relayPassed ? 'パスOK!' : 'パスまる', st.relayZone.x, st.relayZone.y + st.relayZone.radius + 18);
      ctx.restore();
    }

    // Goal 〇
    ctx.save();
    ctx.beginPath();
    ctx.arc(st.goal.x, st.goal.y, st.goal.radius, 0, Math.PI * 2);
    ctx.fillStyle =
      st.holdProgress > 0 && (st.mode !== 'relay' || st.relayPassed) ? 'rgba(34, 197, 94, 0.18)' : 'rgba(15, 23, 42, 0.05)';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.setLineDash([9, 6]);
    ctx.strokeStyle = '#16a34a';
    ctx.stroke();
    ctx.fillStyle = '#15803d';
    ctx.font = '700 14px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('ゴール', st.goal.x, st.goal.y - st.goal.radius - 10);
    ctx.restore();

    // Hold progress arc on active target
    if (st.holdProgress > 0) {
      const target = st.mode === 'relay' && !st.relayPassed ? st.relayZone : st.goal;
      ctx.save();
      ctx.beginPath();
      ctx.arc(target.x, target.y, target.radius + 10, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * st.holdProgress);
      ctx.strokeStyle = '#16a34a';
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.restore();
    }

    // Left / Right side grip guides in thumbs (1 dot each) & four-fingers (2 dots each!) modes
    if (st.mode === 'thumbs' || st.mode === 'four-fingers') {
      const handleOffset = Math.min(78, w * 0.2);
      const handles = [
        {
          x: st.ball.x - handleOffset,
          y: st.ball.y,
          ready: st.leftReady,
          count: st.leftCount,
          color: '#2563eb',
          label: st.mode === 'thumbs' ? 'ひだり親指' : 'ひだり 2本',
        },
        {
          x: st.ball.x + handleOffset,
          y: st.ball.y,
          ready: st.rightReady,
          count: st.rightCount,
          color: '#ea580c',
          label: st.mode === 'thumbs' ? 'みぎ親指' : 'みぎ 2本',
        },
      ];
      for (const hInfo of handles) {
        const ringR = st.mode === 'four-fingers' ? 50 : 42;
        ctx.save();
        ctx.beginPath();
        ctx.arc(hInfo.x, hInfo.y, ringR, 0, Math.PI * 2);
        ctx.fillStyle = hInfo.ready ? 'rgba(34, 197, 94, 0.16)' : `${hInfo.color}12`;
        ctx.fill();
        ctx.lineWidth = hInfo.ready ? 4 : 2.5;
        ctx.strokeStyle = hInfo.ready ? '#16a34a' : hInfo.color;
        ctx.stroke();

        // Draw 1 inner dot for thumbs mode, or 2 inner dots for four-fingers mode so 4-finger requirement is visually obvious!
        const dotOffsets =
          st.mode === 'four-fingers'
            ? [
                { dx: 0, dy: -19 },
                { dx: 0, dy: 19 },
              ]
            : [{ dx: 0, dy: 0 }];
        dotOffsets.forEach((off, idx) => {
          const lit = hInfo.count > idx;
          ctx.beginPath();
          ctx.arc(hInfo.x + off.dx, hInfo.y + off.dy, 12, 0, Math.PI * 2);
          ctx.fillStyle = lit ? '#16a34a' : hInfo.color;
          ctx.globalAlpha = lit ? 0.95 : 0.45;
          ctx.fill();
          ctx.globalAlpha = 1;
          ctx.lineWidth = 2;
          ctx.strokeStyle = '#ffffff';
          ctx.stroke();
        });

        ctx.fillStyle = hInfo.ready ? '#15803d' : hInfo.color;
        ctx.font = '700 12px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(hInfo.label, hInfo.x, hInfo.y + ringR + 18);
        ctx.restore();
      }
    } else if (!st.carrying) {
      // Relay mode: show 2 inner dots around the ball so 2-finger pinch is obvious
      ctx.save();
      ctx.beginPath();
      ctx.arc(st.ball.x, st.ball.y, 56, 0, Math.PI * 2);
      ctx.setLineDash([5, 5]);
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      for (const dy of [-22, 22]) {
        ctx.beginPath();
        ctx.arc(st.ball.x, st.ball.y + dy, 9, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(37, 99, 235, 0.45)';
        ctx.fill();
      }
      ctx.restore();
    }

    // Ball ●
    ctx.save();
    ctx.beginPath();
    ctx.arc(st.ball.x, st.ball.y, st.ball.radius, 0, Math.PI * 2);
    ctx.fillStyle = st.carrying ? '#22c55e' : '#f59e0b';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.restore();

    // Active finger rings
    for (const p of pts) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(p.x, p.y, 26, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.45)';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.restore();
    }

    rafId = requestAnimationFrame(render);
  };

  rafId = requestAnimationFrame(render);

  return {
    onSettingsChange(next) {
      engine.setHandedness(next.handedness);
    },
    destroy() {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      tracker.destroy();
    },
  };
}
