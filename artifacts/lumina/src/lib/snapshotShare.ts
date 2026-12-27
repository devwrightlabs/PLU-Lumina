// Phone share sheet for the PLU-Lumina portfolio snapshot PNG, with download fallback.
// The shared file is exactly the rendered snapshot, so the "Hide exact Pi amounts" choice is preserved.

export const SNAPSHOT_FILENAME = "plu-lumina-portfolio-snapshot.png";

export type ShareOutcome = "shared" | "cancelled" | "downloaded" | "failed";

type ShareNavigator = {
  share?: (data: { files?: File[]; title?: string; text?: string }) => Promise<void>;
  canShare?: (data: { files?: File[] }) => boolean;
};

export function dataUrlToBlob(dataUrl: string): Blob {
  const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(dataUrl);
  if (!match) throw new Error("Invalid snapshot data");
  const type = match[1] || "image/png";
  if (match[2]) {
    const binary = atob(match[3]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type });
  }
  return new Blob([decodeURIComponent(match[3])], { type });
}

export function snapshotFile(dataUrl: string): File {
  return new File([dataUrlToBlob(dataUrl)], SNAPSHOT_FILENAME, { type: "image/png" });
}

export function canShareSnapshotFile(nav: ShareNavigator | undefined, file: File): boolean {
  if (!nav || typeof nav.share !== "function" || typeof nav.canShare !== "function") return false;
  try {
    return nav.canShare({ files: [file] }) === true;
  } catch {
    return false;
  }
}

export function downloadSnapshot(dataUrl: string, doc: Document = document): void {
  const a = doc.createElement("a");
  a.href = dataUrl;
  a.download = SNAPSHOT_FILENAME;
  doc.body.appendChild(a);
  a.click();
  a.remove();
}

/** Opens the phone share sheet with the snapshot PNG; downloads it when sharing files isn't supported or fails. */
export async function shareOrDownloadSnapshot(
  dataUrl: string,
  nav: ShareNavigator | undefined = typeof navigator === "undefined" ? undefined : (navigator as ShareNavigator),
  download: (url: string) => void = (url) => downloadSnapshot(url),
): Promise<ShareOutcome> {
  let file: File | null = null;
  try {
    file = snapshotFile(dataUrl);
  } catch {
    file = null;
  }
  if (file && canShareSnapshotFile(nav, file)) {
    try {
      await nav!.share!({ files: [file], title: "PLU-Lumina portfolio snapshot" });
      return "shared";
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return "cancelled";
      // fall through to download
    }
  }
  try {
    download(dataUrl);
    return "downloaded";
  } catch {
    return "failed";
  }
}
