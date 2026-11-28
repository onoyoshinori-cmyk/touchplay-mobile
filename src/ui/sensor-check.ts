import { GyroSensor } from '../core/gyro-sensor.ts';
import { TouchTracker } from '../core/touch-tracker.ts';
import type { GameMountContext, GameViewController } from '../games/swipe-match/view.ts';

export function mountSensorCheck(ctxArg: GameMountContext): GameViewController {
  const { stageHost, audio } = ctxArg;

  stageHost.innerHTML = `
    <div class="game-layout">
      <div class="game-status-bar">
        <span class="pill" data-role="count">タッチ: 0ほん</span>
        <span class="status-hint" data-role="span">2本おくと間隔(px)が出ます</span>
      </div>
      <div class="verify-toolbar">
        <button type="button" class="mini-btn" data-action="gyro-test">ジャイロをためす</button>
        <span class="sensor-badge" data-role="gyro-readout">傾き: 未開始</span>
      </div>
      <div class="canvas-stage" data-role="canvas-wrap">
        <canvas class="play-canvas" data-role="canvas"></canvas>
      </div>
    </div>
  `;

  const canvasWrap = stageHost.querySelector<HTMLElement>('[data-role="canvas-wrap"]')!;
  const canvas = stageHost.querySelector<HTMLCanvasElement>('[data-role="canvas"]')!;
  const countEl = stageHost.querySelector<HTMLElement>('[data-role="count"]')!;
  const spanEl = stageHost.querySelector<HTMLElement>('[data-role="span"]')!;
  const gyroBtn = stageHost.querySelector<HTMLButtonElement>('[data-action="gyro-test"]')!;
  const gyroOut = stageHost.querySelector<HTMLElement>('[data-role="gyro-readout"]')!;

  const gyro = new GyroSensor();
  let maxSeen = 0;

  const tracker = new TouchTracker(canvas, (snap) => {
    void audio.unlock();
    maxSeen = Math.max(maxSeen, snap.points.length);
    countEl.textContent = `タッチ: ${snap.points.length}ほん（最大 ${maxSeen}）`;
    if (snap.points.length >= 2) {
      const d = Math.round(Math.hypot(snap.points[0].x - snap.points[1].x, snap.points[0].y - snap.points[1].y));
      spanEl.textContent = `1-2の距離: ${d}px`;
    } else {
      spanEl.textContent = '2本・3本おいて反応やOSスクショ干渉を確認';
    }
  }, 0);

  const unsubGyro = gyro.subscribe((r) => {
    gyroOut.textContent = `X:${r.deltaDegX.toFixed(1)}° / Y:${r.deltaDegY.toFixed(1)}°`;
  });

  gyroBtn.addEventListener('click', async () => {
    await audio.unlock();
    const perm = await gyro.requestPermission();
    if (perm !== 'granted') {
      gyroOut.textContent = window.isSecureContext ? '許可されませんでした' : 'HTTPS接続が必要です';
      return;
    }
    gyroOut.textContent = '基準角を合わせ中…';
    const ok = await gyro.waitForStableZero(2000);
    gyroOut.textContent = ok ? '取得OK（動かしてみてください）' : '傾き信号を受信できません';
  });

  let rafId = 0;
  const render = () => {
    const rect = canvasWrap.getBoundingClientRect();
    const w = Math.max(220, rect.width);
    const h = Math.max(240, rect.height);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const pts = tracker.getPoints();
    if (pts.length === 0) {
      ctx.fillStyle = '#64748b';
      ctx.font = '600 15px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('ここに 1〜3本以上の指をおいて確認できます', w / 2, h / 2);
    }

    if (pts.length >= 2) {
      ctx.save();
      ctx.strokeStyle = '#94a3b8';
      ctx.setLineDash([5, 5]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      ctx.lineTo(pts[1].x, pts[1].y);
      ctx.stroke();
      ctx.restore();
    }

    pts.forEach((p, i) => {
      ctx.save();
      ctx.beginPath();
      ctx.arc(p.x, p.y, 38, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(59, 130, 246, 0.18)';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#2563eb';
      ctx.stroke();
      ctx.fillStyle = '#0f172a';
      ctx.font = '700 16px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`#${i + 1}`, p.x, p.y - 44);
      ctx.restore();
    });

    rafId = requestAnimationFrame(render);
  };
  rafId = requestAnimationFrame(render);

  return {
    onSettingsChange() {},
    destroy() {
      cancelAnimationFrame(rafId);
      unsubGyro();
      gyro.stopListening();
      tracker.destroy();
    },
  };
}
