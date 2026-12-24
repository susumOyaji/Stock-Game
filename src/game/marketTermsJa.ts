const EXCHANGE_JA_MAP: Record<string, string> = {
  'tokyo stock exchange': '東京証券取引所',
  'tokyo': '東京証券取引所',
  'jpx': '東京証券取引所',
  'tse': '東京証券取引所',
  'osaka exchange': '大阪取引所',
  'osaka': '大阪取引所',
  'nagoya stock exchange': '名古屋証券取引所',
  'nagoya': '名古屋証券取引所',
  'fukuoka stock exchange': '福岡証券取引所',
  'fukuoka': '福岡証券取引所',
  'sapporo securities exchange': '札幌証券取引所',
  'sapporo': '札幌証券取引所',
  'nasdaq': 'ナスダック',
  'nasdaqgs': 'ナスダック',
  'nasdaqgm': 'ナスダック',
  'nasdaqcm': 'ナスダック',
  'nasdaq stock market': 'ナスダック',
  'nyse': 'ニューヨーク証券取引所',
  'new york stock exchange': 'ニューヨーク証券取引所',
  'nysearca': 'NYSEアーカ',
  'nyse american': 'NYSEアメリカン',
  'bats': 'BATS取引所',
  'cboe': 'CBOE取引所',
  'arca': 'NYSEアーカ',
  'amex': 'NYSEアメリカン',
  'otc markets': 'OTC市場',
  'other otc': 'OTC市場',
  'hong kong': '香港証券取引所',
  'london': 'ロンドン証券取引所',
  'taiwan': '台湾証券取引所',
  'korea': '韓国取引所',
  'ccy': '為替',
  'cmx': 'COMEX',
};

