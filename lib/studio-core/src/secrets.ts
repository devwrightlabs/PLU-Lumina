export const SECRET_KEY_PATTERN = /S[A-Z2-7]{55}/;

export function containsSecretKey(value: unknown): boolean {
  if (typeof value === "string") return SECRET_KEY_PATTERN.test(value);
  if (value == null) return false;
  try {
    return SECRET_KEY_PATTERN.test(JSON.stringify(value));
  } catch {
    return false;
  }
}

export function scrubSecrets(text: string): string {
  return text.replace(SECRET_KEY_PATTERN, "[secret key removed]");
}
