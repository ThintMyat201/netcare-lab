import axios, { AxiosError, AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import { ApiErrorBody, User } from './types';

export type { User } from './types';

export const api = axios.create({
  baseURL: `${process.env.REACT_APP_BACKEND_URL}/api`,
  withCredentials: true,
  timeout: 12000,
  headers: { 'X-Atlas-Request': '1' },
});

// Session tokens. The server also sets httpOnly cookies; these copies cover browsers that block
// third-party cookies (the API and the site are on different domains).
const TOKEN_KEYS = { access: 'atlas_token', refresh: 'atlas_refresh_token' } as const;
type TokenKind = keyof typeof TOKEN_KEYS;
export type SessionTokens = { token?: string; access_token?: string; refresh_token?: string };

export const readToken = (kind: TokenKind): string | null => {
  try {
    return sessionStorage.getItem(TOKEN_KEYS[kind]) || localStorage.getItem(TOKEN_KEYS[kind]);
  } catch {
    return null; // storage blocked (private mode): the cookies still work
  }
};

const writeToken = (kind: TokenKind, value: string) => {
  try {
    sessionStorage.setItem(TOKEN_KEYS[kind], value);
    localStorage.setItem(TOKEN_KEYS[kind], value);
  } catch {
    // storage blocked: the cookies still work
  }
};

export const storeTokens = ({ token, access_token, refresh_token }: SessionTokens) => {
  const access = token || access_token;
  if (access) writeToken('access', access);
  if (refresh_token) writeToken('refresh', refresh_token);
};

export const clearTokens = () => {
  try {
    for (const key of Object.values(TOKEN_KEYS)) {
      sessionStorage.removeItem(key);
      localStorage.removeItem(key);
    }
  } catch {
    // storage blocked: nothing was stored
  }
};

/** Exchange the refresh token (cookie, or the stored copy) for a new access token. */
export const refreshSession = () => {
  const refreshToken = readToken('refresh');
  const headers: Record<string, string> = refreshToken
    ? { 'X-Refresh-Token': refreshToken, Authorization: `Bearer ${refreshToken}` }
    : {};
  return api.post<User & SessionTokens>('/auth/refresh', {}, { headers });
};

api.interceptors.request.use(config => {
  const token = readToken('access');
  if (token && !config.headers.Authorization) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// An expired access token is renewed once, then the request is retried; concurrent 401s share one refresh.
let refreshing: Promise<AxiosResponse<User & SessionTokens>> | null = null;
api.interceptors.response.use(
  r => r,
  async (error: AxiosError) => {
    const config = error.config as (InternalAxiosRequestConfig & { _retry?: boolean }) | undefined;
    if (error.response?.status === 401 && config && !config._retry && !config.url?.startsWith('/auth/')) {
      config._retry = true;
      try {
        refreshing = refreshing || refreshSession();
        const res = await refreshing;
        storeTokens(res.data);
        const newToken = res.data?.token || res.data?.access_token;
        if (newToken) config.headers.Authorization = `Bearer ${newToken}`;
        return api(config);
      } catch {
        window.dispatchEvent(new Event('session-expired'));
      } finally {
        refreshing = null;
      }
    }
    return Promise.reject(error);
  },
);

/** The HTTP status of a failed request, or undefined when the server never answered. */
export const errorStatus = (e: unknown): number | undefined => (axios.isAxiosError(e) ? e.response?.status : undefined);

/** "new_password" → "New password", so a validation message says which field it is about. */
const fieldLabel = (loc?: (string | number)[]) => {
  const name = loc?.filter(part => typeof part === 'string' && part !== 'body').pop();
  return typeof name === 'string' ? name.charAt(0).toUpperCase() + name.slice(1).replace(/_/g, ' ') : '';
};

/** A message for the user from a failed request: the server's own words when it answered. */
export function errorText(e: unknown): string {
  if (!axios.isAxiosError<ApiErrorBody>(e)) {
    // Only messages the app wrote itself (plain Error); a TypeError and the like are not for users.
    return e instanceof Error && e.constructor === Error && e.message
      ? e.message
      : 'Something went wrong. Please try again.';
  }
  const d = e.response?.data?.detail;
  if (typeof d === 'string') return d;
  if (Array.isArray(d)) return d.map(x => (fieldLabel(x.loc) ? `${fieldLabel(x.loc)}: ${x.msg}` : x.msg)).join('. ');
  if (e.code === 'ECONNABORTED') return 'The server took too long to answer. It may be waking up; please try again.';
  if (e.response) return `The request failed (error ${e.response.status}). Please try again.`;
  return 'The server is unavailable. Your unsent work is still here. Please try again.';
}
export const CAMPUS_TIMEZONE = 'Asia/Kuala_Lumpur';
export const normalizeTimestamp = (value: string) =>
  /Z|[+-]\d{2}:?\d{2}$/.test(value.trim()) ? value.trim() : `${value.trim()}Z`;
export const time = (value?: string, full = false, withSeconds = false) =>
  value
    ? new Intl.DateTimeFormat('en-MY', {
        timeZone: CAMPUS_TIMEZONE,
        ...(full ? { month: 'short', day: 'numeric' } : {}),
        hour: '2-digit',
        minute: '2-digit',
        ...(withSeconds ? { second: '2-digit' } : {}),
        hour12: false,
      }).format(new Date(normalizeTimestamp(value)))
    : '—';
export const roleLabel = (r: string) =>
  ({ admin: 'Administrator', engineer: 'Network Engineer', assistant: 'IT Assistant' })[r] || r;
