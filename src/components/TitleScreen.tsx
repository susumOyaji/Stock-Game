import { useState } from 'react';
import { DIFFICULTY_CONFIG, HERO_IMAGE_PATH, formatElapsedPeriod, getLotSize } from '../game/data';
import { formatSummaryToJa } from '../game/marketTermsJa';
import { SavedGameSnapshot, formatYen, getPortfolioSummary, getTotalAcquisitionCost } from '../game/engine';
import { Difficulty, SavedHighScore, StockDefinition } from '../game/types';
import { SectorEmblem } from './SectorEmblem';

interface TitleScreenProps {
  difficulty: Difficulty;
  roster: StockDefinition[];
  highScore: SavedHighScore | null;
  savedGame: SavedGameSnapshot | null;
  storageError?: string | null;
  onSelectDifficulty: (d: Difficulty) => void;
  onOpenRoster: () => void;
  onStartGame: () => void;
  onResumeGame: () => void;
  onDiscardSavedGame: () => void;
}

function AreaLabel({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-[#F2EEE5] border border-[#DDD6C6] text-[10px] font-bold text-[#5A6068] tracking-wide whitespace-nowrap shrink-0 leading-none select-text">
      {label}
    </span>
  );
}

export function TitleScreen({
  difficulty,
  roster,
  highScore,
  savedGame,
  storageError,
  onSelectDifficulty,
  onOpenRoster,
  onStartGame,
  onResumeGame,
  onDiscardSavedGame,
}: TitleScreenProps) {
  const [heroError, setHeroError] = useState(false);

  return (
    <div className="min-h-screen bg-[#F5F2EB] text-[#1C1F22] flex flex-col">
      {/* Top Bar Contract: Brand wordmark — 4 concise links — 1 primary action */}
      <header className="w-full border-b border-[#E2DCD0] bg-[#F5F2EB]/95">
        <div className="max-w-[1200px] mx-auto px-6 h-16 flex items-center justify-between gap-4 sm:gap-8">
          <div className="flex items-center gap-2 shrink-0 min-w-0">
            <a
              href="#top"
              className="text-lg font-bold tracking-tight text-[#1C1F22] whitespace-nowrap shrink-0"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              カブクエスト
            </a>
            <AreaLabel label="T-1：ヘッダーバー" />
          </div>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#5A6068]">
            <a href="#pillars" className="hover:text-[#1C1F22] transition-colors whitespace-nowrap shrink-0">
              ゲーム化の仕組み
            </a>
            <a href="#companies" className="hover:text-[#1C1F22] transition-colors whitespace-nowrap shrink-0">
              投資先一覧
            </a>
            <a href="#rules" className="hover:text-[#1C1F22] transition-colors whitespace-nowrap shrink-0">
              遊び方
            </a>
            <a href="#difficulty" className="hover:text-[#1C1F22] transition-colors whitespace-nowrap shrink-0">
              難易度
            </a>
          </nav>

          <button
            type="button"
            onClick={onStartGame}
            className="px-4 py-2 text-sm font-medium text-white bg-[#185B43] hover:bg-[#124835] rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#185B43]"
          >
            ゲームを始める
          </button>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Hero Split Section */}
        <section className="max-w-[1200px] mx-auto px-6 pt-6 pb-8">
          <div className="mb-2.5">
            <AreaLabel label="T-2：メイン紹介エリア" />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-[1fr_330px] gap-6 items-center">
            <div className="flex flex-col justify-center min-w-0">
              <p className="text-xs font-medium tracking-wide text-[#A47A29] mb-1.5">
                現実時間進行 · 損切りサバイバル
              </p>
              <h1 className="text-[clamp(1.75rem,3vw,2.5rem)] font-bold leading-[1.2] tracking-tight text-[#1C1F22] mb-2.5">
                ニュースを読み、リスクを守り、
                <br className="hidden sm:inline" />
                資産を育てる。
              </h1>
              <p className="text-sm leading-[1.65] text-[#4E545C] max-w-[60ch] mb-4">
                各銘柄にマッチする最新ニュースを手掛かりに売買を続ける株式シミュレーションです。タイム制限はなく、全ての保有銘柄に損切りフラグが点灯した時点でゲームセットとなります。
              </p>

              {storageError && (
                <div
                  role="alert"
                  className="mb-3 px-3.5 py-2 rounded-lg bg-[#A47A29]/[0.08] border border-[#A47A29]/45 text-xs text-[#8F681D] leading-relaxed"
                >
                  <span className="font-bold mr-1">保存注意:</span>
                  {storageError}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={onStartGame}
                  className={
                    savedGame
                      ? 'px-5 py-2.5 text-sm font-bold text-[#185B43] border border-[#185B43]/50 hover:border-[#185B43] hover:bg-[#185B43]/[0.05] rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#185B43]'
                      : 'px-6 py-2.5 text-sm font-bold text-white bg-[#185B43] hover:bg-[#124835] rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#185B43]'
                  }
                >
                  {savedGame
                    ? `新しく始める（${DIFFICULTY_CONFIG[difficulty].label}）`
                    : `${DIFFICULTY_CONFIG[difficulty].label}で挑戦開始`}
                </button>
                <button
                  type="button"
                  onClick={onOpenRoster}
                  className="px-5 py-2.5 text-sm font-medium text-[#1C1F22] border border-[#D4CEC0] hover:border-[#1C1F22] rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  投資先をカスタマイズ
                </button>
                {highScore && (
                  <p className="text-xs text-[#5A6068] tabular-nums">
                    最高到達 {formatYen(highScore.bestTotalAssets)} · プレイ {highScore.gamesPlayed}回
                  </p>
                )}
              </div>
            </div>

            <div className="w-full h-[160px] md:h-[195px] overflow-hidden rounded-xl border border-[#E2DCD0] bg-[#EAE4D8]">
              {!heroError ? (
                <img
                  src={HERO_IMAGE_PATH}
                  alt="株式投資をテーマにした木製ボードとカード、真鍮コインのテーブルトップゲーム"
                  referrerPolicy="no-referrer"
                  onError={() => setHeroError(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center bg-[#E8E2D5]">
                  <p className="text-sm font-bold text-[#1C1F22] mb-1">カブクエスト</p>
                  <p className="text-xs text-[#5A6068]">現実時間・株式投資シミュレーション</p>
                </div>
              )}
            </div>
          </div>

          {savedGame && (() => {
            const st = savedGame.state;
            const savedSummary = getPortfolioSummary(st);
            const savedDate = new Date(savedGame.savedAt).toLocaleString('ja-JP', {
              month: 'numeric',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            });
            return (
              <div className="mt-4 px-4 py-3 rounded-xl bg-white border border-[#185B43]/35 flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={onResumeGame}
                  className="px-8 py-3.5 text-base font-bold text-white bg-[#185B43] hover:bg-[#124835] rounded-xl transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#185B43]"
                >
                  続きから再開
                </button>
                <div className="space-y-1 flex-1 min-w-[200px]">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <AreaLabel label="T-2a：前回の途中経過" />
                    <span className="font-bold text-[#185B43]">前回の途中経過を保存中</span>
                    <span className="text-[#5A6068] tabular-nums">{savedDate} 保存</span>
                  </div>
                  <p className="text-xs text-[#4E545C] tabular-nums">
                    {DIFFICULTY_CONFIG[st.difficulty].label} · 経過{' '}
                    <span className="font-mono font-bold text-[#1C1F22]">
                      {formatElapsedPeriod(st.tickCount)}
                    </span>{' '}
                    {savedSummary.acquisitionCost > 0 && savedSummary.multiple !== null ? (
                      <>
                        · 評価額{' '}
                        <span className="font-mono font-bold text-[#1C1F22]">
                          {formatYen(savedSummary.marketValue)}
                        </span>
                        （{savedSummary.multiple.toFixed(2)}倍 / 取得総額{' '}
                        {formatYen(savedSummary.acquisitionCost)}）
                      </>
                    ) : (
                      <>
                        · 取得総額{' '}
                        <span className="font-mono font-bold text-[#1C1F22]">¥0</span>
                      </>
                    )}{' '}
                    · 売買 {st.tradeCount}回
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onDiscardSavedGame}
                  className="px-3 py-2 text-xs font-medium text-[#5A6068] hover:text-[#B84432] transition-colors whitespace-nowrap shrink-0"
                >
                  保存データを破棄
                </button>
              </div>
            );
          })()}

          {/* 4-column summary strip directly below hero */}
          <div className="mt-5 pt-4 border-t border-[#E2DCD0] space-y-2.5">
            <div>
              <AreaLabel label="T-2b：サマリー指標" />
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-6">
            <div>
              <p className="text-xs text-[#5A6068] mb-1">取得総額</p>
              <p className="text-2xl font-bold font-mono tabular-nums text-[#1C1F22]">
                {formatYen(savedGame ? getTotalAcquisitionCost(savedGame.state) : 0)}
              </p>
            </div>
            <div>
              <p className="text-xs text-[#5A6068] mb-1">終了ルール</p>
              <p className="text-2xl font-bold font-mono tabular-nums text-[#B84432]">
                全保有損切り
              </p>
            </div>
            <div>
              <p className="text-xs text-[#5A6068] mb-1">最高到達資産</p>
              <p className="text-2xl font-bold font-mono tabular-nums text-[#A47A29]">
                {highScore ? formatYen(highScore.bestTotalAssets) : '未記録'}
              </p>
            </div>
            <div>
              <p className="text-xs text-[#5A6068] mb-1">ニュース表示</p>
              <p className="text-2xl font-bold font-mono tabular-nums text-[#1C1F22]">銘柄別RSS</p>
            </div>
            </div>
          </div>
        </section>

        {/* How investing turns into a game (3 Pillars) */}
        <section id="pillars" className="max-w-[1200px] mx-auto px-6 py-14 border-t border-[#E2DCD0]">
          <div className="max-w-2xl mb-10">
            <div className="mb-2.5">
              <AreaLabel label="T-3：ゲーム化の仕組みエリア" />
            </div>
            <h2 className="text-2xl md:text-3xl font-bold tracking-tight text-[#1C1F22] mb-3">
              株式投資がゲームに変わる、3つの変換ルール
            </h2>
            <p className="text-[15px] text-[#5A6068] leading-relaxed">
              数字の羅列や値動きの恐怖をそのまま再現するのではなく、役割・イベント・報酬ループに置き換えることで、判断そのものが楽しくなります。
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <article className="bg-white border border-[#E2DCD0] rounded-xl p-6">
              <p className="text-xs font-mono text-[#A47A29] mb-2">01 · 銘柄をキャラクター化</p>
              <h3 className="text-lg font-bold text-[#1C1F22] mb-2">業種＝パーティの役割</h3>
              <p className="text-sm text-[#4E545C] leading-relaxed">
                ハイテクは高火力の「アタッカー」、食品は暴落に強い「タンク」、製薬は新薬ニュースで跳ねる「ヒーラー」。特徴をロールで見せることで組み合わせの面白さが生まれます。
              </p>
            </article>
            <article className="bg-white border border-[#E2DCD0] rounded-xl p-6">
              <p className="text-xs font-mono text-[#A47A29] mb-2">02 · 実際のニュースを自動取得</p>
              <h3 className="text-lg font-bold text-[#1C1F22] mb-2">銘柄別RSS＝マッチした最新ニュース</h3>
              <p className="text-sm text-[#4E545C] leading-relaxed">
                各銘柄に直接マッチする最新のGoogleニュースRSSを自動取得。詳細パネル（E-5）に追い風・逆風トーン付きで表示します。
              </p>
            </article>
            <article className="bg-white border border-[#E2DCD0] rounded-xl p-6">
              <p className="text-xs font-mono text-[#A47A29] mb-2">03 · 良い習慣をシナジー化</p>
              <h3 className="text-lg font-bold text-[#1C1F22] mb-2">分散・目標＝防御と成長報酬</h3>
              <p className="text-sm text-[#4E545C] leading-relaxed">
                3業種以上の保有で「分散防御」が発動し下落ダメージを軽減。損切りラインを意識しながら、全銘柄が損切り状態にならないよう立ち回れます。
              </p>
            </article>
          </div>
        </section>

        {/* 6 Companies preview */}
        <section id="companies" className="max-w-[1200px] mx-auto px-6 py-14 border-t border-[#E2DCD0]">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-9">
            <div>
              <div className="mb-2.5">
                <AreaLabel label="T-4：投資先一覧エリア" />
              </div>
              <h2 className="text-2xl font-bold tracking-tight text-[#1C1F22] mb-2">
                現在の投資先（{roster.length}銘柄・数や内容は自由）
              </h2>
              <p className="text-sm text-[#5A6068]">
                日本株・米国株・ETF・金から1銘柄以上、好きな数だけ選んだり独自の銘柄を追加できます。
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenRoster}
              className="px-4 py-2 text-xs font-bold text-[#185B43] border border-[#185B43]/40 hover:border-[#185B43] hover:bg-[#185B43]/[0.05] rounded-lg transition-colors whitespace-nowrap shrink-0 self-start md:self-auto"
            >
              銘柄を入れ替える / 追加する
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {roster.map((def) => (
              <div key={def.id} className="bg-white border border-[#E2DCD0] rounded-xl p-5 flex flex-col">
                <div className="flex items-start gap-3 mb-3">
                  <SectorEmblem sector={def.sector} color={def.accentHex} size={40} />
                  <div className="min-w-0">
                    <p className="text-xs text-[#5A6068] truncate">
                      {def.marketLabel} · {def.ticker} · {def.sectorLabel}
                      {getLotSize(def) === 100 ? ' · 100株単位' : ''}
                    </p>
                    <h3 className="text-base font-bold text-[#1C1F22] truncate">{def.name}</h3>
                  </div>
                </div>
                <p className="text-sm text-[#4E545C] leading-relaxed mb-4 flex-1">
                  {formatSummaryToJa(def.roleSummary)}
                </p>
                <div className="pt-3 border-t border-[#EEEAE0] flex items-center justify-between text-xs text-[#5A6068] tabular-nums">
                  <span>{def.roleTitle}</span>
                  <span className="font-mono font-semibold text-[#1C1F22]">{formatYen(def.basePrice)}</span>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Rules & Difficulty Selector */}
        <section id="rules" className="max-w-[1200px] mx-auto px-6 py-14 border-t border-[#E2DCD0]">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
            <div className="lg:col-span-6">
              <div className="mb-2.5">
                <AreaLabel label="T-5：遊び方エリア" />
              </div>
              <h2 className="text-2xl font-bold tracking-tight text-[#1C1F22] mb-4">
                遊び方（損切りサバイバル）
              </h2>
              <ol className="space-y-4 text-sm text-[#4E545C]">
                <li className="pb-4 border-b border-[#E2DCD0]">
                  <span className="font-mono text-[#A47A29] mr-2">Step 1</span>
                  <span className="font-bold text-[#1C1F22]">ニュースから手掛かりを読む</span> —
                  詳細パネル（E-5）に表示されるマッチした最新ニュースを確認。5分ごとに自動更新され、いつでも手動で再取得できます。
                </li>
                <li className="pb-4 border-b border-[#E2DCD0]">
                  <span className="font-mono text-[#A47A29] mr-2">Step 2</span>
                  <span className="font-bold text-[#1C1F22]">保有銘柄と損切りラインを管理する</span> —
                  投資先編集から取得単価・保有数を設定でき、キー操作（1〜9 / B買 / S売）でも取引できます。
                </li>
                <li className="pb-4 border-b border-[#E2DCD0]">
                  <span className="font-mono text-[#A47A29] mr-2">Step 3</span>
                  <span className="font-bold text-[#1C1F22]">全ての保有銘柄に損切りフラグがつくとゲームセット</span> —
                  タイムトライアルではありません。設定した損切りラインを全ての保有銘柄が下回った時点でゲームセットとなります。
                </li>
              </ol>
            </div>

            <div id="difficulty" className="lg:col-span-6 bg-white border border-[#E2DCD0] rounded-xl p-6">
              <div className="mb-2">
                <AreaLabel label="T-6：難易度選択エリア" />
              </div>
              <h2 className="text-xl font-bold text-[#1C1F22] mb-1">難易度を選択</h2>
              <p className="text-sm text-[#5A6068] mb-5">いつでもホームに戻って変更できます。</p>

              <div className="space-y-3 mb-6">
                {(['beginner', 'standard', 'hard'] as Difficulty[]).map((d) => {
                  const cfg = DIFFICULTY_CONFIG[d];
                  const active = difficulty === d;
                  return (
                    <button
                      key={d}
                      type="button"
                      onClick={() => onSelectDifficulty(d)}
                      className={`w-full text-left p-4 rounded-lg border transition-colors ${
                        active
                          ? 'border-[#185B43] bg-[#185B43]/[0.05]'
                          : 'border-[#E2DCD0] bg-[#FAF8F3] hover:border-[#C6BEB0]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-4 mb-1">
                        <span className="text-sm font-bold text-[#1C1F22]">{cfg.label}</span>
                      </div>
                      <p className="text-xs text-[#5A6068]">{cfg.subtitle}</p>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={onStartGame}
                className="w-full py-3 px-5 text-sm font-bold text-white bg-[#185B43] hover:bg-[#124835] rounded-lg transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#185B43]"
              >
                {DIFFICULTY_CONFIG[difficulty].label}モードでゲームを始める
              </button>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#E2DCD0] py-8 mt-6">
        <div className="max-w-[1200px] mx-auto px-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs text-[#5A6068]">
          <div className="flex flex-wrap items-center gap-2">
            <AreaLabel label="T-7：フッターエリア" />
            <span>カブクエスト — 学習用マーケットシミュレーション</span>
          </div>
          <span>架空の企業と相場ルールによるゲーム体験です。実際の投資助言ではありません。</span>
        </div>
      </footer>
    </div>
  );
}
