/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Klien HTTP terpusat untuk backend API flat cPanel (PHP + MySQL) DATAKU.
 * Default utama dan fallback selalu diarahkan ke https://api-dataku.mkverse.my.id/api.
 */

export const DEFAULT_API_BASE_URL = 'https://api-dataku.mkverse.my.id/api';
const rawBaseUrl = (import.meta.env.VITE_API_BASE_URL || DEFAULT_API_BASE_URL).trim();
export const API_BASE_URL = (rawBaseUrl || DEFAULT_API_BASE_URL).replace(/\/+$/, '');
export const AUTH_TOKEN_KEY = 'dataku_auth_token';

// Daftar endpoint flat cPanel PHP di bawah API_BASE_URL (tanpa trailing slash)
export const API_ENDPOINTS = {
  AUTH_LOGIN: '/auth.php?action=login',
  AUTH_ACTIVATE: '/auth.php?action=activate',
  AUTH_ME: '/auth.php?action=me',
  AUTH_LOGOUT: '/auth.php?action=logout',
  DATABASE_STATUS: '/database.php?action=status',
  SETTING: '/setting.php',
  SAVE: '/save.php',
  IMPORT_DUMP: '/import_dump.php',
  PROJECTS: '/projects.php',
  WEEKS: '/weeks.php',
  TRANSACTIONS: '/transactions.php',
  REORDER: '/reorder.php',
  DELETE: '/delete.php',
  UPLOAD: '/upload.php'
} as const;

let memoryAuthToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;
let handlingUnauthorized = false;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export function clearLocalAuthSession(): void {
  memoryAuthToken = null;
  try {
    localStorage.removeItem(AUTH_TOKEN_KEY);
    localStorage.removeItem('dataku_auth');
    localStorage.removeItem('dataku_user');
    localStorage.removeItem('dataku_mandor_id');
    localStorage.removeItem('dataku_pin');
  } catch {
    // Abaikan jika penyimpanan browser tidak tersedia
  }
}

export function getAuthToken(): string | null {
  if (memoryAuthToken) return memoryAuthToken;
  try {
    const stored = localStorage.getItem(AUTH_TOKEN_KEY);
    if (stored && stored.trim()) {
      memoryAuthToken = stored.trim();
      return memoryAuthToken;
    }
  } catch {
    // Abaikan jika penyimpanan browser tidak tersedia
  }
  return null;
}

export function setAuthToken(token: string | null): void {
  const clean = token && token.trim() ? token.trim() : null;
  memoryAuthToken = clean;
  try {
    if (clean) {
      localStorage.setItem(AUTH_TOKEN_KEY, clean);
    } else {
      localStorage.removeItem(AUTH_TOKEN_KEY);
    }
  } catch {
    // Abaikan jika penyimpanan browser tidak tersedia
  }
}

export function clearAuthToken(): void {
  setAuthToken(null);
}

export class ApiError extends Error {
  status: number;
  code?: string;
  payload?: any;

  constructor(message: string, status = 0, code?: string, payload?: any) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.payload = payload;
  }
}

export function isApiConfigured(): boolean {
  return Boolean(
    API_BASE_URL &&
    (API_BASE_URL.startsWith('http://') || API_BASE_URL.startsWith('https://'))
  );
}

function buildUrl(
  endpoint: string,
  params?: Record<string, string | number | boolean | undefined | null>
): string {
  const normalizedPath = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const url = new URL(`${API_BASE_URL}${normalizedPath}`);
  if (params) {
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') {
        url.searchParams.set(key, String(value));
      }
    });
  }
  return url.toString();
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  params?: Record<string, string | number | boolean | undefined | null>;
  body?: any;
  headers?: Record<string, string>;
  timeoutMs?: number;
  skipAuth?: boolean;
  skipMethodOverrideHeader?: boolean;
}

