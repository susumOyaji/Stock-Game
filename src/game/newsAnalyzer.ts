import type { MarketEvent, SectorId } from './types';

interface KeywordRule {
  keywords: string[];
  globalShift?: number;
  sectorImpacts?: Partial<Record<SectorId, number>>;
  toneHint?: 'bull' | 'bear' | 'theme';
  note: string;
}

const KEYWORD_RULES: KeywordRule[] = [
  {
    keywords: ['AI', '半導体', 'エヌビディア', 'NVIDIA', 'GPU', '生成AI', 'データセンター', 'ハイテク'],
    globalShift: 0.02,
    sectorImpacts: { tech: 0.09, energy: 0.03 },
    toneHint: 'bull',
    note: 'AI・半導体需要の拡大ニュースはテクノロジー株に強い追い風になりやすいです。',
  },
  {
    keywords: ['利上げ', '政策金利', '日銀', 'FRB', '金利上昇', '長期金利', '引き締め'],
    globalShift: -0.015,
    sectorImpacts: { finance: 0.09, tech: -0.05, bio: -0.03 },
    toneHint: 'theme',
    note: '金利上昇は銀行など金融株に追い風になりやすく、成長株・ハイテクにはやや逆風です。',
  },
  {
    keywords: ['利下げ', '金融緩和', '緩和継続'],
    globalShift: 0.035,
    sectorImpacts: { tech: 0.07, bio: 0.04, finance: -0.02 },
    toneHint: 'bull',
    note: '利下げ・金融緩和は株式市場全体、特に成長株の追い風になりやすい材料です。',
  },
  {
    keywords: ['原油', '資源', 'LNG', '商社', '三菱商事', 'エネルギー', '脱炭素', '電力'],
    globalShift: -0.005,
    sectorImpacts: { energy: 0.08, infra: -0.02 },
    toneHint: 'theme',
    note: '資源・エネルギー価格の変動は総合商社や関連銘柄の業績に直結しやすいです。',
  },
  {
    keywords: ['金価格', 'ゴールド', '最高値', '安全資産', '地政学', '有事', '緊張'],
    globalShift: -0.015,
    sectorImpacts: { energy: 0.07, tech: -0.03, finance: -0.02 },
    toneHint: 'bear',
    note: '先行きの不透明感が高まると、安全資産の金（ゴールド）へ資金が向かいやすくなります。',
  },
  {
    keywords: ['自動車', 'トヨタ', 'EV', '関税', '輸出', '為替', '円安', '円高'],
    globalShift: 0,
    sectorImpacts: { infra: 0.05, tech: 0.03 },
    toneHint: 'theme',
    note: '為替や関税・EV動向は自動車や輸出企業（トヨタ・ソニー等）の収益を大きく左右します。',
  },
  {
    keywords: ['新薬', '製薬', '武田', '治験', '承認', '医療', 'ヘルスケア', 'バイオ'],
    globalShift: 0.005,
    sectorImpacts: { bio: 0.09 },
    toneHint: 'theme',
    note: '治験や承認・医療制度のニュースは製薬・ヘルスケア銘柄の値動きに直結します。',
  },
  {
    keywords: ['食品', '値上げ', 'インフレ', '物価', '消費', '賃上げ', 'コカ・コーラ', '味の素'],
    globalShift: 0.005,
    sectorImpacts: { food: 0.06, finance: 0.03 },
    toneHint: 'theme',
    note: '物価上昇や賃上げ局面では価格転嫁力のある生活必需品・食品株が注目されやすいです。',
  },
  {
    keywords: ['鉄道', 'JR', 'インバウンド', '訪日', '観光', '旅客'],
    globalShift: 0.01,
    sectorImpacts: { infra: 0.07, food: 0.04 },
    toneHint: 'bull',
    note: '観光・移動需要の拡大は鉄道インフラや国内消費関連に追い風となります。',
  },
  {
    keywords: ['ゲーム', '任天堂', 'ソニー', 'エンタメ', 'Switch', 'PlayStation'],
    globalShift: 0.005,
    sectorImpacts: { food: 0.06, tech: 0.05 },
    toneHint: 'bull',
    note: 'ヒット作や新作ハード関連の話題はエンタメ・ゲーム銘柄の買い材料になります。',
  },
];

