export async function resolve(specifier, context, nextResolve) {
  const resolved = await nextResolve(specifier, context);
  if (/\/artifacts\/api-server\/src\/lib\/sorobanClient\.(?:ts|js)$/.test(resolved.url)) {
    return { url: new URL("./soroban-mock.mjs", import.meta.url).href, shortCircuit: true };
  }
  return resolved;
}
