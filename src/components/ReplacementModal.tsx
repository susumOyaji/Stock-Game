import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  ExternalLink,
  Flag,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { getLotSize } from '../game/data';
import { formatSignedPct, formatYen, StopLossInfo } from '../game/engine';
import { formatSummaryToJa } from '../game/marketTermsJa';
import { GroundedSource, SectorId, StockDefinition, StockState } from '../game/types';
import { SectorEmblem } from './SectorEmblem';

export type ReplacePolicy = 'near_budget' | 'same_sector' | 'diversify' | 'defensive' | 'momentum';

export interface FlaggedStockEntry {
  def: StockDefinition;
  stock: StockState;
  info: StopLossInfo;
}

interface ReplacementCandidate {
  ticker: string;
  name: string;
  marketLabel: '日本株' | '米国株' | '米国ETF';
  sector: SectorId;
  risk: 'low' | 'mid' | 'high';
  reason: string;
  nativePrice?: number;
  nativeCurrency?: string;
  dailyChangePct?: number;
  suggestedShares?: number;
  suggestedCostJpy?: number;
  budgetDiffJpy?: number;
}

interface ReplacementModalProps {
  flaggedItems: FlaggedStockEntry[];
  initialTargetId?: string;
  activeStockDefinitions: StockDefinition[];
  allRegisteredStocks: StockDefinition[];
  stopLossPct: number;
  usdJpyRate: number | null;
  onAddStock: (params: {
    newStock: StockDefinition;
    isExistingRegistered: boolean;
  }) => void;
  onClose: () => void;
}

const SECTOR_META: Record<SectorId, { label: string; color: string; roleTitle: string }> = {
  tech: { label: 'テクノロジー・AI', color: '#254E70', roleTitle: 'アタッカー' },
  finance: { label: '金融・銀行', color: '#4C4A52', roleTitle: 'ストラテジスト' },
  infra: { label: '自動車・インフラ', color: '#35666B', roleTitle: 'オールラウンダー' },
  food: { label: '食品・エンタメ', color: '#8E622B', roleTitle: 'タンク' },
  energy: { label: '商社・資源・金', color: '#185B43', roleTitle: 'サポーター' },
  bio: { label: '製薬・ヘルスケア', color: '#7A3B5C', roleTitle: 'ヒーラー' },
};

const POLICY_OPTIONS: Array<{ id: ReplacePolicy; label: string; hint: string }> = [
  { id: 'near_budget', label: '売却額に近い', hint: '売却金額に近い購入額で買える候補' },
  { id: 'same_sector', label: '同業種で乗換', hint: '同じ分野の強い候補' },
  { id: 'diversify', label: '他業種で分散', hint: '下落業種を避けて分散' },
  { id: 'defensive', label: '安定・高配当重視', hint: '低変動・配当利回り重視' },
  { id: 'momentum', label: '上昇・好調重視', hint: '直近の値上がり・勢い重視' },
];

const RISK_LABEL_JA: Record<'low' | 'mid' | 'high', string> = {
  low: '安定',
  mid: '標準',
  high: '高変動',
};

const RISK_BADGE_CLASS: Record<'low' | 'mid' | 'high', string> = {
  low: 'bg-[#185B43]/10 text-[#185B43]',
  mid: 'bg-[#254E70]/10 text-[#254E70]',
  high: 'bg-[#B84432]/10 text-[#B84432]',
};

function normalizeTickerKey(raw: string): string {
  return raw.trim().toUpperCase().replace(/\.T$/i, '');
}

function resolveMarketParam(marketLabel: string): 'jp' | 'us' | 'all' {
  if (marketLabel === '日本株') return 'jp';
  if (marketLabel === '米国株' || marketLabel === '米国ETF') return 'us';
  return 'all';
}

function buildYahooFinanceQuoteUrl(ticker: string, marketLabel: string): string {
  const clean = normalizeTickerKey(ticker);
  if (!clean) return 'https://finance.yahoo.co.jp/';
  if (marketLabel === '日本株') {
    return `https://finance.yahoo.co.jp/quote/${encodeURIComponent(clean)}.T`;
  }
  if (marketLabel === '米国ETF') {
    return `https://finance.yahoo.com/quote/${encodeURIComponent(clean)}`;
  }
  return `https://finance.yahoo.co.jp/quote/${encodeURIComponent(clean)}`;
}

