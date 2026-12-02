import axios from 'axios';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api } from '../api/client';

const TOKEN_KEY = 'wt_token';
const EMAIL_KEY = 'wt_email';

interface AuthContextType {
  token: string | null;
  email: string | null;
  canCreateProject: boolean;
  isSystemAdmin: boolean;
  ready: boolean;
  sessionUnavailable: boolean;
  retrySessionValidation: () => void;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextType | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(TOKEN_KEY));
  const [email, setEmail] = useState<string | null>(() => localStorage.getItem(EMAIL_KEY));
  const [canCreateProject, setCanCreateProject] = useState(false);
  const [isSystemAdmin, setIsSystemAdmin] = useState(false);
  const [validatedToken, setValidatedToken] = useState<string | null>(null);
  const [sessionUnavailable, setSessionUnavailable] = useState(false);
  const [validationAttempt, setValidationAttempt] = useState(0);
  const activeToken = useRef(token);
  const ready = !token || token === validatedToken;

  const logout = useCallback(() => {
    activeToken.current = null;
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(EMAIL_KEY);
    setToken(null);
    setEmail(null);
    setCanCreateProject(false);
    setIsSystemAdmin(false);
    setValidatedToken(null);
    setSessionUnavailable(false);
  }, []);

  const retrySessionValidation = useCallback(() => {
    setSessionUnavailable(false);
    setValidationAttempt((attempt) => attempt + 1);
  }, []);

  useEffect(() => {
    const requestId = api.interceptors.request.use((config) => {
      if (activeToken.current) config.headers.set('Authorization', `Bearer ${activeToken.current}`);
      return config;
    });

    const responseId = api.interceptors.response.use(
      (response) => response,
      (error) => {
        // A route can reject other credentials (such as the current password) without invalidating the session.
        if (axios.isAxiosError<{ error?: string }>(error) && error.response?.status === 401 &&
          error.response.data?.error === 'Unauthorized' && activeToken.current &&
          error.config?.headers.get('Authorization') === `Bearer ${activeToken.current}`) {
          logout();
        }
        return Promise.reject(error);
      }
    );

    return () => {
      api.interceptors.request.eject(requestId);
      api.interceptors.response.eject(responseId);
    };
  }, [logout]);

  useEffect(() => {
    if (!token || token === validatedToken) return;
    const controller = new AbortController();

    async function validateSession() {
      try {
        const { data } = await api.get<{ email: string; canCreateProject: boolean; isSystemAdmin: boolean }>('/auth/me', {
          signal: controller.signal,
          timeout: 10_000
        });
        if (controller.signal.aborted || activeToken.current !== token) return;
        localStorage.setItem(EMAIL_KEY, data.email);
        setEmail(data.email);
        setCanCreateProject(Boolean(data.canCreateProject));
        setIsSystemAdmin(Boolean(data.isSystemAdmin));
        setValidatedToken(token);
      } catch (error) {
        if (controller.signal.aborted || activeToken.current !== token) return;
        if (axios.isAxiosError(error) && error.response?.status === 401) logout();
        else setSessionUnavailable(true);
      }
    }

    void validateSession();

    return () => controller.abort();
  }, [token, validatedToken, validationAttempt, logout]);

  const login = async (nextEmail: string, password: string) => {
    const { data } = await api.post<{ token: string; email: string; canCreateProject: boolean; isSystemAdmin: boolean }>('/auth/login', {
      email: nextEmail,
      password
    });

    localStorage.setItem(TOKEN_KEY, data.token);
    localStorage.setItem(EMAIL_KEY, data.email);
    activeToken.current = data.token;
    setToken(data.token);
    setEmail(data.email);
    setCanCreateProject(Boolean(data.canCreateProject));
    setIsSystemAdmin(Boolean(data.isSystemAdmin));
    setValidatedToken(data.token);
  };

  const changePassword = async (currentPassword: string, newPassword: string) => {
    await api.post('/auth/change-password', { currentPassword, newPassword });
  };

  const value = useMemo<AuthContextType>(() => ({
    token,
    email,
    canCreateProject,
    isSystemAdmin,
    ready,
    sessionUnavailable,
    retrySessionValidation,
    login,
    logout,
    changePassword
  }), [token, email, canCreateProject, isSystemAdmin, ready, sessionUnavailable, retrySessionValidation, logout]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return context;
}
