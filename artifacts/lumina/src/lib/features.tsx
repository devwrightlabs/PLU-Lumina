import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { apiJson } from "./api";

export interface PublicFeaturesResponse {
  flags: Record<string, boolean>;
  degraded: boolean;
  updatedAt: string;
}

export interface FeatureFlagsContextValue {
  flags: Record<string, boolean>;
  loading: boolean;
  degraded: boolean;
  updatedAt: string | null;
  isEnabled: (key: string) => boolean;
  refresh: () => Promise<void>;
}

/** Fail-closed lookup: unknown keys, non-boolean values, or empty maps always return false. */
export function isFeatureEnabled(flags: Record<string, boolean> | null | undefined, key: string): boolean {
  if (!key || typeof key !== "string" || !flags || typeof flags !== "object") return false;
  return Object.prototype.hasOwnProperty.call(flags, key) && flags[key] === true;
}

const DEFAULT_CONTEXT: FeatureFlagsContextValue = {
  flags: {},
  loading: true,
  degraded: false,
  updatedAt: null,
  isEnabled: () => false,
  refresh: async () => {},
};

const FeatureFlagsContext = createContext<FeatureFlagsContextValue>(DEFAULT_CONTEXT);

export function FeatureFlagsProvider({ children }: { children: ReactNode }) {
  const [flags, setFlags] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [degraded, setDegraded] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await apiJson<PublicFeaturesResponse>("/features", { cache: "no-store" });
      const rawFlags = res && typeof res.flags === "object" && res.flags !== null && !Array.isArray(res.flags)
        ? res.flags
        : null;
      if (!rawFlags) {
        setFlags({});
        setDegraded(true);
        setUpdatedAt(null);
        return;
      }
      const clean: Record<string, boolean> = {};
      for (const [k, v] of Object.entries(rawFlags)) {
        clean[k] = v === true;
      }
      setFlags(clean);
      setDegraded(Boolean(res.degraded));
      setUpdatedAt(typeof res.updatedAt === "string" ? res.updatedAt : null);
    } catch {
      // Fail-closed: network, HTTP, or non-JSON/HTML errors leave every flag disabled.
      setFlags({});
      setDegraded(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const value = useMemo<FeatureFlagsContextValue>(
    () => ({
      flags,
      loading,
      degraded,
      updatedAt,
      isEnabled: (key: string) => isFeatureEnabled(flags, key),
      refresh,
    }),
    [flags, loading, degraded, updatedAt, refresh],
  );

  return <FeatureFlagsContext.Provider value={value}>{children}</FeatureFlagsContext.Provider>;
}

export function useFeatures(): FeatureFlagsContextValue {
  return useContext(FeatureFlagsContext);
}

export const useFeatureFlags = useFeatures;

export function FeatureGate({
  flag,
  fallback = null,
  children,
}: {
  flag: string;
  fallback?: ReactNode;
  children: ReactNode;
}) {
  const { loading, isEnabled } = useFeatures();
  if (loading || !isEnabled(flag)) return <>{fallback}</>;
  return <>{children}</>;
}