const POSITIVE_WORDS = ['最高', '増益', '好調', '上昇', '急伸', '上回る', '成長', '拡大', '回復', '増配', '黒字', '好決算', '反発', '突破', '堅調'];
const NEGATIVE_WORDS = ['急落', '下落', '減益', '赤字', '下方修正', '悪化', '懸念', '暴落', 'ショック', '破綻', '失速', '低迷', '停滞', '続落', '下回る', '大幅安'];

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function buildHintText(impacts: Partial<Record<SectorId, number>>, tone: MarketEvent['tone']): string {
  const labels: Record<SectorId, string> = {
    tech: 'テクノロジー/AI',
    energy: '商社/資源/金',
    food: '食品/エンタメ',
    bio: '製薬/ヘルスケア',
    infra: '自動車/インフラ',
    finance: '金融/銀行',
  };

  const entries = (Object.entries(impacts) as Array<[SectorId, number]>).sort(
    (a, b) => Math.abs(b[1]) - Math.abs(a[1])
  );
  const up = entries.filter(([, v]) => v >= 0.025).map(([k]) => labels[k]);
  const down = entries.filter(([, v]) => v <= -0.025).map(([k]) => labels[k]);

  if (up.length > 0 && down.length > 0) {
    return `${up.slice(0, 2).join('・')}に追い風 / ${down.slice(0, 2).join('・')}は注意`;
  }
  if (up.length > 0) {
    return `${up.slice(0, 2).join('・')}に注目`;
  }
  if (down.length > 0) {
    return `${down.slice(0, 2).join('・')}の下落リスクに警戒`;
  }
  if (tone === 'bull') return '幅広い業種にやや追い風の地合い';
  if (tone === 'bear') return '守りの銘柄や分散防御を意識する局面';
  return '業種ごとに反応を見極めたいニュース';
}

export interface StockMatchTarget {
  id: string;
  name: string;
  ticker: string;
}

const STOCK_QUERY_MAP: Record<string, string> = {
  toyota: 'トヨタ自動車 株',
  sony: 'ソニーグループ 株',
  smfg: '三井住友FG OR 三井住友フィナンシャル',
  nvda: 'エヌビディア OR NVIDIA',
  orukan: 'オルカン OR 全世界株式',
  takeda: '武田薬品工業 OR 武田薬品',
  sp500: 'S&P500',
  aapl: 'アップル株 OR Apple 決算',
  mitsubishi: '三菱商事 株',
  nintendo: '任天堂 株',
  ajinomoto: '味の素 株',
  jreast: 'JR東日本 株',
  ko: 'コカ・コーラ 決算 OR 株価',
  gold: '金価格 OR ゴールド相場',
};

const STOCK_ALIAS_MAP: Record<string, string[]> = {
  toyota: ['トヨタ自動車', 'トヨタ'],
  sony: ['ソニーグループ', 'ソニー', 'PlayStation'],
  smfg: ['三井住友FG', '三井住友', 'SMBC'],
  nvda: ['NVIDIA', 'エヌビディア'],
  orukan: ['オルカン', '全世界株式', 'オール・カントリー', 'オールカントリー'],
  takeda: ['武田薬品工業', '武田薬品'],
  sp500: ['S&P500', 'S&P 500'],
  aapl: ['Apple', 'アップル', 'iPhone'],
  mitsubishi: ['三菱商事'],
  nintendo: ['任天堂', 'Switch'],
  ajinomoto: ['味の素'],
  jreast: ['JR東日本', '東日本旅客鉄道'],
  ko: ['コカ・コーラ', 'コカコーラ', 'Coca-Cola'],
  gold: ['純金', '金価格', '金先物', 'ゴールド'],
};

const TICKER_ALIAS_MAP: Record<string, string[]> = {
  MSFT: ['マイクロソフト', 'Microsoft'],
  TSLA: ['テスラ', 'Tesla'],
  AMZN: ['アマゾン', 'Amazon'],
  GOOGL: ['アルファベット', 'グーグル', 'Google', 'Alphabet'],
  GOOG: ['アルファベット', 'グーグル', 'Google', 'Alphabet'],
  META: ['メタ・プラットフォームズ', 'メタプラットフォームズ', 'Meta', 'Facebook'],
  NVDA: ['エヌビディア', 'NVIDIA'],
  AAPL: ['アップル', 'Apple', 'iPhone'],
  NFLX: ['ネットフリックス', 'Netflix'],
  AVGO: ['ブロードコム', 'Broadcom'],
  AMD: ['エーエムディー', 'AMD'],
  INTC: ['インテル', 'Intel'],
  PLTR: ['パランティア', 'Palantir'],
  KO: ['コカ・コーラ', 'コカコーラ', 'Coca-Cola'],
  JPM: ['JPモルガン', 'JPMorgan'],
  LLY: ['イーライリリー', 'Eli Lilly'],
  VOO: ['S&P500', 'S&P 500', 'VOO'],
  QQQ: ['NASDAQ', 'ナスダック', 'QQQ'],
  VTI: ['VTI', '全米株式'],
  VT: ['VT', '全世界株式'],
  ACWI: ['オルカン', '全世界株式', 'ACWI'],
  '8306': ['三菱UFJ', 'MUFG'],
  '8316': ['三井住友FG', '三井住友', 'SMBC'],
  '8411': ['みずほFG', 'みずほフィナンシャル', 'みずほ'],
  '9984': ['ソフトバンクグループ', 'ソフトバンクG', 'SBG'],
  '9432': ['NTT', '日本電信電話'],
  '8035': ['東京エレクトロン', '東エレク'],
  '3382': ['セブン&アイ', 'セブン＆アイ'],
  '6857': ['アドバンテスト'],
  '6146': ['ディスコ'],
  '7011': ['三菱重工', '三菱重工業'],
  '7203': ['トヨタ自動車', 'トヨタ'],
  '6758': ['ソニーグループ', 'ソニー'],
  '7974': ['任天堂'],
  '4502': ['武田薬品工業', '武田薬品'],
  '8058': ['三菱商事'],
  '2802': ['味の素'],
  '9020': ['JR東日本', '東日本旅客鉄道'],
  '1540': ['純金', '金価格', 'ゴールド'],
};

