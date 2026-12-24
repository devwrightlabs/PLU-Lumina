// Worker shim for node:dns/promises lookup — uses DNS-over-HTTPS so the pi.toml
// private-network guard keeps working on Cloudflare Workers.
export async function lookup(hostname, opts) {
  const out = [];
  for (const type of ["A", "AAAA"]) {
    try {
      const res = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(hostname)}&type=${type}`, {
        headers: { accept: "application/dns-json" },
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) continue;
      const data = await res.json();
      for (const a of data.Answer ?? []) {
        if (a.type === 1 || a.type === 28) out.push({ address: a.data, family: a.type === 1 ? 4 : 6 });
      }
    } catch {}
  }
  if (out.length === 0) {
    const err = new Error(`getaddrinfo ENOTFOUND ${hostname}`);
    err.code = "ENOTFOUND";
    throw err;
  }
  return opts && opts.all ? out : out[0];
}
export default { lookup };
