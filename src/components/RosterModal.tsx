import { useState } from 'react';
import { Check, Loader2, PenLine, Plus, RotateCcw, Search, Trash2, X } from 'lucide-react';
import { INVESTOR_PRESETS, STOCK_CATALOG } from '../game/data';
import { formatYen } from '../game/engine';
import { formatSummaryToJa } from '../game/marketTermsJa';
import { SectorId, StockDefinition } from '../game/types';
import { SectorEmblem } from './SectorEmblem';

interface RosterModalProps {
  selectedIds: string[];
  customStocks: StockDefinition[];
  stockOverrides: Record<string, StockDefinition>;
  hiddenCatalogIds: string[];
  onApply: (nextIds: string[]) => void;
  onAddCustom: (stock: StockDefinition) => void;
  onUpdateStock: (stock: StockDefinition) => void;
  onResetOverride: (id: string) => void;
  onDeleteStock: (id: string) => void;
  onRestoreHiddenCatalog: () => void;
  onClose: () => void;
}

const SECTOR_OPTIONS: Array<{ id: SectorId; label: string; color: string; roleTitle: string }> = [
  { id: 'tech', label: 'テクノロジー・AI', color: '#254E70', roleTitle: 'アタッカー' },
  { id: 'finance', label: '金融・銀行', color: '#4C4A52', roleTitle: 'ストラテジスト' },
  { id: 'infra', label: '自動車・インフラ', color: '#35666B', roleTitle: 'オールラウンダー' },
  { id: 'food', label: '食品・エンタメ', color: '#8E622B', roleTitle: 'タンク' },
  { id: 'energy', label: '商社・資源・金', color: '#185B43', roleTitle: 'サポーター' },
  { id: 'bio', label: '製薬・ヘルスケア', color: '#7A3B5C', roleTitle: 'ヒーラー' },
];

const MARKET_OPTIONS = ['日本株', '米国株', '米国ETF', '投資信託', 'コモディティ', 'カスタム'] as const;

type RiskProfile = 'low' | 'mid' | 'high';

function inferRiskProfile(volatility: number): RiskProfile {
  if (volatility <= 0.075) return 'low';
  if (volatility >= 0.13) return 'high';
  return 'mid';
}

