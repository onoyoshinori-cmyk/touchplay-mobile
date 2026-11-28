import type { GameMountContext, GameViewController } from '../games/swipe-match/view.ts';

export function mountTwoHandPlan(ctxArg: GameMountContext): GameViewController {
  const { stageHost, onExit } = ctxArg;

  stageHost.innerHTML = `
    <div class="plan-card-wrap">
      <div class="overlay-card plan-card">
        <span class="verify-tag">実演確認まち</span>
        <h3>④ 両手の親指と人差し指で ボールをゴールへ</h3>
        <p>この種目は、実際の指の動きを実演で確認してから操作ルールを確定します。</p>
        <ul class="plan-list">
          <li><strong>置き方</strong>：スマホを机に置くか、両手で持ったままか</li>
          <li><strong>使う指</strong>：左右の親指・人差し指をどう動かしてボールを運ぶか（挟む／操作バー／パス等）</li>
          <li><strong>画面サイズ</strong>：スマホ横画面で足りるか、タブレット併用を想定するか</li>
        </ul>
        <button type="button" class="primary-btn" data-action="back">一覧にもどる</button>
      </div>
    </div>
  `;

  stageHost.querySelector('[data-action="back"]')?.addEventListener('click', () => onExit());

  return {
    onSettingsChange() {},
    destroy() {},
  };
}
