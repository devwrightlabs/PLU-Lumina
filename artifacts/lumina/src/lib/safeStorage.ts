// Browser storage with a per-tab memory fallback. Values stay in browser storage whenever it works,
// so successful writes remain shared across tabs.
export type BrowserStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "clear" | "key" | "length">;

const SESSION_KEY = "lumina-state";

export function createSafeStorage(
  provider: () => BrowserStorage | null | undefined,
  options: { listenForStorageEvents?: boolean } = {},
): BrowserStorage {
  // null is a tombstone for a value that could not be removed from browser storage.
  const fallback = new Map<string, string | null>();
  // The real session value immediately after a failed operation, used to detect later changes by other tabs.
  let sessionBaseline: { known: boolean; value: string | null } | null = null;
  const listening = new WeakSet<object>();

  const dropFallback = (key: string) => {
    fallback.delete(key);
    if (key === SESSION_KEY) sessionBaseline = null;
  };

  const native = (): BrowserStorage => {
    const storage = provider();
    if (!storage) throw new Error("Browser storage is unavailable");
    return storage;
  };

  const onStorage = (event: StorageEvent) => {
    if (!fallback.has(SESSION_KEY)) return;
    if (event.key !== SESSION_KEY && event.key !== null) return;
    try {
      const storage = native();
      if (event.storageArea && event.storageArea !== storage) return;
      storage.getItem(SESSION_KEY);
      dropFallback(SESSION_KEY);
    } catch {
      // Keep the in-memory session while real storage is still unreadable.
    }
  };

  const saveFallback = (key: string, value: string | null) => {
    fallback.set(key, value);
    if (key !== SESSION_KEY) return;
    try {
      sessionBaseline = { known: true, value: native().getItem(key) };
    } catch {
      sessionBaseline = { known: false, value: null };
    }
    if (options.listenForStorageEvents) {
      try {
        if (typeof window !== "undefined" && typeof window.addEventListener === "function" && !listening.has(window)) {
          // Capture runs before the cross-tab sync listener.
          window.addEventListener("storage", onStorage, true);
          listening.add(window);
        }
      } catch {
        // Later successful reads can still detect recovery.
      }
    }
  };

  const keys = (): string[] => {
    const result = new Set<string>();
    try {
      const storage = native();
      const length = storage.length;
      for (let i = 0; i < length; i++) {
        const key = storage.key(i);
        if (key !== null && (!fallback.has(key) || fallback.get(key) !== null)) result.add(key);
      }
    } catch {
      // Return whatever could be read along with the in-memory keys.
    }
    for (const [key, value] of fallback) {
      if (value !== null) result.add(key);
    }
    return [...result];
  };

  return {
    getItem(key: string): string | null {
      if (fallback.has(key)) {
        if (key === SESSION_KEY && sessionBaseline) {
          try {
            const actual = native().getItem(key);
            if (sessionBaseline.known ? actual !== sessionBaseline.value : actual !== null) {
              dropFallback(key);
              return actual;
            }
          } catch {
            // Keep using memory while real storage cannot be read.
          }
        }
        return fallback.get(key) ?? null;
      }
      try {
        return native().getItem(key);
      } catch {
        return null;
      }
    },
    setItem(key: string, value: string): void {
      try {
        native().setItem(key, value);
        dropFallback(key);
      } catch {
        // Don't let an older saved sign-in reappear after a reload if the replacement couldn't be saved.
        if (key === SESSION_KEY) {
          try {
            native().removeItem(key);
          } catch {
            // Browser storage is blocked entirely.
          }
        }
        saveFallback(key, String(value));
      }
    },
    removeItem(key: string): void {
      try {
        native().removeItem(key);
        dropFallback(key);
      } catch {
        saveFallback(key, null);
      }
    },
    clear(): void {
      try {
        native().clear();
        fallback.clear();
        sessionBaseline = null;
      } catch {
        for (const key of keys()) saveFallback(key, null);
      }
    },
    key(index: number): string | null {
      return keys()[index] ?? null;
    },
    get length(): number {
      return keys().length;
    },
  };
}

function browserStorage(kind: "localStorage" | "sessionStorage"): Storage | null {
  try {
    if (typeof window !== "undefined") return window[kind] ?? null;
    return globalThis[kind] ?? null;
  } catch {
    return null;
  }
}

export const safeLocalStorage = createSafeStorage(() => browserStorage("localStorage"), { listenForStorageEvents: true });
export const safeSessionStorage = createSafeStorage(() => browserStorage("sessionStorage"));