export async function apiRequest<T = any>(endpoint: string, options: RequestOptions = {}): Promise<T> {
  const {
    method = 'GET',
    params,
    body,
    headers = {},
    timeoutMs = 20000,
    skipAuth = false,
    skipMethodOverrideHeader = false
  } = options;

  const requestedMethod = method.toUpperCase() as 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  const isOverriddenMethod =
    requestedMethod === 'PUT' || requestedMethod === 'PATCH' || requestedMethod === 'DELETE';
  const wireMethod: 'GET' | 'POST' = requestedMethod === 'GET' ? 'GET' : 'POST';

  const finalParams = isOverriddenMethod
    ? { ...(params || {}), _method: requestedMethod }
    : params;

  const url = buildUrl(endpoint, finalParams);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const reqHeaders: Record<string, string> = {
    Accept: 'application/json',
    ...headers
  };

  if (isOverriddenMethod && !skipMethodOverrideHeader) {
    reqHeaders['X-HTTP-Method-Override'] = requestedMethod;
  }

  if (!skipAuth) {
    const token = getAuthToken();
    if (token) {
      reqHeaders.Authorization = `Bearer ${token}`;
    }
  }

  let fetchBody: BodyInit | undefined;
  if (body instanceof FormData) {
    if (isOverriddenMethod && !body.has('_method')) {
      body.append('_method', requestedMethod);
    }
    fetchBody = body;
  } else if (wireMethod !== 'GET') {
    reqHeaders['Content-Type'] = 'application/json';
    if (body !== undefined && body !== null && typeof body === 'object' && !Array.isArray(body)) {
      fetchBody = JSON.stringify(
        isOverriddenMethod && !('_method' in body) ? { ...body, _method: requestedMethod } : body
      );
    } else if (body !== undefined) {
      fetchBody = JSON.stringify(body);
    } else if (isOverriddenMethod) {
      fetchBody = JSON.stringify({ _method: requestedMethod });
    }
  }

  try {
    const response = await fetch(url, {
      method: wireMethod,
      headers: reqHeaders,
      body: fetchBody,
      signal: controller.signal
    });

    const contentType = response.headers.get('content-type') || '';
    const isJson = contentType.includes('application/json');
    let parsed: any = null;

    if (isJson) {
      try {
        parsed = await response.json();
      } catch {
        parsed = null;
      }
    } else {
      const text = await response.text();
      if (text) {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = { raw: text };
        }
      }
    }

    const formatServerError = (data: any, fallback: string): string => {
      if (data && typeof data === 'object') {
        const msg = typeof data.message === 'string' ? data.message.trim() : '';
        const errText = typeof data.error === 'string' ? data.error.trim() : '';
        const detailText =
          typeof data.detail === 'string'
            ? data.detail.trim()
            : data.detail && typeof data.detail === 'object'
            ? JSON.stringify(data.detail)
            : '';

        const primary = msg || errText;
        if (primary && detailText && detailText !== primary) {
          return `${primary} (${detailText})`;
        }
        if (primary) return primary;
        if (detailText) return detailText;

        if (typeof data.raw === 'string' && data.raw.trim()) {
          const cleanRaw = data.raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
          if (cleanRaw) {
            return cleanRaw.length > 220 ? `${cleanRaw.slice(0, 220)}...` : cleanRaw;
          }
        }
      }
      return fallback;
    };

    if (!response.ok) {
      // Cegah redirect loop di dalam iframe: bersihkan sesi lokal dan arahkan ke login via state
      if (response.status === 401 && !skipAuth) {
        clearLocalAuthSession();
        if (unauthorizedHandler && !handlingUnauthorized) {
          handlingUnauthorized = true;
          try {
            unauthorizedHandler();
          } finally {
            setTimeout(() => {
              handlingUnauthorized = false;
            }, 300);
          }
        }
      }

      const serverMessage = formatServerError(
        parsed,
        `Permintaan ke server gagal (HTTP ${response.status}).`
      );
      throw new ApiError(serverMessage, response.status, String(response.status), parsed);
    }

    if (parsed && typeof parsed === 'object' && parsed.success === false) {
      throw new ApiError(
        formatServerError(parsed, 'Server menolak permintaan.'),
        response.status,
        'API_REJECTED',
        parsed
      );
    }

    return parsed as T;
  } catch (err: any) {
    if (err instanceof ApiError) {
      throw err;
    }
    if (err?.name === 'AbortError') {
      throw new ApiError('Koneksi ke server cPanel melewati batas waktu (timeout).', 408, 'TIMEOUT');
    }
    throw new ApiError(
      'Gagal menghubungi server API cPanel. Periksa koneksi internet atau konfigurasi CORS server.',
      0,
      'NETWORK_ERROR',
      err
    );
  } finally {
    clearTimeout(timer);
  }
}