export function RosterModal({
  selectedIds,
  customStocks,
  stockOverrides,
  hiddenCatalogIds,
  onApply,
  onAddCustom,
  onUpdateStock,
  onResetOverride,
  onDeleteStock,
  onRestoreHiddenCatalog,
  onClose,
}: RosterModalProps) {
  const [draftIds, setDraftIds] = useState<string[]>(selectedIds);
  const [tab, setTab] = useState<'catalog' | 'custom'>('catalog');
  const [marketFilter, setMarketFilter] = useState<string>('all');
  const [editingStock, setEditingStock] = useState<StockDefinition | null>(null);

  const [name, setName] = useState('');
  const [ticker, setTicker] = useState('');
  const [marketLabel, setMarketLabel] = useState<string>('カスタム');
  const [sector, setSector] = useState<SectorId>('tech');
  const [priceInput, setPriceInput] = useState('5000');
  const [risk, setRisk] = useState<RiskProfile>('mid');
  const [summaryInput, setSummaryInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupMessage, setLookupMessage] = useState<string | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);

  const effectiveCatalog = STOCK_CATALOG.filter(
    (item) => !hiddenCatalogIds.includes(item.id)
  ).map((item) => stockOverrides[item.id] ?? item);
  const allTargets = [...effectiveCatalog, ...customStocks];
  const filteredTargets =
    marketFilter === 'all'
      ? allTargets
      : allTargets.filter((item) => item.marketLabel === marketFilter);
  const canDeleteAny = allTargets.length > 1;

  const resetFormFields = () => {
    setEditingStock(null);
    setName('');
    setTicker('');
    setMarketLabel('カスタム');
    setSector('tech');
    setPriceInput('5000');
    setRisk('mid');
    setSummaryInput('');
    setFormError(null);
    setLookupMessage(null);
    setLookupError(null);
  };

  const openEditForm = (item: StockDefinition) => {
    setEditingStock(item);
    setName(item.name);
    setTicker(item.ticker);
    setMarketLabel(item.marketLabel);
    setSector(item.sector);
    setPriceInput(String(item.basePrice));
    setRisk(inferRiskProfile(item.volatility));
    setSummaryInput(formatSummaryToJa(item.roleSummary));
    setFormError(null);
    setLookupMessage(null);
    setLookupError(null);
    setTab('custom');
  };

  const handleLookupStock = async () => {
    const query = ticker.trim();
    if (!query || lookupLoading) {
      setLookupError('先にコードまたはティッカーを入力してください（例：7203、9984、MSFT）。');
      setLookupMessage(null);
      return;
    }

    setLookupLoading(true);
    setLookupError(null);
    setLookupMessage(null);
    setFormError(null);

    try {
      const res = await fetch('/api/lookup-stock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query }),
      });
      const data = (await res.json()) as {
        symbol?: string;
        ticker?: string;
        name?: string;
        marketLabel?: string;
        sector?: SectorId;
        priceJpy?: number;
        nativePrice?: number;
        currency?: string;
        usdJpyRate?: number;
        risk?: RiskProfile;
        summary?: string;
        error?: string;
      };

      if (!res.ok || !data.name || !data.priceJpy) {
        setLookupError(data.error ?? '銘柄情報の取得に失敗しました。手入力も可能です。');
        return;
      }

      setTicker(data.ticker ?? query.toUpperCase());
      setName(data.name);
      if (data.marketLabel) setMarketLabel(data.marketLabel);
      if (data.sector) setSector(data.sector);
      setPriceInput(String(data.priceJpy));
      if (data.risk) setRisk(data.risk);
      if (data.summary) setSummaryInput(formatSummaryToJa(data.summary));

      const normalizedTicker = (data.ticker ?? query).trim().toUpperCase().replace(/\.T$/i, '');
      const normalizedName = data.name.trim().toLowerCase();
      const existingMatch = allTargets.find((item) => {
        if (editingStock && item.id === editingStock.id) return false;
        const itemTicker = item.ticker.trim().toUpperCase().replace(/\.T$/i, '');
        if (normalizedTicker && itemTicker && normalizedTicker !== 'MYSTK' && itemTicker === normalizedTicker) {
          return true;
        }
        return item.name.trim().toLowerCase() === normalizedName;
      });

      const fxNote =
        data.currency === 'USD' && typeof data.nativePrice === 'number' && data.usdJpyRate
          ? `（$${data.nativePrice.toLocaleString('en-US')} × 約${data.usdJpyRate}円換算）`
          : '';
      if (existingMatch) {
        const alreadyApplied = selectedIds.includes(existingMatch.id);
        setLookupError(
          `「${existingMatch.name}（${existingMatch.ticker}）」はすでに${
            alreadyApplied ? '適用済み' : '一覧に登録済み'
          }です。多重登録はできません。`
        );
      } else {
        setLookupMessage(
          `${data.name}（${data.symbol ?? data.ticker}）を自動入力しました · 市場：${data.marketLabel} · 株価：${formatYen(data.priceJpy)}${fxNote}`
        );
      }
    } catch {
      setLookupError('検索サーバーへの接続に失敗しました。通信環境をご確認いただくか、手入力してください。');
    } finally {
      setLookupLoading(false);
    }
  };

  const toggleId = (id: string) => {
    setDraftIds((prev) => {
      if (prev.includes(id)) {
        return prev.filter((x) => x !== id);
      }
      return Array.from(new Set([...prev, id]));
    });
  };

  const applyPreset = (ids: string[]) => {
    const validIds = Array.from(new Set(ids.filter((id) => allTargets.some((t) => t.id === id))));
    setDraftIds(validIds);
  };

  const normalizeTickerKey = (raw: string): string =>
    raw.trim().toUpperCase().replace(/\.T$/i, '');

  const findDuplicateStock = (
    rawTicker: string,
    rawName: string,
    excludeId?: string
  ): StockDefinition | undefined => {
    const tickerKey = normalizeTickerKey(rawTicker);
    const nameKey = rawName.trim().toLowerCase();
    return allTargets.find((item) => {
      if (excludeId && item.id === excludeId) return false;
      const itemTickerKey = normalizeTickerKey(item.ticker);
      if (tickerKey && tickerKey !== 'MYSTK' && itemTickerKey && itemTickerKey === tickerKey) {
        return true;
      }
      return Boolean(nameKey) && item.name.trim().toLowerCase() === nameKey;
    });
  };

  const liveDuplicate = !editingStock
    ? findDuplicateStock(ticker, name)
    : findDuplicateStock(ticker, name, editingStock.id);

  const handleCreateCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    const trimmedTicker = ticker.trim().toUpperCase();
    const parsedPrice = Math.round(Number(priceInput));

    if (!trimmedName) {
      setFormError('銘柄名を入力してください。');
      return;
    }
    if (!Number.isFinite(parsedPrice) || parsedPrice < 100 || parsedPrice > 1000000) {
      setFormError('参考株価は 100円 〜 1,000,000円 の間で入力してください。');
      return;
    }

    const dup = findDuplicateStock(trimmedTicker, trimmedName, editingStock?.id);
    if (dup) {
      const alreadyApplied = selectedIds.includes(dup.id);
      setFormError(
        `「${dup.name}（${dup.ticker}）」はすでに${
          alreadyApplied ? '適用済み' : '一覧に登録済み'
        }です。多重登録はできません。`
      );
      return;
    }

    const sectorMeta = SECTOR_OPTIONS.find((s) => s.id === sector) ?? SECTOR_OPTIONS[0];
    const volatility = risk === 'low' ? 0.06 : risk === 'high' ? 0.17 : 0.1;
    const starAttack = risk === 'low' ? 2 : risk === 'high' ? 5 : 3;
    const starDefense = risk === 'low' ? 5 : risk === 'high' ? 2 : 3;

    const defaultSummary = `ユーザー設定銘柄（${sectorMeta.label} · ${
      risk === 'low' ? '安定型' : risk === 'high' ? 'ハイリスク型' : '標準型'
    }）`;

    if (editingStock) {
      const updatedStock: StockDefinition = {
        ...editingStock,
        name: trimmedName,
        ticker: trimmedTicker || editingStock.ticker,
        marketLabel: marketLabel || editingStock.marketLabel,
        sector,
        sectorLabel: sectorMeta.label,
        roleTitle: sectorMeta.roleTitle,
        roleSummary: summaryInput.trim() || defaultSummary,
        basePrice: parsedPrice,
        volatility,
        trendBias: risk === 'high' ? 0.022 : risk === 'mid' ? 0.015 : 0.01,
        accentHex: sectorMeta.color,
        starAttack,
        starDefense,
      };
      onUpdateStock(updatedStock);
      resetFormFields();
      setTab('catalog');
      return;
    }

    const newStock: StockDefinition = {
      id: `custom_${Date.now()}`,
      name: trimmedName,
      ticker: trimmedTicker || 'MYSTK',
      marketLabel: marketLabel || 'カスタム',
      sector,
      sectorLabel: sectorMeta.label,
      roleTitle: sectorMeta.roleTitle,
      roleSummary: summaryInput.trim() || defaultSummary,
      basePrice: parsedPrice,
      volatility,
      trendBias: risk === 'high' ? 0.022 : risk === 'mid' ? 0.015 : 0.01,
      accentHex: sectorMeta.color,
      starAttack,
      starDefense,
      isCustom: true,
    };

    onAddCustom(newStock);
    setDraftIds((prev) => (prev.includes(newStock.id) ? prev : [...prev, newStock.id]));
    resetFormFields();
    setTab('catalog');
  };

  const canSave = draftIds.length >= 1;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#1C1F22]/55 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="roster-modal-title"
    >
      <div className="animate-settle w-full max-w-[880px] max-h-[90vh] bg-white border border-[#E2DCD0] rounded-xl flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E2DCD0] flex items-center justify-between gap-4">
          <div>
            <h2 id="roster-modal-title" className="text-lg font-bold text-[#1C1F22]">
              投資先のカスタマイズ（銘柄数は自由）
            </h2>
            <p className="text-xs text-[#5A6068]">
              1銘柄以上から好きな数だけ選んで組み合わせたり、任意のオリジナル銘柄を追加できます。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="p-2 rounded-lg text-[#5A6068] hover:text-[#1C1F22] hover:bg-[#F5F2EB] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-6 pt-4 pb-3 border-b border-[#EEEAE0] space-y-3 bg-[#FAF8F3]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-[#EAE4D8] rounded-lg">
              <button
                type="button"
                onClick={() => {
                  resetFormFields();
                  setTab('catalog');
                }}
                className={`px-3.5 py-1.5 text-xs font-bold rounded-md transition-colors whitespace-nowrap ${
                  tab === 'catalog' ? 'bg-white text-[#1C1F22] shadow-sm' : 'text-[#5A6068] hover:text-[#1C1F22]'
                }`}
              >
                実在カタログから選ぶ
              </button>
              <button
                type="button"
                onClick={() => {
                  if (tab === 'catalog') {
                    resetFormFields();
                  }
                  setTab('custom');
                }}
                className={`px-3.5 py-1.5 text-xs font-bold rounded-md transition-colors whitespace-nowrap inline-flex items-center gap-1 ${
                  tab === 'custom' ? 'bg-white text-[#1C1F22] shadow-sm' : 'text-[#5A6068] hover:text-[#1C1F22]'
                }`}
              >
                {editingStock ? <PenLine className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                {editingStock ? '銘柄を編集中' : '自分の銘柄を追加'}
              </button>
            </div>
            <div className="flex items-center gap-3">
              {draftIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setDraftIds([])}
                  className="text-[11px] font-medium text-[#5A6068] hover:text-[#B84432] transition-colors whitespace-nowrap"
                >
                  すべて解除
                </button>
              )}
              <span className={`text-xs font-mono font-bold tabular-nums ${canSave ? 'text-[#185B43]' : 'text-[#B84432]'}`}>
                選択中 {draftIds.length} 銘柄
              </span>
            </div>
          </div>

          {tab === 'catalog' && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-[#5A6068]">プリセット：</span>
              {INVESTOR_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyPreset(preset.stockIds)}
                  className="px-3 py-1.5 text-[11px] font-medium border border-[#D8D1C3] bg-white hover:border-[#185B43] rounded-md text-[#1C1F22] transition-colors whitespace-nowrap"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          {tab === 'catalog' ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {['all', '日本株', '米国株', '米国ETF', '投資信託', 'コモディティ', 'カスタム'].map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setMarketFilter(m)}
                      className={`px-2.5 py-1 text-xs rounded-md transition-colors whitespace-nowrap ${
                        marketFilter === m
                          ? 'bg-[#1C1F22] text-white font-medium'
                          : 'text-[#5A6068] hover:bg-[#F2EEE5]'
                      }`}
                    >
                      {m === 'all' ? 'すべて' : m}
                    </button>
                  ))}
                </div>
                {hiddenCatalogIds.length > 0 && (
                  <button
                    type="button"
                    onClick={onRestoreHiddenCatalog}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#254E70] hover:underline whitespace-nowrap"
                  >
                    <RotateCcw className="w-3 h-3" />
                    削除した銘柄を戻す（{hiddenCatalogIds.length}件）
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {filteredTargets.map((item) => {
                  const selected = draftIds.includes(item.id);
                  const isApplied = selectedIds.includes(item.id);
                  return (
                    <div
                      key={item.id}
                      className={`rounded-xl border p-3.5 transition-colors flex flex-col justify-between gap-2 ${
                        selected
                          ? 'border-[#185B43] bg-[#185B43]/[0.05]'
                          : isApplied
                            ? 'border-[#254E70]/35 bg-[#254E70]/[0.03]'
                            : 'border-[#E2DCD0] bg-white'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleId(item.id)}
                        className="text-left flex-1"
                      >
                        <div className="flex items-start justify-between gap-2 mb-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <SectorEmblem sector={item.sector} color={item.accentHex} size={32} />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <p className="text-[11px] text-[#5A6068] truncate">
                                  {item.marketLabel} · {item.ticker}
                                </p>
                                {isApplied && (
                                  <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold bg-[#185B43]/12 text-[#185B43] whitespace-nowrap shrink-0">
                                    適用済み
                                  </span>
                                )}
                              </div>
                              <p className="text-sm font-bold text-[#1C1F22] truncate">{item.name}</p>
                            </div>
                          </div>
                          <div
                            className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 ${
                              selected ? 'bg-[#185B43] text-white' : 'border border-[#C6BEB0]'
                            }`}
                          >
                            {selected && <Check className="w-3 h-3" />}
                          </div>
                        </div>

                        <p className="text-[11px] text-[#5A6068] leading-snug mb-2">
                          {item.sectorLabel} · {item.roleTitle}
                        </p>
                        <div className="flex items-center justify-between text-[11px] tabular-nums font-mono text-[#1C1F22]">
                          <span>{formatYen(item.basePrice)}</span>
                          <span className="text-[#5A6068]">{item.marketLabel === '日本株' && !item.isIndex && !item.isSafeHaven ? '100株単位' : '1株単位'}</span>
                        </div>
                      </button>

                      <div className="pt-1.5 border-t border-[#EEEAE0] flex items-center justify-between gap-2 text-[11px]">
                        <div className="flex items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => openEditForm(item)}
                            className="inline-flex items-center gap-1 font-medium text-[#254E70] hover:underline whitespace-nowrap"
                          >
                            <PenLine className="w-3 h-3" />
                            編集
                          </button>
                          {!item.isCustom && stockOverrides[item.id] && (
                            <button
                              type="button"
                              onClick={() => onResetOverride(item.id)}
                              className="inline-flex items-center gap-1 text-[#5A6068] hover:text-[#1C1F22] hover:underline whitespace-nowrap"
                            >
                              <RotateCcw className="w-3 h-3" />
                              初期値
                            </button>
                          )}
                        </div>

                        <button
                          type="button"
                          disabled={!canDeleteAny}
                          onClick={() => {
                            if (!canDeleteAny) return;
                            setDraftIds((prev) => prev.filter((x) => x !== item.id));
                            if (editingStock?.id === item.id) resetFormFields();
                            onDeleteStock(item.id);
                          }}
                          aria-label={`${item.name} を削除`}
                          title={canDeleteAny ? `${item.name} を削除` : '最低1銘柄は残す必要があります'}
                          className="inline-flex items-center gap-1 text-[#B84432] hover:underline disabled:opacity-40 disabled:cursor-not-allowed disabled:no-underline whitespace-nowrap"
                        >
                          <Trash2 className="w-3 h-3" />
                          削除
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <form onSubmit={handleCreateCustom} className="max-w-lg mx-auto space-y-4">
              {editingStock && (
                <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg border border-[#254E70]/30 bg-[#254E70]/[0.05] text-xs">
                  <span className="font-bold text-[#254E70] truncate">
                    「{editingStock.name}」を編集中
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      resetFormFields();
                      setTab('catalog');
                    }}
                    className="text-[#5A6068] hover:text-[#1C1F22] font-medium whitespace-nowrap shrink-0"
                  >
                    編集をやめる
                  </button>
                </div>
              )}

              <div className="p-3.5 rounded-lg border border-[#E2DCD0] bg-[#FAF8F3] space-y-2">
                <label className="block">
                  <span className="text-xs font-bold text-[#1C1F22] block mb-1">
                    コード / ティッカーで自動検索
                  </span>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={ticker}
                      onChange={(e) => setTicker(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleLookupStock();
                        }
                      }}
                      placeholder="例：7203 / 9984 / MSFT / VOO"
                      className="flex-1 min-w-0 px-3 py-2 text-sm font-mono bg-white border border-[#D4CEC0] rounded-lg focus:outline-none focus:border-[#185B43]"
                    />
                    <button
                      type="button"
                      disabled={lookupLoading}
                      onClick={handleLookupStock}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-[#254E70] hover:bg-[#1D3E59] disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
                    >
                      {lookupLoading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Search className="w-3.5 h-3.5" />
                      )}
                      {lookupLoading ? '検索中...' : '自動入力'}
                    </button>
                  </div>
                </label>
                <p className="text-[11px] text-[#5A6068]">
                  日本株は4桁コード、米国株・ETFはティッカーを入力すると銘柄名・市場区分・現在値を取得します（APIキー不要）。
                </p>
                {lookupMessage && (
                  <p role="status" className="text-[11px] font-medium text-[#185B43] leading-relaxed">
                    {lookupMessage}
                  </p>
                )}
                {lookupError && (
                  <p role="alert" className="text-[11px] font-medium text-[#B84432] leading-relaxed">
                    {lookupError}
                  </p>
                )}
              </div>

              <label className="block">
                <span className="text-xs font-bold text-[#1C1F22] block mb-1">銘柄名 *</span>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="例：ソフトバンクグループ / Microsoft"
                  className="w-full px-3 py-2 text-sm border border-[#D4CEC0] rounded-lg focus:outline-none focus:border-[#185B43]"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-xs font-bold text-[#1C1F22] block mb-1">市場区分</span>
                  <select
                    value={marketLabel}
                    onChange={(e) => setMarketLabel(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#D4CEC0] rounded-lg bg-white focus:outline-none focus:border-[#185B43]"
                  >
                    {MARKET_OPTIONS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block">
                  <span className="text-xs font-bold text-[#1C1F22] block mb-1">業種（イベント連動）</span>
                  <select
                    value={sector}
                    onChange={(e) => setSector(e.target.value as SectorId)}
                    className="w-full px-3 py-2 text-sm border border-[#D4CEC0] rounded-lg bg-white focus:outline-none focus:border-[#185B43]"
                  >
                    {SECTOR_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}（{opt.roleTitle}）
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-xs font-bold text-[#1C1F22] block mb-1">参考株価（円）</span>
                  <input
                    type="number"
                    min={100}
                    max={1000000}
                    step={1}
                    value={priceInput}
                    onChange={(e) => setPriceInput(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-[#D4CEC0] rounded-lg focus:outline-none focus:border-[#185B43]"
                  />
                </label>
                <div>
                  <span className="text-xs font-bold text-[#1C1F22] block mb-1">値動きリスク</span>
                  <div className="grid grid-cols-3 gap-1 p-1 bg-[#F2EEE5] rounded-lg">
                    {(
                      [
                        ['low', '安定'],
                        ['mid', '標準'],
                        ['high', '高変動'],
                      ] as Array<[RiskProfile, string]>
                    ).map(([val, lbl]) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setRisk(val)}
                        className={`py-1.5 text-xs font-medium rounded-md transition-colors ${
                          risk === val ? 'bg-white text-[#1C1F22] shadow-sm font-bold' : 'text-[#5A6068]'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <label className="block">
                <span className="text-xs font-bold text-[#1C1F22] block mb-1">ひとこと特徴・メモ（任意）</span>
                <input
                  type="text"
                  value={summaryInput}
                  onChange={(e) => setSummaryInput(e.target.value)}
                  placeholder="例：値動きが大きく短期売買向きの主力銘柄"
                  maxLength={100}
                  className="w-full px-3 py-2 text-sm border border-[#D4CEC0] rounded-lg focus:outline-none focus:border-[#185B43]"
                />
              </label>

              {liveDuplicate && (
                <p role="alert" className="text-xs text-[#B84432] font-medium">
                  「{liveDuplicate.name}（{liveDuplicate.ticker}）」はすでに
                  {selectedIds.includes(liveDuplicate.id) ? '適用済み' : '一覧に登録済み'}
                  です。多重登録はできません。
                </p>
              )}
              {formError && <p className="text-xs text-[#B84432] font-medium">{formError}</p>}

              <div className="flex items-center gap-2">
                {editingStock && !editingStock.isCustom && stockOverrides[editingStock.id] && (
                  <button
                    type="button"
                    onClick={() => {
                      onResetOverride(editingStock.id);
                      resetFormFields();
                      setTab('catalog');
                    }}
                    className="py-2.5 px-4 text-xs font-bold text-[#5A6068] border border-[#D4CEC0] hover:border-[#1C1F22] hover:text-[#1C1F22] rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    初期値に戻す
                  </button>
                )}
                <button
                  type="submit"
                  disabled={Boolean(liveDuplicate)}
                  className="flex-1 py-2.5 px-4 text-sm font-bold text-white bg-[#185B43] hover:bg-[#124835] disabled:bg-[#CFC8B8] disabled:text-[#6E6A61] disabled:cursor-not-allowed rounded-lg transition-colors"
                >
                  {liveDuplicate
                    ? selectedIds.includes(liveDuplicate.id)
                      ? 'すでに適用済みです'
                      : 'すでに登録済みです'
                    : editingStock
                      ? '変更を保存する'
                      : 'この銘柄を追加して選択枠に入れる'}
                </button>
              </div>
            </form>
          )}
        </div>

        <div className="px-6 py-4 border-t border-[#E2DCD0] bg-[#FAF8F3] flex items-center justify-between gap-4">
          <p className="text-xs text-[#5A6068]">
            {canSave
              ? `この ${draftIds.length} 銘柄でゲームを開始できます。`
              : '1銘柄以上選択してください。'}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-[#1C1F22] border border-[#D4CEC0] hover:border-[#1C1F22] rounded-lg transition-colors"
            >
              キャンセル
            </button>
            <button
              type="button"
              disabled={!canSave}
              onClick={() => {
                onApply(Array.from(new Set(draftIds)));
                onClose();
              }}
              className="px-5 py-2 text-xs font-bold text-white bg-[#185B43] hover:bg-[#124835] disabled:bg-[#CFC8B8] disabled:cursor-not-allowed rounded-lg transition-colors"
            >
              {canSave ? `この ${draftIds.length} 銘柄を適用する` : '銘柄を選択してください'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