const CORPORATE_SUFFIX_RE =
  /(?:,?\s*\b(?:co\.?,?\s*ltd\.?|corp\.?|corporation|inc\.?|incorporated|holdings|holding|group|ltd\.?|llc|plc|gmbh|k\.?k\.?|kabushiki\s*kaisha)\b\.?|[（(]株[）)]|株式会社|ホールディングス株式会社)/gi;

function toFullWidthAscii(text: string): string {
  return text.replace(/[A-Za-z0-9]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) + 0xfee0)
  );
}

function cleanCompanyNameForSearch(rawName: string): string {
  const withoutParens = rawName.replace(/[（(].*?[）)]/g, ' ');
  const withoutSuffix = withoutParens
    .replace(CORPORATE_SUFFIX_RE, ' ')
    .replace(/[,./]+$/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return withoutSuffix || rawName.trim();
}

function extractJapaneseTseCode(rawTicker: string): string {
  const cleaned = rawTicker.trim().toUpperCase().replace(/\.T$/i, '');
  if (/^[0-9]{4}$/.test(cleaned) || /^[0-9]{3}[A-Z]$/.test(cleaned)) {
    return cleaned;
  }
  return '';
}

export function getStockMatchTerms(stock: StockMatchTarget): string[] {
  const terms = new Set<string>();
  const add = (value: string) => {
    const normalized = value.normalize('NFKC').trim().toLowerCase();
    if (normalized.length >= 2) terms.add(normalized);
  };

  const aliases = STOCK_ALIAS_MAP[stock.id];
  if (aliases) {
    aliases.forEach(add);
  }

  const jpCode = extractJapaneseTseCode(stock.ticker);
  const trimmedTicker = stock.ticker.trim().toUpperCase();
  const tickerKey = jpCode || trimmedTicker;
  const tickerAliases = TICKER_ALIAS_MAP[tickerKey];
  if (tickerAliases) {
    tickerAliases.forEach(add);
  }

  const baseName = cleanCompanyNameForSearch(stock.name);
  add(stock.name);
  add(baseName);

  // Also strip common Japanese corporate suffixes like ・ホールディングス / フィナンシャル・グループ
  const shortenedJp = baseName
    .replace(/[・\s]*(?:ホールディングス|フィナンシャル・?グループ|グループ|コーポレーション|ジャパン)$/g, '')
    .trim();
  if (shortenedJp.length >= 2) {
    add(shortenedJp);
  }

  if (jpCode) {
    add(jpCode);
  } else if (/^[A-Z]{2,6}$/.test(trimmedTicker)) {
    add(trimmedTicker);
  }

  return Array.from(terms);
}

export function buildStockSearchQuery(stock: StockMatchTarget): string {
  const mapped = STOCK_QUERY_MAP[stock.id];
  if (mapped) return mapped;

  const baseName = cleanCompanyNameForSearch(stock.name);
  const jpCode = extractJapaneseTseCode(stock.ticker);
  const trimmedTicker = stock.ticker.trim().toUpperCase();
  const tickerKey = jpCode || trimmedTicker;
  const tickerAliases = TICKER_ALIAS_MAP[tickerKey];

  const clauses: string[] = [];
  const pushUnique = (clause: string) => {
    if (clause && !clauses.includes(clause)) clauses.push(clause);
  };

  if (tickerAliases && tickerAliases.length > 0) {
    for (const alias of tickerAliases.slice(0, 2)) {
      pushUnique(alias);
    }
  }

  if (jpCode) {
    if (baseName) {
      pushUnique(`"${baseName}"`);
      if (/^[A-Za-z0-9\s\-&]+$/.test(baseName)) {
        const upper = baseName.toUpperCase();
        if (upper !== baseName) pushUnique(`"${upper}"`);
        const fullWidth = toFullWidthAscii(upper);
        if (fullWidth !== upper) pushUnique(`"${fullWidth}"`);
      }
    }
    pushUnique(`"${jpCode}"`);
    return clauses.join(' OR ');
  }

  if (/^[A-Z]{2,6}$/.test(trimmedTicker)) {
    if (baseName) pushUnique(`"${baseName}"`);
    pushUnique(trimmedTicker);
    return clauses.join(' OR ');
  }

  return `"${baseName}" 株`;
}

/**
 * Returns simple, non-OR Japanese queries suitable for Bing News RSS
 * (Bing returns 0 items for many Japanese queries that contain `OR` operators).
 */
export function buildStockFallbackQueries(stock: StockMatchTarget): string[] {
  const queries: string[] = [];
  const pushUnique = (q: string) => {
    const cleaned = q.trim();
    if (cleaned && !queries.includes(cleaned)) queries.push(cleaned);
  };

  const aliases = STOCK_ALIAS_MAP[stock.id];
  const jpCode = extractJapaneseTseCode(stock.ticker);
  const trimmedTicker = stock.ticker.trim().toUpperCase();
  const tickerAliases = TICKER_ALIAS_MAP[jpCode || trimmedTicker];
  const baseName = cleanCompanyNameForSearch(stock.name);

  if (stock.id === 'gold') {
    pushUnique('金価格');
    pushUnique('ゴールド 相場');
    return queries;
  }
  if (stock.id === 'sp500') {
    pushUnique('S&P500');
    return queries;
  }
  if (stock.id === 'orukan') {
    pushUnique('オルカン');
    pushUnique('全世界株式');
    return queries;
  }
  if (stock.id === 'smfg') {
    pushUnique('三井住友フィナンシャル');
    pushUnique('三井住友FG');
    return queries;
  }

  if (aliases && aliases.length > 0) {
    // Prefer Japanese alias first when present
    const jaAlias = aliases.find((a) => /[^\x00-\x7F]/.test(a)) ?? aliases[0];
    pushUnique(`${jaAlias} 株`);
    pushUnique(jaAlias);
    return queries;
  }

  if (tickerAliases && tickerAliases.length > 0) {
    const jaAlias = tickerAliases.find((a) => /[^\x00-\x7F]/.test(a)) ?? tickerAliases[0];
    pushUnique(`${jaAlias} 株`);
    pushUnique(jaAlias);
  }

  if (baseName) {
    const shortened = baseName
      .replace(/[・\s]*(?:ホールディングス|フィナンシャル・?グループ|グループ)$/g, '')
      .trim();
    pushUnique(`${shortened || baseName} 株`);
    if (shortened && shortened !== baseName) {
      pushUnique(baseName);
    } else {
      pushUnique(baseName);
    }
  }

  if (jpCode) {
    pushUnique(`${jpCode} 株`);
  }

  return queries.slice(0, 3);
}

export function matchStocksInText(
  text: string,
  stocks: StockMatchTarget[]
): { ids: string[]; names: string[] } {
  const lower = text.toLowerCase();
  const ids: string[] = [];
  const names: string[] = [];

  for (const s of stocks) {
    const cleanName = s.name.replace(/[（(].*?[）)]/g, '').trim();
    const aliases = STOCK_ALIAS_MAP[s.id] ?? [cleanName, s.name].filter(Boolean);
    const tickerTerm = /^[A-Za-z]{2,5}$/.test(s.ticker.trim()) ? s.ticker.trim() : '';

    const matched =
      aliases.some((alias) => alias.length >= 2 && lower.includes(alias.toLowerCase())) ||
      (tickerTerm ? new RegExp(`\\b${tickerTerm}\\b`, 'i').test(text) : false);

    if (matched) {
      ids.push(s.id);
      names.push(s.name);
    }
  }

  return { ids, names };
}

export interface AnalyzeHeadlineInput {
  id: string;
  title: string;
  summary?: string;
  dateLabel?: string;
  sourceTitle?: string;
  sourceUrl?: string;
  isRealNews?: boolean;
  /** Optional target names to boost relevance note */
  matchedStocks?: string[];
  matchedStockIds?: string[];
  matchedStockNames?: string[];
}

export function analyzeHeadlineToEvent(input: AnalyzeHeadlineInput): MarketEvent {
  const fullText = `${input.title} ${input.summary ?? ''}`;
  let globalShift = 0;
  const sectorImpacts: Partial<Record<SectorId, number>> = {};
  const matchedNotes: string[] = [];

  let positiveHits = 0;
  let negativeHits = 0;
  for (const w of POSITIVE_WORDS) {
    if (fullText.includes(w)) positiveHits++;
  }
  for (const w of NEGATIVE_WORDS) {
    if (fullText.includes(w)) negativeHits++;
  }

  for (const rule of KEYWORD_RULES) {
    if (rule.keywords.some((kw) => fullText.toLowerCase().includes(kw.toLowerCase()))) {
      globalShift += rule.globalShift ?? 0;
      if (rule.sectorImpacts) {
        for (const [k, v] of Object.entries(rule.sectorImpacts) as Array<[SectorId, number]>) {
          sectorImpacts[k] = clamp((sectorImpacts[k] ?? 0) + v, -0.14, 0.14);
        }
      }
      matchedNotes.push(rule.note);
    }
  }

  // Apply sentiment adjustment
  const sentimentNet = positiveHits - negativeHits;
  if (sentimentNet > 0) {
    globalShift += Math.min(0.05, sentimentNet * 0.02);
  } else if (sentimentNet < 0) {
    globalShift += Math.max(-0.08, sentimentNet * 0.025);
    // Flip overly positive rule impacts downward when headline explicitly reports drop/loss
    for (const k of Object.keys(sectorImpacts) as SectorId[]) {
      const val = sectorImpacts[k] ?? 0;
      if (val > 0 && sentimentNet <= -2) {
        sectorImpacts[k] = clamp(val * -0.5, -0.12, 0.12);
      }
    }
  }

  // Handle yen appreciation explicitly hurting exporters if mentioned
  if (fullText.includes('円高')) {
    sectorImpacts.infra = clamp((sectorImpacts.infra ?? 0) - 0.05, -0.14, 0.14);
    sectorImpacts.tech = clamp((sectorImpacts.tech ?? 0) - 0.03, -0.14, 0.14);
  } else if (fullText.includes('円安')) {
    sectorImpacts.infra = clamp((sectorImpacts.infra ?? 0) + 0.04, -0.14, 0.14);
    sectorImpacts.tech = clamp((sectorImpacts.tech ?? 0) + 0.03, -0.14, 0.14);
  }

  // Ensure every event has subtle realistic movement even for general economy headlines
  if (Object.keys(sectorImpacts).length === 0) {
    const nudge = sentimentNet > 0 ? 0.03 : sentimentNet < 0 ? -0.03 : 0.015;
    sectorImpacts.infra = nudge;
    sectorImpacts.finance = nudge * 0.8;
  }

  globalShift = clamp(globalShift, -0.09, 0.08);
  const isCrash = negativeHits >= 2 && globalShift <= -0.05;

  let tone: MarketEvent['tone'] = 'neutral';
  if (isCrash || globalShift <= -0.025 || negativeHits > positiveHits) {
    tone = 'bear';
  } else if (globalShift >= 0.025 || positiveHits > negativeHits) {
    tone = 'bull';
  } else if (matchedNotes.length > 0) {
    tone = 'theme';
  }

  const cleanTitle = input.title.trim().slice(0, 90);
  const cleanSummary = (input.summary?.trim() || '見出しをもとにしたローカル判定イベントです。').slice(0, 180);
  const analysisNote =
    matchedNotes[0] ??
    (tone === 'bull'
      ? '明るい材料として市場心理を下支えしやすいニュースです。'
      : tone === 'bear'
        ? 'リスク回避の動きが出やすいニュースです。分散投資や金（ゴールド）の耐性を確認できます。'
        : '業種ごとに強弱が分かれやすいニュースです。');

  return {
    id: input.id,
    title: cleanTitle,
    headline: cleanTitle,
    flavor: cleanSummary,
    tone,
    globalShift,
    sectorImpacts,
    hintText: buildHintText(sectorImpacts, tone),
    isCrash,
    isRealNews: input.isRealNews ?? true,
    dateLabel: input.dateLabel,
    sourceTitle: input.sourceTitle,
    sourceUrl: input.sourceUrl,
    analysisNote,
    matchedStockIds: input.matchedStockIds && input.matchedStockIds.length > 0 ? input.matchedStockIds : undefined,
    matchedStockNames:
      input.matchedStockNames && input.matchedStockNames.length > 0 ? input.matchedStockNames : undefined,
  };
}