const INDUSTRY_JA_MAP: Record<string, string> = {
  // Technology & Semiconductors
  'semiconductor equipment & materials': '半導体製造装置・材料',
  'semiconductors': '半導体',
  'software - infrastructure': 'ソフトウェア（インフラ）',
  'software - application': 'ソフトウェア（アプリ）',
  'information technology services': 'ITサービス',
  'computer hardware': 'コンピュータ機器',
  'consumer electronics': '家電・電子機器',
  'electronic components': '電子部品',
  'electronics & computer distribution': '電子機器卸売',
  'communication equipment': '通信機器',
  'scientific & technical instruments': '精密・計測機器',
  'solar': '太陽光発電',
  'internet content & information': 'インターネット情報サービス',
  'internet retail': 'EC・ネット小売',
  'electronic gaming & multimedia': 'ゲーム・マルチメディア',
  // Industrials & Auto
  'auto manufacturers': '自動車メーカー',
  'auto parts': '自動車部品',
  'auto & truck dealerships': '自動車販売',
  'aerospace & defense': '航空宇宙・防衛',
  'specialty industrial machinery': '産業機械',
  'farm & heavy construction machinery': '建機・農機',
  'electrical equipment & parts': '電気機器・部品',
  'engineering & construction': '建設・エンジニアリング',
  'building products & equipment': '建材・設備',
  'conglomerates': '複合企業',
  'industrial distribution': '産業用卸売',
  'railroads': '鉄道',
  'airlines': '航空',
  'marine shipping': '海運',
  'trucking': '陸運',
  'integrated freight & logistics': '総合物流',
  'airports & air services': '空港・航空サービス',
  'consulting services': 'コンサルティング',
  'staffing & employment services': '人材サービス',
  'security & protection services': '警備・保安サービス',
  'waste management': '廃棄物処理',
  'tools & accessories': '工具・関連機器',
  'metal fabrication': '金属加工',
  // Materials, Energy & Chemicals
  'specialty chemicals': '機能性化学',
  'chemicals': '化学',
  'agricultural inputs': '農業資材',
  'steel': '鉄鋼',
  'aluminum': 'アルミニウム',
  'copper': '銅',
  'other industrial metals & mining': '非鉄金属・鉱業',
  'other precious metals & mining': '貴金属・鉱業',
  'gold': '金',
  'silver': '銀',
  'coking coal': '原料炭',
  'lumber & wood production': '木材',
  'paper & paper products': '紙・パルプ',
  'packaging & containers': '包装・容器',
  'building materials': '建築材料',
  'oil & gas integrated': '総合エネルギー',
  'oil & gas e&p': '石油・ガス開発',
  'oil & gas refining & marketing': '石油精製・販売',
  'oil & gas midstream': '石油・ガス輸送',
  'oil & gas equipment & services': '石油・ガス設備',
  'uranium': 'ウラン',
  // Consumer & Food
  'beverages - non-alcoholic': '清涼飲料',
  'beverages - alcoholic': '酒類・アルコール飲料',
  'beverages - brewers': 'ビール・醸造',
  'beverages - wineries & distilleries': 'ワイン・蒸留酒',
  'packaged foods': '加工食品',
  'confectioners': '菓子',
  'food distribution': '食品卸売',
  'grocery stores': 'スーパー・食品小売',
  'farm products': '農産物',
  'household & personal products': '日用品・トイレタリー',
  'tobacco': 'たばこ',
  'restaurants': '外食・レストラン',
  'apparel manufacturing': 'アパレル製造',
  'apparel retail': 'アパレル小売',
  'footwear & accessories': '履物・雑貨',
  'department stores': '百貨店',
  'discount stores': 'ディスカウントストア',
  'specialty retail': '専門小売',
  'home improvement retail': 'ホームセンター',
  'luxury goods': '高級品・ブランド',
  'furnishings, fixtures & appliances': '家具・住宅設備',
  'leisure': 'レジャー',
  'lodging': 'ホテル・宿泊',
  'resorts & casinos': 'リゾート・カジノ',
  'travel services': '旅行サービス',
  'personal services': '個人向けサービス',
  'education & training services': '教育・研修',
  'entertainment': 'エンターテインメント',
  'broadcasting': '放送',
  'publishing': '出版',
  'advertising agencies': '広告代理店',
  'telecom services': '通信サービス',
  // Healthcare & Bio
  'drug manufacturers - general': '総合製薬',
  'drug manufacturers - specialty & generic': '専門・ジェネリック製薬',
  'biotechnology': 'バイオテクノロジー',
  'medical devices': '医療機器',
  'medical instruments & supplies': '医療器具・用品',
  'diagnostics & research': '診断・研究',
  'healthcare plans': '医療保険',
  'medical care facilities': '医療施設',
  'medical distribution': '医薬品卸売',
  'health information services': '医療情報サービス',
  'pharmaceutical retailers': 'ドラッグストア・薬局',
  // Finance & Real Estate
  'banks - diversified': '総合銀行',
  'banks - regional': '地方銀行',
  'capital markets': '証券・資本市場',
  'asset management': '資産運用',
  'credit services': 'クレジット・金融サービス',
  'financial conglomerates': '総合金融',
  'financial data & stock exchanges': '金融情報・取引所',
  'insurance - diversified': '総合保険',
  'insurance - life': '生命保険',
  'insurance - property & casualty': '損害保険',
  'insurance - reinsurance': '再保険',
  'insurance - specialty': '専門保険',
  'insurance brokers': '保険仲介',
  'mortgage finance': '住宅ローン金融',
  'real estate services': '不動産サービス',
  'real estate - development': '不動産開発',
  'real estate - diversified': '総合不動産',
  'reit - diversified': '総合REIT',
  'reit - office': 'オフィスREIT',
  'reit - residential': '住宅REIT',
  'reit - retail': '商業施設REIT',
  'reit - industrial': '物流REIT',
  'reit - healthcare facilities': 'ヘルスケアREIT',
  'reit - hotel & motel': 'ホテルREIT',
  'reit - specialty': '特化型REIT',
  'reit - mortgage': 'モーゲージREIT',
  // Utilities
  'utilities - regulated electric': '電力',
  'utilities - regulated gas': 'ガス',
  'utilities - regulated water': '水道',
  'utilities - renewable': '再生可能エネルギー',
  'utilities - diversified': '総合公益事業',
  'utilities - independent power producers': '独立系発電',
};

export function translateExchangeToJa(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return EXCHANGE_JA_MAP[trimmed.toLowerCase()] ?? trimmed;
}

export function translateIndustryToJa(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return INDUSTRY_JA_MAP[trimmed.toLowerCase()] ?? trimmed;
}

export function formatSummaryToJa(summary: string): string {
  const trimmed = summary.trim();
  if (!trimmed) return '';
  if (!trimmed.includes(' · ')) {
    const asExchange = translateExchangeToJa(trimmed);
    if (asExchange !== trimmed) return asExchange;
    return translateIndustryToJa(trimmed);
  }
  return trimmed
    .split(' · ')
    .map((part) => {
      const ex = translateExchangeToJa(part);
      if (ex !== part.trim()) return ex;
      return translateIndustryToJa(part);
    })
    .join(' · ');
}