export const apiClient = {
  baseUrl: API_BASE_URL,
  endpoints: API_ENDPOINTS,
  getToken: getAuthToken,
  setToken: setAuthToken,
  clearToken: clearAuthToken,
  clearSession: clearLocalAuthSession,
  setUnauthorizedHandler,
  isConfigured: isApiConfigured,

  get<T = any>(
    endpoint: string,
    params?: RequestOptions['params'],
    options?: Omit<RequestOptions, 'method' | 'params' | 'body'>
  ) {
    return apiRequest<T>(endpoint, { ...options, method: 'GET', params });
  },

  post<T = any>(endpoint: string, body?: any, options?: Omit<RequestOptions, 'method' | 'body'>) {
    return apiRequest<T>(endpoint, { ...options, method: 'POST', body });
  },

  put<T = any>(
    endpoint: string,
    body?: any,
    params?: RequestOptions['params'],
    options?: Omit<RequestOptions, 'method' | 'body' | 'params'>
  ) {
    return apiRequest<T>(endpoint, { ...options, method: 'PUT', params, body });
  },

  patch<T = any>(
    endpoint: string,
    body?: any,
    params?: RequestOptions['params'],
    options?: Omit<RequestOptions, 'method' | 'body' | 'params'>
  ) {
    return apiRequest<T>(endpoint, { ...options, method: 'PATCH', params, body });
  },

  delete<T = any>(endpoint: string, params?: RequestOptions['params'], body?: any) {
    return apiRequest<T>(endpoint, { method: 'DELETE', params, body });
  },

  upload<T = any>(endpoint: string, formData: FormData, params?: RequestOptions['params']) {
    return apiRequest<T>(endpoint, { method: 'POST', body: formData, params, timeoutMs: 45000 });
  },

  // Helper autentikasi, status database, & import dump cPanel flat
  authLogin<T = any>(payload: { email: string; password: string }) {
    return apiRequest<T>(API_ENDPOINTS.AUTH_LOGIN, { method: 'POST', body: payload, skipAuth: true });
  },

  authActivate<T = any>(payload: {
    email: string;
    password: string;
    full_name?: string;
    activation_code?: string;
  }) {
    return apiRequest<T>(API_ENDPOINTS.AUTH_ACTIVATE, { method: 'POST', body: payload, skipAuth: true });
  },

  authMe<T = any>() {
    return apiRequest<T>(API_ENDPOINTS.AUTH_ME, { method: 'GET' });
  },

  authLogout<T = any>() {
    return apiRequest<T>(API_ENDPOINTS.AUTH_LOGOUT, { method: 'POST' });
  },

  databaseStatus<T = any>() {
    return apiRequest<T>(API_ENDPOINTS.DATABASE_STATUS, { method: 'GET' });
  },

  importDump<T = any>(payload: any) {
    return apiRequest<T>(API_ENDPOINTS.IMPORT_DUMP, {
      method: 'POST',
      body: payload,
      timeoutMs: 60000
    });
  },

  deleteEntity<T = any>(entity: string, id: string, hard = true) {
    return apiRequest<T>(API_ENDPOINTS.DELETE, {
      method: 'POST',
      body: { entity, id, hard }
    });
  },

  extractArray<T = any>(response: any, fallbackKey?: string): T[] {
    if (Array.isArray(response)) return response as T[];
    if (response && typeof response === 'object') {
      if (fallbackKey && Array.isArray(response[fallbackKey])) {
        return response[fallbackKey] as T[];
      }
      if (Array.isArray(response.data)) return response.data as T[];
      if (fallbackKey && response.data && Array.isArray(response.data[fallbackKey])) {
        return response.data[fallbackKey] as T[];
      }
    }
    return [];
  },

  extractItem<T = any>(response: any, fallbackKey?: string): T | null {
    if (!response || typeof response !== 'object') return null;
    if (fallbackKey && response[fallbackKey] && typeof response[fallbackKey] === 'object') {
      return response[fallbackKey] as T;
    }
    if (response.data && typeof response.data === 'object' && !Array.isArray(response.data)) {
      return response.data as T;
    }
    if (!Array.isArray(response) && !('raw' in response)) {
      return response as T;
    }
    return null;
  }
};
