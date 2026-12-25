export function apiBase(): string {
  return (import.meta.env.VITE_LUMINA_API_URL as string | undefined)?.replace(/\/$/, "") ?? "";
}

export function apiUrl(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  const base = apiBase();
  if (base) return `${base}${normalized}`;
  return `/api${normalized}`;
}

export async function apiJson<T>(path: string, init?: RequestInit & { token?: string | null }): Promise<T> {
  const headers = new Headers(init?.headers);
  if (!headers.has("content-type") && init?.body) headers.set("content-type", "application/json");
  if (init?.token) headers.set("authorization", `Bearer ${init.token}`);
  const res = await fetch(apiUrl(path), { ...init, headers });
  const contentType = res.headers.get("content-type") || "";
  const text = await res.text();
  let data: (T & { error?: string }) | null = null;
  let parsed = false;
  if (text) {
    try {
      data = JSON.parse(text) as T & { error?: string };
      parsed = true;
    } catch {
      parsed = false;
    }
  }
  if (!res.ok) {
    const message =
      parsed && data && typeof data === "object" && typeof data.error === "string"
        ? data.error
        : `Request failed (${res.status})`;
    throw new Error(message);
  }
  const declaredJson = contentType.includes("application/json") || contentType.includes("+json");
  if (!parsed || (!declaredJson && contentType.includes("text/html")) || data === null || typeof data !== "object") {
    throw new Error("The server returned an unexpected response.");
  }
  return data;
}

export async function apiDownload(path: string, body: unknown, filename: string): Promise<void> {
  const res = await fetch(apiUrl(path), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || `Download failed (${res.status})`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
