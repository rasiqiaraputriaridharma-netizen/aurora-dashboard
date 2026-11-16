import { cachedRead, readKey, revisionOf } from './read-cache.js';
import { findGaps } from '../public/quality-model.js';

const WINDOWS = { '1h': 3600000, '24h': 86400000, '7d': 7 * 86400000,
  '30d': 30 * 86400000, all: null };
const json = (status, body) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function readQuality(request, env, configuration, now = Date.now()) {
  const params = new URL(request.url).searchParams;
  const allowed = new Set(['node', 'window', 'from', 'to']);
  if ([...params.keys()].some(k => !allowed.has(k) || params.getAll(k).length !== 1))
    return json(400, { status: 'invalid' });
  const node = params.get('node'), window = params.get('window') || '24h';
  const custom = window === 'custom', fromRaw = params.get('from'), toRaw = params.get('to');
  const from = fromRaw === null ? null : Number(fromRaw), to = toRaw === null ? null : Number(toRaw);
  if (!node?.trim() || node.length > 128 || (!custom && !Object.hasOwn(WINDOWS, window)) ||
      (custom && (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from <= 0 || to <= from)) ||
      (!custom && (fromRaw !== null || toRaw !== null))) return json(400, { status: 'invalid' });
  const start = custom ? from : WINDOWS[window] === null ? null : now - WINDOWS[window];
  const end = custom ? to : null;
  try {
    const state = await env.DB.prepare('SELECT * FROM node_state WHERE origin_node_id=?').bind(node).first();
    if (!state) return json(404, { status: 'node_not_found' });
    return await cachedRead(env, readKey('quality', new URL(request.url), revisionOf(state)), 60000, async () => {
    const conditions = ['origin_node_id=?'], args = [node];
    if (start !== null) { conditions.push('ts>=?'); args.push(start); }
    if (end !== null) { conditions.push('ts<?'); args.push(end); }
    // Full selected range, deliberately independent of history pages and chart buckets.
    const rows = (await env.DB.prepare(`SELECT message_id,ts,received_at_ms FROM telemetry WHERE ${conditions.join(' AND ')} ORDER BY ts,id`).bind(...args).all()).results;
    const values = state.latest_message_id ? JSON.parse(state.latest_values_json) : null;
    return json(200, { node, checked_at_ms: now, configuration, revision: revisionOf(state),
      latest: state.latest_message_id ? { message_id: state.latest_message_id,
        ts: state.latest_ts, received_at_ms: state.latest_received_at_ms,
        source_type: state.latest_source_type, anomaly_detected: values?.anomaly_detected } : null,
      last_received_at_ms: state.last_received_at_ms,
      range: { window, from: start, to: end }, range_measurements: rows.length,
      ...findGaps(rows, configuration, now) });
    });
  } catch {
    return json(503, { status: 'quality_unavailable' });
  }
}
