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

export function classifyStorageError(err: unknown): {
  errorCode: StorageErrorCode;
  message: string;
} {
  if (isQuotaExceededError(err)) {
    return {
      errorCode: 'quota',
      message: 'ブラウザの保存容量が上限に達しています。不要なデータを削除するか、銘柄数を減らしてください。',
    };
  }
  const name = err && typeof err === 'object' ? (err as { name?: string }).name : undefined;
  if (name === 'SecurityError') {
    return {
      errorCode: 'unavailable',
      message:
        'ブラウザ設定または表示環境（iframe / プライベートモード等）によりローカルストレージが制限されています。',
    };
  }
  return {
    errorCode: 'unavailable',
    message: 'ローカルストレージにアクセスできません。ブラウザの保存設定をご確認ください。',
  };
}

export function checkLocalStorageAvailability(): StorageAvailability {
  try {
    if (typeof window === 'undefined' && typeof localStorage === 'undefined') {
      return {
        available: false,
        errorCode: 'unavailable',
        message: 'ローカルストレージが利用できない環境です。',
      };
    }
    const store = typeof localStorage !== 'undefined' ? localStorage : window.localStorage;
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
    if (typeof localStorage === 'undefined') {
      return { ok: false, value: null, errorCode: 'unavailable', message: 'ローカルストレージが利用できません。' };
    }
    return { ok: true, value: localStorage.getItem(key) };
  } catch (err) {
    const { errorCode, message } = classifyStorageError(err);
    return { ok: false, value: null, errorCode, message };
  }
}

export function safeSetItem(key: string, value: string): StorageWriteResult {
  try {
    if (typeof localStorage === 'undefined') {
      return { ok: false, errorCode: 'unavailable', message: 'ローカルストレージが利用できません。' };
    }
    localStorage.setItem(key, value);
    return { ok: true };
  } catch (err) {
    const { errorCode, message } = classifyStorageError(err);
    return { ok: false, errorCode, message };
  }
}

export function safeRemoveItem(key: string): StorageWriteResult {
  try {
    if (typeof localStorage === 'undefined') {
      return { ok: false, errorCode: 'unavailable', message: 'ローカルストレージが利用できません。' };
    }
    localStorage.removeItem(key);
    return { ok: true };
  } catch (err) {
    const { errorCode, message } = classifyStorageError(err);
    return { ok: false, errorCode, message };
  }
}
