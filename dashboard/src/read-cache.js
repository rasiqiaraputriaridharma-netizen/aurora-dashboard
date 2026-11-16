// Best-effort, per-isolate cache for public reads. Not a durable/shared global cache.
const databases = new WeakMap();
const MAX_ENTRIES = 48, MAX_BYTES = 4 * 1024 * 1024, MAX_ENTRY_BYTES = 512 * 1024;
function context(env) {
  const identity = env._cacheIdentity || env.DB;
  let state = databases.get(identity);
  if (!state) { state = { entries: new Map(), pending: new Map(), bytes: 0, generation: 0 }; databases.set(identity, state); }
  return state;
}
export function revisionOf(node) {
  // An older measured packet still increments total_messages and last_received.
  return JSON.stringify([node.total_messages, node.last_received_at_ms, node.latest_message_id]);
}
export function invalidateReadCache(env) {
  const state = context(env); state.entries.clear(); state.bytes = 0; state.generation++;
}
export async function cachedRead(env, key, ttl, load) {
  if (env.DISABLE_READ_CACHE) return load();
  const state = context(env), now = Date.now();
  const old = state.entries.get(key);
  if (old && old.until > now) return new Response(old.body, {status: 200, headers: old.headers});
  if (old) { state.entries.delete(key); state.bytes -= old.size; }
  const pendingKey = state.generation + ':' + key;
  if (state.pending.has(pendingKey)) return (await state.pending.get(pendingKey)).clone();
  const generation = state.generation;
  const pending = (async () => {
    const response = await load();
    if (response.status === 200 && generation === state.generation) {
      const body = await response.clone().text(), size = new TextEncoder().encode(body).byteLength;
      if (generation === state.generation && size <= MAX_ENTRY_BYTES) {
        for (const [name, entry] of state.entries) {
          if (entry.until <= now) { state.entries.delete(name); state.bytes -= entry.size; }
        }
        while (state.entries.size >= MAX_ENTRIES || state.bytes + size > MAX_BYTES) {
          const first = state.entries.keys().next().value;
          if (first === undefined) break;
          state.bytes -= state.entries.get(first).size; state.entries.delete(first);
        }
        state.entries.set(key, {body, headers: [...response.headers], until: Date.now() + ttl, size}); state.bytes += size;
      }
    }
    return response;
  })();
  state.pending.set(pendingKey, pending);
  try { return (await pending).clone(); } finally { state.pending.delete(pendingKey); }
}
export const readKey = (kind, url, revision = '') => kind + ':physical:AURORA-PJUTS-01:' +
  [...url.searchParams].sort(([a], [b]) => a.localeCompare(b)).map(([k,v]) => encodeURIComponent(k)+'='+encodeURIComponent(v)).join('&') + ':' + revision;
