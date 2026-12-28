import { OryvenApiError } from "@oryven/api-client";
import type {
  AuthProvidersResponse,
  BootstrapStatusResponse,
  SessionInfo,
  UserProfile,
} from "@oryven/shared";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { resetUnreadCountCache } from "../components/layout/NotificationBell.tsx";
import { resetActiveRemindersCache } from "../hooks/useActiveReminders.ts";
import { resetPluginUiExtensionsCache } from "../hooks/usePluginUiExtensions.ts";
import { type SupportedLocale, useI18n } from "../i18n/I18nContext.tsx";
import { apiClient } from "../lib/api.ts";
import { resetMediaStore } from "../lib/mediaStore.ts";
import { clearUxPrefs } from "../lib/uxPrefs.ts";

function resetUserScopedUiCaches(): void {
  apiClient.invalidateCache();
  resetActiveRemindersCache();
  resetPluginUiExtensionsCache();
  resetUnreadCountCache();
  clearUxPrefs();
  resetMediaStore();
}

export interface AuthContextValue {
  loading: boolean;
  bootstrapStatus: BootstrapStatusResponse | null;
  authProviders: AuthProvidersResponse | null;
  demoMode: boolean;
  demoResetIntervalMinutes: number | null;
  user: UserProfile | null;
  session: SessionInfo | null;
  authError: string | null;
  sessionExpired: boolean;
  refreshAuth: (options?: { silent?: boolean }) => Promise<void>;
  loginDemo: (persona?: "alex" | "maya") => Promise<void>;
  setUserProfile: (updated: UserProfile) => void;
  markSessionExpired: () => void;
  clearSessionExpired: () => void;
  logout: () => Promise<void>;
  logoutAll: () => Promise<void>;
}

