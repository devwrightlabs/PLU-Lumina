// Worker shim for node:net isIP.
export function isIP(value) {
  const v = String(value ?? "");
  if (/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.test(v) && v.split(".").every((p) => Number(p) <= 255)) return 4;
  if (v.includes(":") && /^[0-9a-f:.]+$/i.test(v)) return 6;
  return 0;
}
export default { isIP };