export function ReplacementModal({
  flaggedItems,
  initialTargetId,
  activeStockDefinitions,
  allRegisteredStocks,
  stopLossPct,
  usdJpyRate,
  onAddStock,
  onClose,
}: ReplacementModalProps) {
  const [targetId, setTargetId] = useState<string>(() => {
    if (initialTargetId && flaggedItems.some((f) => f.def.id === initialTargetId)) {
      return initialTargetId;
    }
    return flaggedItems[0]?.def.id ?? '';
  });
  const [policy, setPolicy] = useState<ReplacePolicy>('near_budget');
  const [marketScope, setMarketScope] = useState<'same' | 'all'>('same');
  const [themeInput, setThemeInput] = useState('');
  const [budgetDraft, setBudgetDraft] = useState<string>(() => {
    const init =
      flaggedItems.find((f) => f.def.id === initialTargetId) ?? flaggedItems[0] ?? null;
    if (!init) return '';
    const amount =
      init.stock.shares > 0
        ? Math.round(init.stock.price * init.stock.shares)
        : Math.round(init.stock.price * getLotSize(init.def));
    return String(amount);
  });

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [addedNotice, setAddedNotice] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<ReplacementCandidate[]>([]);
  const [sources, setSources] = useState<GroundedSource[]>([]);
  const [via, setVia] = useState<'gemini_search' | 'yahoo_live' | null>(null);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const [swappingTicker, setSwappingTicker] = useState<string | null>(null);

  const requestSeqRef = useRef(0);

  const activeTarget = useMemo(
    () => flaggedItems.find((f) => f.def.id === targetId) ?? flaggedItems[0] ?? null,
    [flaggedItems, targetId]
  );

  const defaultBudgetJpy = useMemo(() => {
    if (!activeTarget) return 0;
    return activeTarget.stock.shares > 0
      ? Math.round(activeTarget.stock.price * activeTarget.stock.shares)
      : Math.round(activeTarget.stock.price * getLotSize(activeTarget.def));
  }, [activeTarget]);

  const parsedBudgetJpy = useMemo(() => {
    const cleaned = budgetDraft
      .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
      .replace(/[,円\s]/g, '');
    if (!cleaned) return undefined;
    const val = Math.round(Number(cleaned));
    return Number.isFinite(val) && val >= 100 ? val : undefined;
  }, [budgetDraft]);

  const prevTargetIdRef = useRef<string | null>(activeTarget?.def.id ?? null);
  useEffect(() => {
    if (!activeTarget) return;
    if (prevTargetIdRef.current !== activeTarget.def.id) {
      prevTargetIdRef.current = activeTarget.def.id;
      setBudgetDraft(String(defaultBudgetJpy));
    }
  }, [activeTarget, defaultBudgetJpy]);

  const activeExcludeTickers = useMemo(
    () =>
      activeStockDefinitions
        .map((d) => normalizeTickerKey(d.ticker))
        .filter((t) => Boolean(t) && t !== 'MYSTK')
        .slice(0, 30),
    [activeStockDefinitions]
  );

  const findRegisteredMatch = useCallback(
    (ticker: string, name: string): StockDefinition | undefined => {
      const tickerKey = normalizeTickerKey(ticker);
      const nameKey = name.trim().toLowerCase();
      return allRegisteredStocks.find((item) => {
        const itemKey = normalizeTickerKey(item.ticker);
        if (tickerKey && tickerKey !== 'MYSTK' && itemKey && itemKey === tickerKey) return true;
        return Boolean(nameKey) && item.name.trim().toLowerCase() === nameKey;
      });
    },
    [allRegisteredStocks]
  );

  const runExtraction = useCallback(
    async (
      target: FlaggedStockEntry,
      nextPolicy: ReplacePolicy,
      nextMarketScope: 'same' | 'all',
      nextTheme: string,
      nextBudgetJpy?: number
    ) => {
      const seq = ++requestSeqRef.current;
      setLoading(true);
      setError(null);

      try {
        const market = nextMarketScope === 'same' ? resolveMarketParam(target.def.marketLabel) : 'all';
        const style =
          nextPolicy === 'defensive'
            ? 'dividend'
            : nextPolicy === 'momentum'
              ? 'momentum'
              : nextPolicy === 'diversify'
                ? 'value'
                : 'growth';

        const res = await fetch('/api/discover-stocks', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            market,
            style,
            theme: nextTheme.trim(),
            excludeTickers: activeExcludeTickers,
            replaceTarget: {
              ticker: target.def.ticker,
              name: target.def.name,
              sector: target.def.sector,
              marketLabel: target.def.marketLabel,
              dropPct: target.info.diffPctFromCost * 100,
              budgetJpy: nextBudgetJpy,
              usdJpyRate: usdJpyRate ?? 150,
              policy: nextPolicy,
            },
          }),
        });

        const data = (await res.json()) as {
          items?: ReplacementCandidate[];
          sources?: GroundedSource[];
          via?: 'gemini_search' | 'yahoo_live';
          fetchedAt?: string;
          error?: string;
        };

        if (seq !== requestSeqRef.current) return;

        if (!res.ok || !Array.isArray(data.items) || data.items.length === 0) {
          setCandidates([]);
          setSources([]);
          setError(data.error ?? '入替候補を抽出できませんでした。条件を変えて再試行してください。');
          return;
        }

        const activeTickerSet = new Set(activeExcludeTickers);
        const filtered = data.items.filter(
          (item) => !activeTickerSet.has(normalizeTickerKey(item.ticker))
        );
        const finalList = filtered.length > 0 ? filtered : data.items;

        setCandidates(finalList);
        setSources(Array.isArray(data.sources) ? data.sources : []);
        setVia(data.via ?? null);
        setFetchedAt(data.fetchedAt ?? null);
      } catch {
        if (seq !== requestSeqRef.current) return;
        setError('検索サーバーへの接続に失敗しました。通信環境をご確認のうえ再試行してください。');
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [activeExcludeTickers, usdJpyRate]
  );

  useEffect(() => {
    if (!activeTarget) return;
    const effectiveBudget =
      prevTargetIdRef.current !== activeTarget.def.id
        ? defaultBudgetJpy
        : parsedBudgetJpy;
    void runExtraction(activeTarget, policy, marketScope, themeInput, effectiveBudget);
    // Re-extract automatically when target, policy, or marketScope changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTarget?.def.id, policy, marketScope]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTarget || loading) return;
    void runExtraction(activeTarget, policy, marketScope, themeInput, parsedBudgetJpy);
  };

  const handleAddToRoster = async (candidate: ReplacementCandidate) => {
    if (!activeTarget || swappingTicker) return;
    setError(null);
    setAddedNotice(null);

    const tickerKey = normalizeTickerKey(candidate.ticker);
    const alreadyActive = activeStockDefinitions.some(
      (d) =>
        (tickerKey && tickerKey !== 'MYSTK' && normalizeTickerKey(d.ticker) === tickerKey) ||
        d.name.trim().toLowerCase() === candidate.name.trim().toLowerCase()
    );
    if (alreadyActive) {
      setAddedNotice(`「${candidate.name}（${candidate.ticker}）」はすでに選択枠に入っています。`);
      return;
    }

    const existing = findRegisteredMatch(candidate.ticker, candidate.name);
    if (existing) {
      onAddStock({
        newStock: existing,
        isExistingRegistered: true,
      });
      setAddedNotice(
        `「${existing.name}（${existing.ticker}）」を追加して選択枠に入れました。`
      );
      return;
    }

    setSwappingTicker(candidate.ticker);
    try {
      const res = await fetch('/api/lookup-stock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: candidate.ticker }),
      });
      const data = (await res.json()) as {
        ticker?: string;
        name?: string;
        marketLabel?: string;
        sector?: SectorId;
        priceJpy?: number;
        nativePrice?: number;
        currency?: string;
        usdJpyRate?: number;
        risk?: 'low' | 'mid' | 'high';
        summary?: string;
        error?: string;
      };

      if (!res.ok || !data.name || !data.priceJpy) {
        setError(
          `「${candidate.name}（${candidate.ticker}）」の現在価格を取得できませんでした。別の候補をお試しください。`
        );
        return;
      }

      const resolvedTicker = (data.ticker ?? candidate.ticker).trim().toUpperCase();
      const resolvedName = data.name.trim();
      const resolvedExisting = findRegisteredMatch(resolvedTicker, resolvedName);
      if (resolvedExisting) {
        onAddStock({
          newStock: resolvedExisting,
          isExistingRegistered: true,
        });
        setAddedNotice(
          `「${resolvedExisting.name}（${resolvedExisting.ticker}）」を追加して選択枠に入れました。`
        );
        return;
      }

      const resolvedSector: SectorId = data.sector ?? candidate.sector;
      const resolvedRisk: 'low' | 'mid' | 'high' = data.risk ?? candidate.risk;
      const sectorMeta = SECTOR_META[resolvedSector] ?? SECTOR_META.infra;
      const volatility = resolvedRisk === 'low' ? 0.06 : resolvedRisk === 'high' ? 0.17 : 0.1;
      const starAttack = resolvedRisk === 'low' ? 2 : resolvedRisk === 'high' ? 5 : 3;
      const starDefense = resolvedRisk === 'low' ? 5 : resolvedRisk === 'high' ? 2 : 3;
      const summaryText =
        candidate.reason.trim().slice(0, 100) ||
        (data.summary ? formatSummaryToJa(data.summary) : '');

      const newStock: StockDefinition = {
        id: `custom_${Date.now()}_${resolvedTicker.replace(/[^A-Z0-9]/g, '')}`,
        name: resolvedName,
        ticker: resolvedTicker,
        marketLabel: data.marketLabel ?? candidate.marketLabel,
        sector: resolvedSector,
        sectorLabel: sectorMeta.label,
        roleTitle: sectorMeta.roleTitle,
        roleSummary: summaryText || `損切り入替候補（${sectorMeta.label}）`,
        basePrice: data.priceJpy,
        volatility,
        trendBias: resolvedRisk === 'high' ? 0.022 : resolvedRisk === 'mid' ? 0.015 : 0.01,
        accentHex: sectorMeta.color,
        starAttack,
        starDefense,
        isCustom: true,
      };

      onAddStock({
        newStock,
        isExistingRegistered: false,
      });

      const fxNote =
        data.currency === 'USD' && typeof data.nativePrice === 'number' && data.usdJpyRate
          ? `（$${data.nativePrice.toLocaleString('en-US')} × 約${data.usdJpyRate}円）`
          : '';
      setAddedNotice(
        `「${newStock.name}（${newStock.ticker}）」を ${formatYen(newStock.basePrice)}${fxNote} で追加して選択枠に入れました。`
      );
    } catch {
      setError(`「${candidate.name}」の価格取得中に通信エラーが発生しました。`);
    } finally {
      setSwappingTicker(null);
    }
  };

  if (!activeTarget) {
    return (
      <div
        className="fixed inset-0 z-50 bg-[#1C1F22]/55 flex items-center justify-center p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="replace-modal-title"
      >
        <div className="w-full max-w-[460px] bg-white border border-[#E2DCD0] rounded-xl p-6 space-y-4">
          <h2 id="replace-modal-title" className="text-base font-bold text-[#1C1F22]">
            損切り株に代わる銘柄を抽出
          </h2>
          <p className="text-xs text-[#5A6068]">現在、損切りラインに到達している銘柄はありません。</p>
          <div className="flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-bold bg-[#1C1F22] text-white rounded-lg"
            >
              閉じる
            </button>
          </div>
        </div>
      </div>
    );
  }

  const targetSectorMeta = SECTOR_META[activeTarget.def.sector];

  return (
    <div
      className="fixed inset-0 z-50 bg-[#1C1F22]/55 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="replace-modal-title"
    >
      <div className="animate-settle w-full max-w-[860px] max-h-[90vh] bg-white border border-[#E2DCD0] rounded-xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#E2DCD0] flex items-start justify-between gap-4">
          <div>
            <h2
              id="replace-modal-title"
              className="text-lg font-bold text-[#1C1F22] flex items-center gap-2"
            >
              <ArrowLeftRight className="w-4 h-4 text-[#B84432]" />
              損切り株に代わる銘柄を抽出
            </h2>
            <p className="text-xs text-[#5A6068] mt-0.5">
              損切りライン（-{stopLossPct}%）到達銘柄の代わりとなる候補を市場データから抽出し、そのまま選択枠に追加できます。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="p-2 rounded-lg text-[#5A6068] hover:text-[#1C1F22] hover:bg-[#F5F2EB] transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Multiple flagged stocks selector */}
          {flaggedItems.length > 1 && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-bold text-[#5A6068]">
                入替対象の損切り銘柄（{flaggedItems.length}件）
              </p>
              <div className="flex flex-wrap gap-2">
                {flaggedItems.map((item) => {
                  const selected = item.def.id === activeTarget.def.id;
                  return (
                    <button
                      key={item.def.id}
                      type="button"
                      onClick={() => setTargetId(item.def.id)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-bold transition-colors tabular-nums ${
                        selected
                          ? 'border-[#B84432] bg-[#B84432]/[0.08] text-[#B84432]'
                          : 'border-[#E2DCD0] bg-white text-[#1C1F22] hover:border-[#B84432]/50'
                      }`}
                    >
                      <Flag className="w-3 h-3" />
                      <span>{item.def.name}</span>
                      <span className="font-mono text-[11px]">
                        ({(item.info.diffPctFromCost * 100).toFixed(1)}%)
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Selected Target Summary */}
          <div className="p-4 rounded-xl border border-[#B84432]/35 bg-[#B84432]/[0.04] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <SectorEmblem sector={activeTarget.def.sector} color={activeTarget.def.accentHex} size={36} />
                <div className="min-w-0">
                  <p className="text-[11px] text-[#5A6068] truncate font-mono">
                    {activeTarget.def.marketLabel} · {activeTarget.def.ticker} · {targetSectorMeta.label}
                  </p>
                  <p className="text-base font-bold text-[#1C1F22] truncate">{activeTarget.def.name}</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-4 text-right tabular-nums">
                <div>
                  <p className="text-[10px] text-[#5A6068]">
                    {activeTarget.stock.shares > 0 ? '売却予定額' : '1単元目安'}
                  </p>
                  <p className="text-sm font-mono font-bold text-[#1C1F22]">
                    {formatYen(defaultBudgetJpy)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] text-[#5A6068]">現在値 / 取得単価</p>
                  <p className="text-xs font-mono font-bold text-[#1C1F22]">
                    {formatYen(activeTarget.stock.price)} / {formatYen(activeTarget.stock.avgCost)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] text-[#5A6068]">取得単価比</p>
                  <p className="text-sm font-mono font-bold text-[#B84432]">
                    {(activeTarget.info.diffPctFromCost * 100).toFixed(1)}%
                  </p>
                </div>
              </div>
            </div>

          </div>

          {/* Extraction Policy & Controls */}
          <form
            onSubmit={handleSearchSubmit}
            className="p-4 rounded-xl border border-[#E2DCD0] bg-[#FAF8F3] space-y-3"
          >
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
              <div className="md:col-span-8 space-y-1.5">
                <span className="text-[11px] font-bold text-[#5A6068] block">抽出方針</span>
                <div className="flex flex-wrap gap-1.5">
                  {POLICY_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setPolicy(opt.id)}
                      title={opt.hint}
                      className={`px-3 py-1.5 text-xs rounded-md transition-colors whitespace-nowrap ${
                        policy === opt.id
                          ? 'bg-[#185B43] text-white font-bold'
                          : 'bg-white border border-[#D8D1C3] text-[#1C1F22] hover:border-[#185B43]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="md:col-span-4 space-y-1.5">
                <span className="text-[11px] font-bold text-[#5A6068] block">対象市場</span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setMarketScope('same')}
                    className={`flex-1 px-2.5 py-1.5 text-xs rounded-md transition-colors whitespace-nowrap ${
                      marketScope === 'same'
                        ? 'bg-[#1C1F22] text-white font-bold'
                        : 'bg-white border border-[#D8D1C3] text-[#1C1F22] hover:border-[#185B43]'
                    }`}
                  >
                    {resolveMarketParam(activeTarget.def.marketLabel) === 'jp'
                      ? '日本株のみ'
                      : resolveMarketParam(activeTarget.def.marketLabel) === 'us'
                        ? '米国株・ETF'
                        : '全市場'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setMarketScope('all')}
                    className={`flex-1 px-2.5 py-1.5 text-xs rounded-md transition-colors whitespace-nowrap ${
                      marketScope === 'all'
                        ? 'bg-[#1C1F22] text-white font-bold'
                        : 'bg-white border border-[#D8D1C3] text-[#1C1F22] hover:border-[#185B43]'
                    }`}
                  >
                    日米から
                  </button>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
              <label className="sm:col-span-4 block">
                <span className="text-[11px] font-bold text-[#5A6068] flex items-center justify-between gap-2 mb-1">
                  <span>予算目安（円）</span>
                  {parsedBudgetJpy !== defaultBudgetJpy && (
                    <button
                      type="button"
                      onClick={() => setBudgetDraft(String(defaultBudgetJpy))}
                      className="text-[10px] font-medium text-[#254E70] hover:underline whitespace-nowrap"
                    >
                      {activeTarget.stock.shares > 0 ? '売却額に戻す' : '1単元に戻す'}
                    </button>
                  )}
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={budgetDraft}
                  onChange={(e) => setBudgetDraft(e.target.value)}
                  placeholder="例：250000"
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-[#D4CEC0] rounded-lg focus:outline-none focus:border-[#185B43]"
                />
              </label>
              <label className="sm:col-span-6 block">
                <span className="text-[11px] font-bold text-[#5A6068] block mb-1">
                  絞り込みキーワード（任意）
                </span>
                <input
                  type="text"
                  value={themeInput}
                  onChange={(e) => setThemeInput(e.target.value)}
                  placeholder="例：高配当、半導体、ディフェンシブ"
                  maxLength={80}
                  className="w-full px-3 py-2 text-sm bg-white border border-[#D4CEC0] rounded-lg focus:outline-none focus:border-[#185B43]"
                />
              </label>
              <button
                type="submit"
                disabled={loading}
                className="sm:col-span-2 inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#185B43] hover:bg-[#124835] disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 h-[38px]"
              >
                {loading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : candidates.length > 0 ? (
                  <RefreshCw className="w-3.5 h-3.5" />
                ) : (
                  <Search className="w-3.5 h-3.5" />
                )}
                {loading ? '抽出中...' : '再抽出'}
              </button>
            </div>
            <p className="text-[11px] text-[#5A6068]">
              ※ 日本株は100株単位、米国株・ETFは1株単位で予算目安に近い購入株数と差額を算出します。リスト収録済みの銘柄は除外します。
            </p>
          </form>

          {addedNotice && (
            <p
              role="status"
              className="px-3.5 py-2.5 rounded-lg border border-[#185B43]/30 bg-[#185B43]/[0.06] text-xs font-medium text-[#185B43]"
            >
              {addedNotice}
            </p>
          )}

          {error && (
            <p
              role="alert"
              className="px-3.5 py-2.5 rounded-lg border border-[#B84432]/30 bg-[#B84432]/[0.06] text-xs font-medium text-[#B84432]"
            >
              {error}
            </p>
          )}

          {loading ? (
            <div className="py-12 text-center text-xs text-[#5A6068] space-y-2">
              <Loader2 className="w-6 h-6 animate-spin mx-auto text-[#185B43]" />
              <p>「{activeTarget.def.name}」の代わりとなる候補銘柄を抽出しています…</p>
            </div>
          ) : candidates.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#5A6068] border border-dashed border-[#D8D1C3] rounded-xl bg-white">
              条件に合う入替候補が見つかりませんでした。抽出方針やキーワードを変更して「再抽出」を押してください。
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#5A6068]">
                <span>
                  抽出結果 {candidates.length} 銘柄
                  {via === 'gemini_search'
                    ? ' · Web検索（Gemini + Google検索）'
                    : via === 'yahoo_live'
                      ? ' · Yahoo!ファイナンス / ニュース検索'
                      : ''}
                </span>
                {fetchedAt && (
                  <span className="font-mono tabular-nums">
                    取得{' '}
                    {new Date(fetchedAt).toLocaleTimeString('ja-JP', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {candidates.map((item) => {
                  const sectorMeta = SECTOR_META[item.sector] ?? SECTOR_META.infra;
                  const registered = findRegisteredMatch(item.ticker, item.name);
                  const isAdded = activeStockDefinitions.some(
                    (d) =>
                      normalizeTickerKey(d.ticker) === normalizeTickerKey(item.ticker) ||
                      d.name.trim().toLowerCase() === item.name.trim().toLowerCase()
                  );
                  const isAdding = swappingTicker === item.ticker;
                  const approxJpy =
                    typeof item.nativePrice === 'number'
                      ? item.nativeCurrency === 'USD'
                        ? Math.round(item.nativePrice * (usdJpyRate ?? 150))
                        : Math.round(item.nativePrice)
                      : null;

                  return (
                    <div
                      key={`${item.marketLabel}_${item.ticker}`}
                      className="rounded-xl border border-[#E2DCD0] bg-white p-4 flex flex-col justify-between gap-3"
                    >
                      <div className="space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <SectorEmblem sector={item.sector} color={sectorMeta.color} size={32} />
                            <div className="min-w-0">
                              <p className="text-[11px] text-[#5A6068] truncate font-mono">
                                {item.marketLabel} · {item.ticker}
                              </p>
                              <p className="text-sm font-bold text-[#1C1F22] truncate">{item.name}</p>
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold whitespace-nowrap ${RISK_BADGE_CLASS[item.risk]}`}
                            >
                              {RISK_LABEL_JA[item.risk]}
                            </span>
                            {registered && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-[#254E70]/10 text-[#254E70] whitespace-nowrap">
                                登録済み
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#5A6068] tabular-nums">
                          <span>{sectorMeta.label}</span>
                          {approxJpy !== null && (
                            <span className="font-mono font-semibold text-[#1C1F22]">
                              {formatYen(approxJpy)}
                              {typeof item.dailyChangePct === 'number' && (
                                <span
                                  className={`ml-1.5 ${
                                    item.dailyChangePct >= 0 ? 'text-[#185B43]' : 'text-[#B84432]'
                                  }`}
                                >
                                  ({formatSignedPct(item.dailyChangePct)})
                                </span>
                              )}
                            </span>
                          )}
                        </div>

                        {typeof item.suggestedShares === 'number' &&
                          typeof item.suggestedCostJpy === 'number' && (
                            <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#FAF8F3] border border-[#EAE4D8] text-[11px] tabular-nums">
                              <span className="text-[#1C1F22] font-medium">
                                購入目安{' '}
                                <span className="font-mono font-bold">
                                  {item.suggestedShares.toLocaleString('ja-JP')}株
                                </span>{' '}
                                ={' '}
                                <span className="font-mono font-bold">
                                  {formatYen(item.suggestedCostJpy)}
                                </span>
                              </span>
                              {typeof item.budgetDiffJpy === 'number' && (
                                <span
                                  className={`font-mono font-bold ${
                                    item.budgetDiffJpy <= 0
                                      ? 'text-[#185B43]'
                                      : parsedBudgetJpy && item.budgetDiffJpy <= parsedBudgetJpy * 0.1
                                        ? 'text-[#8F681D]'
                                        : 'text-[#B84432]'
                                  }`}
                                >
                                  {item.budgetDiffJpy === 0
                                    ? 'ぴったり'
                                    : item.budgetDiffJpy < 0
                                      ? `余り ${formatYen(Math.abs(item.budgetDiffJpy))}`
                                      : `差額 +${formatYen(item.budgetDiffJpy)}`}
                                </span>
                              )}
                            </div>
                          )}

                        <p className="text-xs text-[#1C1F22] leading-relaxed">{item.reason}</p>
                      </div>

                      <div className="pt-2 border-t border-[#EEEAE0] flex flex-wrap items-center justify-between gap-2">
                        <a
                          href={buildYahooFinanceQuoteUrl(item.ticker, item.marketLabel)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-bold text-[#254E70] hover:underline whitespace-nowrap"
                        >
                          <span>Yahoo!ファイナンスで確認</span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                        <button
                          type="button"
                          disabled={isAdded || Boolean(swappingTicker)}
                          onClick={() => handleAddToRoster(item)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-md bg-[#185B43] text-white hover:bg-[#124835] disabled:bg-[#EAE4D8] disabled:text-[#6E6A61] disabled:cursor-not-allowed transition-colors whitespace-nowrap"
                        >
                          {isAdding ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : isAdded ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <Plus className="w-3.5 h-3.5" />
                          )}
                          {isAdding
                            ? '実値取得・追加中...'
                            : isAdded
                              ? '選択枠に追加済み'
                              : 'この銘柄を追加して選択枠に入れる'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {sources.length > 0 && (
                <div className="pt-3 border-t border-[#E2DCD0] space-y-1.5">
                  <p className="text-[11px] font-bold text-[#5A6068]">参考出典</p>
                  <ul className="flex flex-wrap gap-x-4 gap-y-1.5">
                    {sources
                      .filter((src) => /^https?:\/\//i.test(src.url))
                      .map((src) => (
                        <li key={src.url} className="min-w-0 max-w-full">
                          <a
                            href={src.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] text-[#254E70] hover:underline break-all"
                          >
                            <span className="truncate max-w-[260px]">{src.title || src.url}</span>
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          </a>
                        </li>
                      ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
