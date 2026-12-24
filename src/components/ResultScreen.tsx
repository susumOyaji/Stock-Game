import { useState } from 'react';
import { Check } from 'lucide-react';
import { DIFFICULTY_CONFIG, TROPHY_IMAGE_PATH, formatDurationLabel, formatElapsedPeriod, getLevelFromXp } from '../game/data';
import {
  computeFinalRank,
  formatSignedPct,
  formatSignedYen,
  formatYen,
  getPortfolioSummary,
} from '../game/engine';
import { GameState, SavedHighScore } from '../game/types';
import { PerformanceChart } from './PerformanceChart';

interface ResultScreenProps {
  state: GameState;
  highScore: SavedHighScore | null;
  previousBestClearSeconds?: number | null;
  onPlayAgain: () => void;
  onReturnHome: () => void;
}

export function ResultScreen({
  state,
  highScore,
  onPlayAgain,
  onReturnHome,
}: ResultScreenProps) {
  const [trophyFailed, setTrophyFailed] = useState(false);

  const summary = getPortfolioSummary(state);
  const netProfit = summary.unrealizedProfit;
  const returnPct = summary.returnPct;
  const multiple = summary.multiple;
  const isAllStopLoss = state.gameOverReason === 'all_stop_loss';
  const rank = computeFinalRank(state);
  const levelInfo = getLevelFromXp(state.xp);

  return (
    <div className="min-h-screen bg-[#F5F2EB] text-[#1C1F22]">
      <header className="w-full border-b border-[#E2DCD0] bg-white">
        <div className="max-w-[1100px] mx-auto px-6 h-16 flex items-center justify-between gap-6">
          <button
            type="button"
            onClick={onReturnHome}
            className="text-lg font-bold tracking-tight text-[#1C1F22] whitespace-nowrap shrink-0"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            カブクエスト
          </button>
          <span className="text-xs text-[#5A6068] hidden sm:inline">
            運用 {formatDurationLabel(state.tickCount)} レポート · {DIFFICULTY_CONFIG[state.difficulty].label}
          </span>
          <button
            type="button"
            onClick={onPlayAgain}
            className="px-4 py-2 text-sm font-bold text-white bg-[#185B43] hover:bg-[#124835] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            もう一度プレイ
          </button>
        </div>
      </header>

      <main className="max-w-[1100px] mx-auto px-6 py-10 space-y-8">
        {/* Hero Rank Card */}
        <section className="bg-white border border-[#E2DCD0] rounded-xl p-6 sm:p-8 grid grid-cols-1 md:grid-cols-12 gap-8 items-center">
          <div className="md:col-span-4">
            <div className="aspect-square max-w-[240px] mx-auto overflow-hidden rounded-xl border border-[#E2DCD0] bg-[#ECE7DC]">
              {!trophyFailed ? (
                <img
                  src={TROPHY_IMAGE_PATH}
                  alt="昇る階段をかたどった真鍮とウォールナットのトロフィー"
                  referrerPolicy="no-referrer"
                  onError={() => setTrophyFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center">
                  <span className="text-5xl font-bold text-[#A47A29]" style={{ fontFamily: 'var(--font-display)' }}>
                    {rank.grade}
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="md:col-span-8 space-y-4">
            <p className={`text-xs font-medium ${isAllStopLoss ? 'text-[#B84432]' : 'text-[#A47A29]'}`}>
              {isAllStopLoss
                ? 'ゲームセット（全保有銘柄に損切りフラグ点灯）'
                : '運用終了'}{' '}
              · ランク {rank.grade} · Lv.{levelInfo.level} {levelInfo.title}
            </p>
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[#1C1F22]">
              {rank.title}
            </h1>
            <p className="text-sm text-[#4E545C] leading-relaxed max-w-xl">{rank.comment}</p>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 pt-4 border-t border-[#EEEAE0] tabular-nums">
              <div>
                <p className="text-xs text-[#5A6068] mb-0.5">運用時間</p>
                <p className="text-2xl font-bold font-mono text-[#1C1F22]">
                  {formatElapsedPeriod(state.tickCount)}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#5A6068] mb-0.5">最終評価額 / 倍率</p>
                <p className="text-xl font-bold font-mono text-[#1C1F22]">
                  {multiple !== null ? `${multiple.toFixed(2)}倍` : '—'}
                </p>
                <p className="text-[11px] font-mono text-[#5A6068]">
                  {formatYen(summary.marketValue)} / 取得総額 {formatYen(summary.acquisitionCost)}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#5A6068] mb-0.5">トータル損益</p>
                <p
                  className={`text-xl font-bold font-mono ${
                    netProfit >= 0 ? 'text-[#185B43]' : 'text-[#B84432]'
                  }`}
                >
                  {formatSignedPct(returnPct)}
                </p>
                <p className="text-[11px] font-mono text-[#5A6068]">{formatSignedYen(netProfit)}</p>
              </div>
            </div>
          </div>
        </section>

        {/* Asset Comparison Chart */}
        <section className="bg-white border border-[#E2DCD0] rounded-xl p-6">
          <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 mb-5">
            <h2 className="text-lg font-bold text-[#1C1F22]">
              {formatDurationLabel(state.tickCount)} の資産推移（あなた vs 市場平均 vs 現金のみ）
            </h2>
            <p className="text-xs text-[#5A6068] tabular-nums">
              市場平均最終値：{formatYen(state.benchmarkValue)} · 現金のみ：{formatYen(state.cashOnlyValue)}
            </p>
          </div>
          <PerformanceChart
            assetHistory={state.assetHistory}
            benchmarkHistory={state.benchmarkHistory}
            initialCash={state.initialCash}
            isRealtime={state.mode === 'realtime'}
          />
        </section>

        {/* Detailed Breakdown */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="bg-white border border-[#E2DCD0] rounded-xl p-6 space-y-3">
            <h2 className="text-base font-bold text-[#1C1F22] mb-2">プレイ記録</h2>
            <dl className="divide-y divide-[#F0ECE2] text-sm tabular-nums">
              <div className="py-2.5 flex justify-between">
                <dt className="text-[#5A6068]">売買回数</dt>
                <dd className="font-mono font-bold text-[#1C1F22]">{state.tradeCount} 回</dd>
              </div>
              <div className="py-2.5 flex justify-between">
                <dt className="text-[#5A6068]">売却確定損益</dt>
                <dd
                  className={`font-mono font-bold ${
                    state.totalRealizedProfit >= 0 ? 'text-[#185B43]' : 'text-[#B84432]'
                  }`}
                >
                  {formatSignedYen(state.totalRealizedProfit)}
                </dd>
              </div>
              <div className="py-2.5 flex justify-between">
                <dt className="text-[#5A6068]">1回あたり最大利益</dt>
                <dd className="font-mono font-bold text-[#185B43]">
                  +{formatYen(state.bestSingleTradeProfit)}
                </dd>
              </div>
              <div className="py-2.5 flex justify-between">
                <dt className="text-[#5A6068]">最大下落率（ドローダウン）</dt>
                <dd className="font-mono font-bold text-[#1C1F22]">-{state.maxDrawdownPct.toFixed(1)}%</dd>
              </div>
            </dl>
          </div>

          <div className="bg-white border border-[#E2DCD0] rounded-xl p-6 space-y-4">
            <h2 className="text-base font-bold text-[#1C1F22]">達成したクエスト</h2>
            <div className="space-y-2.5">
              {state.quests.map((q) => (
                <div key={q.id} className="flex items-center gap-2.5 text-sm">
                  <div
                    className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 ${
                      q.completed ? 'bg-[#185B43] text-white' : 'border border-[#C6BEB0]'
                    }`}
                  >
                    {q.completed && <Check className="w-3 h-3" />}
                  </div>
                  <span className={q.completed ? 'font-bold text-[#1C1F22]' : 'text-[#5A6068]'}>
                    {q.title}
                  </span>
                </div>
              ))}
            </div>

            {highScore && (
              <div className="pt-4 border-t border-[#EEEAE0] text-xs text-[#5A6068] tabular-nums">
                最高到達資産：{formatYen(highScore.bestTotalAssets)}（累計 {highScore.gamesPlayed} プレイ）
              </div>
            )}

            <div className="pt-2 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={onPlayAgain}
                className="px-5 py-2.5 text-sm font-bold text-white bg-[#185B43] hover:bg-[#124835] rounded-lg transition-colors"
              >
                もう一度プレイ
              </button>
              <button
                type="button"
                onClick={onReturnHome}
                className="px-5 py-2.5 text-sm font-medium text-[#1C1F22] border border-[#D4CEC0] hover:border-[#1C1F22] rounded-lg transition-colors"
              >
                タイトルに戻る
              </button>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
