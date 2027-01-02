// Browser storage with a per-tab memory fallback. Values stay in browser storage whenever it works,
// so successful writes remain shared across tabs.
export type BrowserStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "clear" | "key" | "length">;

export function createSafeStorage(provider: () => BrowserStorage | null | undefined): BrowserStorage {
  // null is a tombstone for a value that could not be removed from browser storage.
  const fallback = new Map<string, string | null>();

  const native = (): BrowserStorage => {
    const storage = provider();
    if (!storage) throw new Error("Browser storage is unavailable");
    return storage;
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
      if (fallback.has(key)) return fallback.get(key) ?? null;
      try {
        return native().getItem(key);
      } catch {
        return null;
      }
    },
    setItem(key: string, value: string): void {
      try {
        native().setItem(key, value);
        fallback.delete(key);
      } catch {
        fallback.set(key, String(value));
        // Don't let an older saved sign-in reappear after a reload if the replacement couldn't be saved.
        if (key === "lumina-state") {
          try {
            native().removeItem(key);
          } catch {
            // Browser storage is blocked entirely.
          }
        }
      }
    },
    removeItem(key: string): void {
      try {
        native().removeItem(key);
        fallback.delete(key);
      } catch {
        fallback.set(key, null);
      }
    },
    clear(): void {
      try {
        native().clear();
        fallback.clear();
      } catch {
        for (const key of keys()) fallback.set(key, null);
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

export const safeLocalStorage = createSafeStorage(() => browserStorage("localStorage"));
export const safeSessionStorage = createSafeStorage(() => browserStorage("sessionStorage"));