const DEMO_LOGGED_OUT_KEY = "oryven.demo.loggedOut";

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [bootstrapStatus, setBootstrapStatus] = useState<BootstrapStatusResponse | null>(null);
  const [authProviders, setAuthProviders] = useState<AuthProvidersResponse | null>(null);
  const [demoMode, setDemoMode] = useState(false);
  const [demoResetIntervalMinutes, setDemoResetIntervalMinutes] = useState<number | null>(null);
  const { setLocale, t, formatApiError } = useI18n();
  const [user, setUser] = useState<UserProfile | null>(null);
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const lastUserIdRef = useRef<string | null>(null);

  const refreshAuth = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!options?.silent) {
        setLoading(true);
      }
      setAuthError(null);
      try {
        const [bootstrap, providers, systemInfo, meResult] = await Promise.all([
          apiClient.getBootstrapStatus(),
          apiClient.getAuthProviders().catch(() => null),
          apiClient.getSystemInfo().catch(() => null),
          apiClient.getMe().then(
            (data) => ({ ok: true as const, data }),
            (err) => ({ ok: false as const, err }),
          ),
        ]);
        const isDemo = Boolean(systemInfo?.demoMode);
        setDemoMode(isDemo);
        setDemoResetIntervalMinutes(
          typeof systemInfo?.demoResetIntervalMinutes === "number"
            ? systemInfo.demoResetIntervalMinutes
            : null,
        );
        setBootstrapStatus(bootstrap);
        setAuthProviders(providers);

        if (bootstrap.status === "UNINITIALIZED") {
          if (lastUserIdRef.current !== null) {
            lastUserIdRef.current = null;
            resetUserScopedUiCaches();
          }
          setUser(null);
          setSession(null);
          return;
        }

        if (meResult.ok) {
          const nextUserId = meResult.data.user.id;
          if (lastUserIdRef.current !== null && lastUserIdRef.current !== nextUserId) {
            resetUserScopedUiCaches();
          }
          lastUserIdRef.current = nextUserId;
          setUser(meResult.data.user);
          setSession(meResult.data.session);
          setSessionExpired(false);
          if (
            typeof meResult.data.user.locale === "string" &&
            /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(meResult.data.user.locale)
          ) {
            setLocale(meResult.data.user.locale.toLowerCase() as SupportedLocale);
          }
        } else {
          const err = meResult.err;
          if (err instanceof OryvenApiError && (err.status === 401 || err.status === 403)) {
            const explicitlyLoggedOut = (() => {
              try {
                return window.sessionStorage.getItem(DEMO_LOGGED_OUT_KEY) === "1";
              } catch {
                return false;
              }
            })();

            // In DEMO_MODE, automatically enter an isolated sandbox on first visit
            if (isDemo && !explicitlyLoggedOut) {
              try {
                const demoAuth = await apiClient.createDemoSession("alex");
                resetUserScopedUiCaches();
                lastUserIdRef.current = demoAuth.user.id;
                setUser(demoAuth.user);
                setSession(demoAuth.session);
                setSessionExpired(false);
                return;
              } catch {
                // Fall through to unauthenticated state so user can click "Enter Demo"
              }
            }

            if (lastUserIdRef.current !== null) {
              lastUserIdRef.current = null;
              resetUserScopedUiCaches();
            }
            setUser(null);
            setSession(null);
            const hasStored = (() => {
              try {
                return Boolean(window.localStorage.getItem("oryven.locale"));
              } catch {
                return false;
              }
            })();
            const browserLang =
              typeof navigator !== "undefined"
                ? (navigator.languages?.[0] ?? navigator.language ?? "").toLowerCase().split("-")[0]
                : "";
            const browserSupported = browserLang === "en" || browserLang === "it";
            const providerLocale = providers?.defaultLocale?.trim().toLowerCase() ?? "";
            const providerLocaleValid = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/.test(providerLocale);
            if (
              !hasStored &&
              providerLocaleValid &&
              (!browserSupported || providerLocale !== "en")
            ) {
              setLocale(providerLocale as SupportedLocale);
            }
          } else {
            throw err;
          }
        }
      } catch (err) {
        setAuthError(formatApiError(err, t("auth.verifyAuthFailed")));
      } finally {
        setLoading(false);
      }
    },
    [setLocale, t, formatApiError],
  );

  useEffect(() => {
    void refreshAuth();
  }, [refreshAuth]);

  useEffect(() => {
    function handleExternalAuthChange() {
      void refreshAuth({ silent: true });
    }
    window.addEventListener("oryven:auth-changed", handleExternalAuthChange);
    return () => {
      window.removeEventListener("oryven:auth-changed", handleExternalAuthChange);
    };
  }, [refreshAuth]);

  const setUserProfile = useCallback((updated: UserProfile) => {
    setUser(updated);
  }, []);

  const markSessionExpired = useCallback(() => {
    lastUserIdRef.current = null;
    resetUserScopedUiCaches();
    setUser(null);
    setSession(null);
    setSessionExpired(true);
  }, []);

  const clearSessionExpired = useCallback(() => {
    setSessionExpired(false);
  }, []);

  const loginDemo = useCallback(async (persona: "alex" | "maya" = "alex") => {
    try {
      window.sessionStorage.removeItem(DEMO_LOGGED_OUT_KEY);
    } catch {
      // Ignore storage errors
    }
    const demoAuth = await apiClient.createDemoSession(persona);
    resetUserScopedUiCaches();
    lastUserIdRef.current = demoAuth.user.id;
    setUser(demoAuth.user);
    setSession(demoAuth.session);
    setSessionExpired(false);
    window.dispatchEvent(new CustomEvent("oryven:auth-changed"));
  }, []);

  const logout = useCallback(async () => {
    if (demoMode) {
      try {
        window.sessionStorage.setItem(DEMO_LOGGED_OUT_KEY, "1");
      } catch {
        // Ignore storage errors
      }
    }
    try {
      await apiClient.logout();
    } catch (err) {
      if (!(err instanceof OryvenApiError && err.status === 401)) {
        throw err;
      }
    } finally {
      lastUserIdRef.current = null;
      resetUserScopedUiCaches();
      setUser(null);
      setSession(null);
      setSessionExpired(false);
      window.dispatchEvent(new CustomEvent("oryven:auth-logout"));
    }
  }, [demoMode]);

  const logoutAll = useCallback(async () => {
    try {
      await apiClient.logoutAll();
    } catch (err) {
      if (!(err instanceof OryvenApiError && err.status === 401)) {
        throw err;
      }
    } finally {
      lastUserIdRef.current = null;
      resetUserScopedUiCaches();
      setUser(null);
      setSession(null);
      setSessionExpired(false);
      window.dispatchEvent(new CustomEvent("oryven:auth-logout"));
    }
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      loading,
      bootstrapStatus,
      authProviders,
      demoMode,
      demoResetIntervalMinutes,
      user,
      session,
      authError,
      sessionExpired,
      refreshAuth,
      loginDemo,
      setUserProfile,
      markSessionExpired,
      clearSessionExpired,
      logout,
      logoutAll,
    }),
    [
      loading,
      bootstrapStatus,
      authProviders,
      demoMode,
      demoResetIntervalMinutes,
      user,
      session,
      authError,
      sessionExpired,
      refreshAuth,
      loginDemo,
      setUserProfile,
      markSessionExpired,
      clearSessionExpired,
      logout,
      logoutAll,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}
