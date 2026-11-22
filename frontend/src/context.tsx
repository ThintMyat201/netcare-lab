import { createContext, ReactNode, useContext, useEffect, useState } from 'react';
import { api, clearTokens, errorStatus, readToken, refreshSession, SessionTokens, storeTokens } from './lib/api';
import { User } from './lib/types';

export type LoginBody = { email: string; password: string } | { role: string };

export interface AuthContextValue {
  user: User | null;
  setUser: (user: User | null) => void;
  updateUser: (updated: Partial<User>) => void;
  ready: boolean;
  login: (body: LoginBody, demo?: boolean) => Promise<void>;
  logout: () => Promise<void>;
}

const STORAGE_KEYS = {
  USER: 'atlas_user',
  LOGGED_OUT: 'atlas-logged-out',
  LEGACY_USER: 'atlas_current_user',
};

export const getStoredUser = (): User | null => {
  try {
    const raw =
      sessionStorage.getItem(STORAGE_KEYS.USER) ||
      localStorage.getItem(STORAGE_KEYS.USER) ||
      localStorage.getItem(STORAGE_KEYS.LEGACY_USER);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.id && parsed.role) {
      return parsed;
    }
  } catch {
    // a corrupt or blocked entry: treat as signed out
  }
  return null;
};

export const saveUserSession = (userData: User & SessionTokens) => {
  storeTokens(userData);
  try {
    const cleanUser: User = {
      id: userData.id,
      name: userData.name,
      email: userData.email,
      role: userData.role,
      active: userData.active,
      scope: userData.scope,
      created_at: userData.created_at,
    };
    const userStr = JSON.stringify(cleanUser);
    sessionStorage.setItem(STORAGE_KEYS.USER, userStr);
    localStorage.setItem(STORAGE_KEYS.USER, userStr);
    localStorage.setItem(STORAGE_KEYS.LEGACY_USER, userStr);
    sessionStorage.removeItem(STORAGE_KEYS.LOGGED_OUT);
  } catch {
    // storage blocked: the session lasts until the tab closes
  }
};

export const clearUserSession = () => {
  clearTokens();
  try {
    sessionStorage.removeItem(STORAGE_KEYS.USER);
    localStorage.removeItem(STORAGE_KEYS.USER);
    localStorage.removeItem(STORAGE_KEYS.LEGACY_USER);
  } catch {
    // storage blocked: nothing was stored
  }
};

const Context = createContext<AuthContextValue>(null);
export const useAuth = () => useContext(Context);

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [user, setUser] = useState<User | null>(() => {
    // If explicitly marked as logged out, do not auto-restore
    if (sessionStorage.getItem(STORAGE_KEYS.LOGGED_OUT) === 'true') {
      return null;
    }
    return getStoredUser();
  });

  const [ready, setReady] = useState(false);

  useEffect(() => {
    let live = true;

    (async () => {
      const isLoggedOut = sessionStorage.getItem(STORAGE_KEYS.LOGGED_OUT) === 'true';
      if (isLoggedOut) {
        if (live) {
          setUser(null);
          setReady(true);
        }
        return;
      }

      const stored = getStoredUser();
      // A first visit, or after signing out: nothing to restore, so go straight to the sign-in page instead of
      // asking the server (that request could only fail with 401 and show as an error in the console).
      if (!stored && !readToken('access') && !readToken('refresh')) {
        if (live) setReady(true);
        return;
      }
      try {
        const r = await api.get<User>('/auth/me');
        if (live) {
          saveUserSession(r.data);
          setUser(r.data);
        }
      } catch (e) {
        const status = errorStatus(e);
        if (status === 401) {
          // The access token expired: try the refresh token before asking the user to sign in again.
          try {
            const refreshed = await refreshSession();
            if (live) {
              saveUserSession(refreshed.data);
              setUser(refreshed.data);
            }
          } catch {
            if (live) {
              clearUserSession();
              setUser(null);
            }
          }
        } else if (stored && (status === undefined || status >= 500)) {
          // The server is waking up or the network dropped: keep the stored session rather than sign out.
          if (live) setUser(stored);
        }
      } finally {
        if (live) setReady(true);
      }
    })();

    const handleSessionExpired = () => {
      clearUserSession();
      setUser(null);
    };

    window.addEventListener('session-expired', handleSessionExpired);
    return () => {
      live = false;
      window.removeEventListener('session-expired', handleSessionExpired);
    };
  }, []);

  // Errors propagate to the sign-in form, which shows them; nothing is logged (the request holds the password).
  const login = async (body: LoginBody, demo = false) => {
    const r = await api.post<User & SessionTokens>(demo ? '/auth/demo' : '/auth/login', body);
    const userData = r.data;
    if (!userData?.id || !userData.role) {
      throw new Error('The server sent an unexpected sign-in response. Please try again.');
    }
    saveUserSession(userData);
    sessionStorage.removeItem(STORAGE_KEYS.LOGGED_OUT);
    setUser(userData);
  };

  const logout = async () => {
    try {
      await api.post('/auth/logout');
    } catch {
      // the server could not be reached: signing out locally is still what the user asked for
    } finally {
      sessionStorage.setItem(STORAGE_KEYS.LOGGED_OUT, 'true');
      clearUserSession();
      setUser(null);
    }
  };

  const updateUser = (updated: Partial<User>) => {
    setUser(prev => {
      if (!prev) return null;
      const merged = { ...prev, ...updated };
      saveUserSession(merged);
      return merged;
    });
  };

  return <Context.Provider value={{ user, setUser, updateUser, ready, login, logout }}>{children}</Context.Provider>;
};
