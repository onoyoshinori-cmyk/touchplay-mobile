export type GameId = 'swipe' | 'pinch' | 'three-ring' | 'gyro-maze' | 'two-hand';

export interface MobileGameEntry {
  id: GameId;
  number: string;
  title: string;
  badge: string;
  statusLabel: string;
  statusTone: 'ready' | 'verify' | 'planned';
  description: string;
  icon: string;
  accent: string;
}

export const MOBILE_GAMES: readonly MobileGameEntry[] = [
  {
    id: 'swipe',
    number: '01',
    title: '●と〇を あわせる',
    badge: '1本ゆび・スワイプ',
    statusLabel: '完成版（5もん）',
    statusTone: 'ready',
    description: '●を指で動かして、〇の中にぴったり運ぼう。5回できたらお祝い！',
    icon: '●→〇',
    accent: 'mint',
  },
  {
    id: 'pinch',
    number: '02',
    title: '〇と●を かさねる',
    badge: '2本ゆび・ピンチ',
    statusLabel: '実機検証版',
    statusTone: 'verify',
    description: '2本の指でつまんで距離や大きさを合わせよう。目標の幅は現場で調整可能。',
    icon: '🤏',
    accent: 'sky',
  },
  {
    id: 'three-ring',
    number: '03',
    title: '三色の●を 〇に出し入れ',
    badge: '3本ゆび',
    statusLabel: '実機検証版',
    statusTone: 'verify',
    description: '楽に置いた3本の位置からスタート！いっせい／1本ずつを切り替えて試せます。',
    icon: '🔴🔵🟡',
    accent: 'sun',
  },
  {
    id: 'two-hand',
    number: '04',
    title: '両手の親指（発展：4本・パス）でゴール',
    badge: '両手協調・基本は両親指',
    statusLabel: '仮仕様・実機検証版',
    statusTone: 'verify',
    description: '基本はスマホを持って左右の親指で操作。発展形として4本同時（2＋2）とパスリレーも切り替えられます。',
    icon: '🙌',
    accent: 'lavender',
  },
  {
    id: 'gyro-maze',
    number: '05',
    title: 'かたむけて ボールを穴へ',
    badge: 'ジャイロ・両手支え',
    statusLabel: '実機検証版',
    statusTone: 'verify',
    description: '持ちやすい向きでゼロ点合わせしてからスタート。障害物をさけてゴールへ！',
    icon: '⚖️',
    accent: 'rose',
  },
];
