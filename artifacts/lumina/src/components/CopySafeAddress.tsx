import { useMemo, useState } from "react";
import { chunkAddress, inspectAddress } from "@workspace/studio-core";

interface Props {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  otherValue?: string;
  /** An error from the action that uses this address (for example "Add wallet"). Shown inline and tied to the input. */
  error?: string | null;
}

export function CopySafeAddress({ id, label, value, onChange, otherValue, error: actionError }: Props) {
  const [pasteHint, setPasteHint] = useState("");
  const inspection = useMemo(() => inspectAddress(value), [value]);
  const duplicate = Boolean(inspection.ok && otherValue && inspectAddress(otherValue).value === inspection.value);
  const message = duplicate
    ? "Issuer and Distributor must be two different wallets."
    : inspection.kind === "empty"
      ? "Paste the address from your Pi Wallet. Every character is checked."
      : inspection.ok
        ? "Checksum passed."
        : inspection.message;
  const invalid = inspection.kind !== "empty" && inspection.kind !== "partial" && (!inspection.ok || duplicate);

  const apply = (raw: string) => {
    const next = inspectAddress(raw);
    if (next.kind === "secret") {
      onChange("");
      return;
    }
    onChange(next.value || raw);
  };

  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-xs font-semibold tracking-widest text-white/50 uppercase">
        {label}
      </label>
      <div className="flex gap-2">
        <input
          id={id}
          value={value}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="characters"
          spellCheck={false}
          aria-invalid={invalid || Boolean(actionError)}
          aria-describedby={actionError ? `${id}-msg ${id}-error` : `${id}-msg`}
          onPaste={(event) => {
            event.preventDefault();
            apply(event.clipboardData.getData("text/plain"));
          }}
          onChange={(event) => apply(event.target.value)}
          className="input-lumina min-h-11 w-full rounded-xl px-3 font-mono text-sm"
          placeholder="G..."
        />
        <button
          type="button"
          className="paste-addr-btn min-h-11 shrink-0 rounded-xl border border-white/10 px-3 text-xs font-semibold text-[#F0C040]"
          data-role={id.includes("dist") ? "distributor" : "issuer"}
          onClick={async () => {
            try {
              const text = await navigator.clipboard.readText();
              apply(text);
              setPasteHint("");
            } catch {
              document.getElementById(id)?.focus();
              setPasteHint("Long-press the field and choose Paste.");
            }
          }}
        >
          Paste
        </button>
      </div>
      <p id={`${id}-msg`} aria-live="polite" className={`text-xs ${invalid ? "text-amber-300" : "text-white/45"}`}>
        {pasteHint || message}
      </p>
      {actionError && (
        <p id={`${id}-error`} role="alert" className="text-sm leading-6 text-amber-300">
          {actionError}
        </p>
      )}
      {inspection.ok && !duplicate && (
        <div id={`${id}-preview`} className="flex items-center justify-between gap-2 rounded-xl border border-white/10 px-3 py-2">
          <p className="font-mono text-xs leading-6 text-white/80">
            {chunkAddress(inspection.value).map((chunk, index, all) => (
              <span key={`${chunk}-${index}`} className={index === 0 || index === all.length - 1 ? "font-bold text-[#F0C040]" : ""}>
                {chunk}
                {index < all.length - 1 ? " " : ""}
              </span>
            ))}
          </p>
          <button
            type="button"
            className="copy-addr-btn min-h-11 rounded-lg px-3 text-xs font-semibold text-[#F0C040]"
            onClick={async () => {
              await navigator.clipboard.writeText(inspection.value);
            }}
          >
            Copy
          </button>
        </div>
      )}
    </div>
  );
}
