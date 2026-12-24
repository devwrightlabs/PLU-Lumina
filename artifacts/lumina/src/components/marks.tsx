import type { ReactNode } from "react";

type MarkProps = { className?: string };

function Mark({ className, children }: MarkProps & { children: ReactNode }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={className} fill="none">
      {children}
    </svg>
  );
}

/** Original geometric Lumina Prism/Beacon emblem (non-Pi brand mark). */
export function MarkLumina({ className }: MarkProps) {
  return (
    <Mark className={className}>
      <path d="M16 4 26 16 16 28 6 16 16 4Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M16 9.5 21.5 16 16 22.5 10.5 16 16 9.5Z" fill="currentColor" fillOpacity="0.2" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      <circle cx="16" cy="16" r="2.1" fill="currentColor" />
    </Mark>
  );
}

export function MarkHome({ className }: MarkProps) {
  return (
    <Mark className={className}>
      <path d="M6 14.5 16 6l10 8.5" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
      <path d="M9 13.5V25h14V13.5" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
      <path d="M13 25v-6h6v6" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
    </Mark>
  );
}

export function MarkStudio({ className }: MarkProps) {
  return (
    <Mark className={className}>
      <path d="M8 6.5h11l5 5V25.5H8v-19Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
      <path d="M19 6.5V12h5" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
      <path d="M12 17h8M12 21h5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </Mark>
  );
}

export function MarkShield({ className }: MarkProps) {
  return (
    <Mark className={className}>
      <path d="M16 4.5 26 8.5v7.2c0 5.6-3.7 9.4-10 11.8-6.3-2.4-10-6.2-10-11.8V8.5L16 4.5Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
      <path d="M12 16.2 14.8 19l5.4-6" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </Mark>
  );
}

export function MarkTower({ className }: MarkProps) {
  return (
    <Mark className={className}>
      <path d="M11 27V12.5L16 8l5 4.5V27" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
      <path d="M8 27h16" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M14 16h4M14 20h4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M16 8V5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </Mark>
  );
}

export function MarkReceipt({ className }: MarkProps) {
  return (
    <Mark className={className}>
      <path d="M9 5.5h14v21l-2.2-1.4L18.5 26.5 16 25.1 13.5 26.5l-2.3-1.4L9 26.5v-21Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
      <path d="M12.5 11h7M12.5 15h7M12.5 19h4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </Mark>
  );
}

export function MarkPortfolio({ className }: MarkProps) {
  return (
    <Mark className={className}>
      <ellipse cx="16" cy="10" rx="7" ry="3" stroke="currentColor" strokeWidth="1.7" />
      <path d="M9 10v5c0 1.7 3.1 3 7 3s7-1.3 7-3v-5" stroke="currentColor" strokeWidth="1.7" />
      <path d="M9 15v5c0 1.7 3.1 3 7 3s7-1.3 7-3v-5" stroke="currentColor" strokeWidth="1.7" />
    </Mark>
  );
}

export function MarkHistory({ className }: MarkProps) {
  return (
    <Mark className={className}>
      <circle cx="16" cy="16" r="9" stroke="currentColor" strokeWidth="1.7" />
      <path d="M16 11v6l4 2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </Mark>
  );
}

export function MarkSupport({ className }: MarkProps) {
  return (
    <Mark className={className}>
      <path d="M6.5 9.5a3 3 0 0 1 3-3h13a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H14l-5 4v-4h-.5a2 2 0 0 1-2-2v-10Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
      <path d="M11.5 13.5h9M11.5 17h6" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </Mark>
  );
}

export function MarkSpark({ className }: MarkProps) {
  return (
    <Mark className={className}>
      <path d="M16 5.5 18.8 13.2 26.5 16l-7.7 2.8L16 26.5l-2.8-7.7L5.5 16l7.7-2.8L16 5.5Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
    </Mark>
  );
}
