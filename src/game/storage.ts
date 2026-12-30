export type StorageErrorCode = 'unavailable' | 'quota' | 'parse' | 'unknown';

export interface StorageWriteResult {
  ok: boolean;
  errorCode?: StorageErrorCode;
  message?: string;
}

export interface StorageAvailability {
  available: boolean;
  errorCode?: StorageErrorCode;
  message?: string;
}

const PROBE_KEY = '__kabu_quest_storage_probe__';

export function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: number };
  return (
    e.name === 'QuotaExceededError' ||
    e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    e.code === 22 ||
    e.code === 1014
  );
}

function getLocalStorage(): Storage | null {
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  if (typeof localStorage !== 'undefined') {
    return localStorage;
  }
  return null;
}

function getErrorDetail(err: unknown): { name?: string; detail: string } {
  if (!err || typeof err !== 'object') {
    return { detail: '' };
  }
  const e = err as { name?: unknown; message?: unknown; code?: unknown };
  const name = typeof e.name === 'string' && e.name.trim() ? e.name.trim() : undefined;
  const code = typeof e.code === 'number' ? `code:${e.code}` : '';
  const detail = [name, code].filter(Boolean).join(' / ');
  return { name, detail };
}

export function classifyStorageError(err: unknown): {
  errorCode: StorageErrorCode;
  message: string;
} {
  const { name, detail } = getErrorDetail(err);
  const suffix = detail ? `（${detail}）` : '';

  if (isQuotaExceededError(err)) {
    return {
      errorCode: 'quota',
      message: `ブラウザの保存容量が上限に達しています。不要なサイトデータを削除するか、銘柄数を減らしてください。${suffix}`,
    };
  }
  if (name === 'SecurityError') {
    return {
      errorCode: 'unavailable',
      message: `プライベートブラウズ・Cookie制限・アプリ内ブラウザ／iframe制限（サイト越えトラッキング防止など）によりローカルストレージが制限されています。通常のブラウザタブで直接開くか設定をご確認ください。${suffix}`,
    };
  }
  return {
    errorCode: 'unavailable',
    message: `ローカルストレージにアクセスできません。ブラウザの保存設定・プライベートモードをご確認ください。${suffix}`,
  };
}

export function checkLocalStorageAvailability(): StorageAvailability {
  try {
    const store = getLocalStorage();
    if (!store) {
      return {
        available: false,
        errorCode: 'unavailable',
        message:
          'ローカルストレージが利用できない環境です。プライベートブラウズ・Cookie制限・アプリ内ブラウザをご確認ください。',
      };
    }
    store.setItem(PROBE_KEY, '1');
    const back = store.getItem(PROBE_KEY);
    store.removeItem(PROBE_KEY);
    if (back !== '1') {
      return {
        available: false,
        errorCode: 'unavailable',
        message: 'ローカルストレージへの書き込みが確認できませんでした。',
      };
    }
    return { available: true };
  } catch (err) {
    const { errorCode, message } = classifyStorageError(err);
    return { available: false, errorCode, message };
  }
}

export function safeGetItem(key: string): {
  ok: boolean;
  value: string | null;
  errorCode?: StorageErrorCode;
  message?: string;
} {
  try {
    const store = getLocalStorage();
    if (!store) {
      return { ok: false, value: null, errorCode: 'unavailable', message: 'ローカルストレージが利用できません。' };
    }
    return { ok: true, value: store.getItem(key) };
  } catch (err) {
    const { errorCode, message } = classifyStorageError(err);
    return { ok: false, value: null, errorCode, message };
  }
}

export function safeSetItem(key: string, value: string): StorageWriteResult {
  try {
    const store = getLocalStorage();
    if (!store) {
      return { ok: false, errorCode: 'unavailable', message: 'ローカルストレージが利用できません。' };
    }
    store.setItem(key, value);
    return { ok: true };
  } catch (err) {
    const { errorCode, message } = classifyStorageError(err);
    return { ok: false, errorCode, message };
  }
}

export function safeRemoveItem(key: string): StorageWriteResult {
  try {
    const store = getLocalStorage();
    if (!store) {
      return { ok: false, errorCode: 'unavailable', message: 'ローカルストレージが利用できません。' };
    }
    store.removeItem(key);
    return { ok: true };
  } catch (err) {
    const { errorCode, message } = classifyStorageError(err);
    return { ok: false, errorCode, message };
  }
}
