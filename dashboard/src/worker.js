import { cachedRead, readKey, revisionOf, invalidateReadCache } from './read-cache.js';
import { deviceScope } from './device-scope.js';
import { readQuality } from './quality.js';
import qualityConfig from './quality-config.json' with { type: 'json' };
import { DEVICE_METRICS } from '../public/device-model.js';
import { isVisibleMeasurement } from '../public/source-policy.js';
const encoder = new TextEncoder();
const SESSION_SECONDS = 12 * 60 * 60;
const MAX_BODY_BYTES = 64 * 1024;
const MAX_FUTURE_MS = 24 * 60 * 60_000;   // ts boleh maksimal 1 hari di depan jam server (jam perangkat meleset)
const MAX_DEPTH = 8;                      // kedalaman objek link maksimum (cegah rekursi berlebihan)

function responseJson(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function safeEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const a = encoder.encode(left), b = encoder.encode(right);
  let difference = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) difference |= (a[i] || 0) ^ (b[i] || 0);
  return difference === 0;
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function depth(value, level = 1) {
  if (level > MAX_DEPTH) return level;
  if (!value || typeof value !== "object") return level - 1;
  let deepest = level;
  for (const child of Object.values(value)) deepest = Math.max(deepest, depth(child, level + 1));
  return deepest;
}

function validate(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw Error("Body harus object JSON.");
  if (payload.schema_version !== "0.1") throw Error("schema_version harus '0.1'.");
  for (const key of ["origin_node_id", "message_id"]) {
    if (typeof payload[key] !== "string" || !payload[key].trim() || payload[key].length > 128)
      throw Error(`${key} harus string 1–128 karakter.`);
  }
  if (!Number.isSafeInteger(payload.ts) || payload.ts <= 0) throw Error("ts harus integer Unix milliseconds positif.");
  if (payload.ts > Date.now() + MAX_FUTURE_MS) throw Error("ts lebih dari 1 hari di masa depan; periksa jam perangkat.");
  if (!isVisibleMeasurement(payload)) throw Error("Hanya telemetri physical dari AURORA-PJUTS-01 yang diterima; node demo telah dinonaktifkan.");
  const values = payload.values;
  if (!values || typeof values !== "object" || Array.isArray(values) || !Object.keys(values).length)
    throw Error("values harus object yang tidak kosong.");
  for (const [key, value] of Object.entries(values)) {
    if (!key || !(typeof value === "string" || typeof value === "boolean" ||
      (typeof value === "number" && Number.isFinite(value))))
      throw Error(`${key || "field"} harus angka, string, atau boolean; null tidak diterima.`);
  }
  if ("link" in payload && (!payload.link || typeof payload.link !== "object" || Array.isArray(payload.link)))
    throw Error("link harus object jika diisi.");
  if ("link" in payload && depth(payload.link) > MAX_DEPTH) throw Error(`link terlalu dalam (maks. ${MAX_DEPTH} tingkat).`);
  return payload;
}

async function ingest(request, env) {
  const authorization = request.headers.get("Authorization");
  const physicalAuthorized = !!env.INGEST_TOKEN && safeEqual(authorization, `Bearer ${env.INGEST_TOKEN}`);
  if (!physicalAuthorized)
    return responseJson(401, { status: "unauthorized" });
  const length = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) return responseJson(413, { status: "too_large" });
  let payload, values, link;
  try {
    const body = await request.text();
    if (!body || encoder.encode(body).length > MAX_BODY_BYTES) throw Error("Ukuran body harus 1–65536 byte.");
    payload = validate(JSON.parse(body));
    values = canonical(payload.values);
    link = "link" in payload ? canonical(payload.link) : "null";
  } catch (error) {
    return responseJson(400, { status: "invalid", detail: error instanceof RangeError ? "Body terlalu dalam/kompleks." : error.message });
  }
  try {
    const inserted = await env.DB.prepare(
      "INSERT OR IGNORE INTO telemetry (origin_node_id, message_id, ts, received_at_ms, source_type, values_json, link_json) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).bind(payload.origin_node_id, payload.message_id, payload.ts, Date.now(), payload.source_type, values, link).run();
    if (inserted.meta.changes > 0) { invalidateReadCache(env); return responseJson(201, { status: "stored", message_id: payload.message_id }); }
    const old = await env.DB.prepare(
      "SELECT ts, source_type, values_json FROM telemetry WHERE origin_node_id=? AND message_id=?"
    ).bind(payload.origin_node_id, payload.message_id).first();
    const same = old && old.ts === payload.ts && old.source_type === payload.source_type && old.values_json === values;
    return responseJson(same ? 200 : 409, { status: same ? "duplicate" : "conflict", message_id: payload.message_id });
  } catch (error) {
    console.error(error);
    return responseJson(503, { status: "temporarily_unavailable" });
  }
}

async function readTelemetry(url, env) {
  const allowed = new Set(["origin_node_id", "limit"]);
  if ([...url.searchParams.keys()].some(key => !allowed.has(key))) return responseJson(400, { status: "invalid" });
  if ([...url.searchParams.keys()].some(key => url.searchParams.getAll(key).length > 1))
    return responseJson(400, { status: "invalid" });
  const origin = url.searchParams.get("origin_node_id");
  const limitRaw = url.searchParams.get("limit") || "50";
  const limit = Number(limitRaw);
  if ((origin !== null && (!origin.trim() || origin.length > 128)) || !Number.isInteger(limit) || limit < 1 || limit > 100)
    return responseJson(400, { status: "invalid" });
  try {
    const query = origin === null
      ? env.DB.prepare("SELECT origin_node_id, message_id, ts, received_at_ms, source_type, values_json, link_json FROM telemetry ORDER BY ts DESC, id DESC LIMIT ?").bind(limit)
      : env.DB.prepare("SELECT origin_node_id, message_id, ts, received_at_ms, source_type, values_json, link_json FROM telemetry WHERE origin_node_id=? ORDER BY ts DESC, id DESC LIMIT ?").bind(origin, limit);
    const rows = (await query.all()).results;
    const items = rows.map(row => ({ origin_node_id: row.origin_node_id, message_id: row.message_id,
      ts: row.ts, received_at_ms: row.received_at_ms, source_type: row.source_type,
      values: JSON.parse(row.values_json), link: JSON.parse(row.link_json) }));
    return responseJson(200, { items, count: items.length });
  } catch (error) {
    console.error(error);
    return responseJson(503, { status: "temporarily_unavailable" });
  }
}

const DASHBOARD_WINDOWS = { "1h": 60 * 60_000, "24h": 24 * 60 * 60_000,
  "7d": 7 * 24 * 60 * 60_000, "30d": 30 * 24 * 60 * 60_000, all: null };
const TELEMETRY_COLUMNS = "origin_node_id, message_id, ts, received_at_ms, source_type, values_json, link_json";
const TREND_METRICS = new Set(["system_voltage", "lamp_current", "pwm_duty", "lux_lamp", "lux_ambient",
  "temperature_ambient", "temperature_box", "humidity_ambient", "humidity_box", "rssi", "snr", "hop_count", ...DEVICE_METRICS.map(field => field.key)]);
const CATALOG_PAGE_SIZE = 20;

function unpack(row) {
  return { origin_node_id: row.origin_node_id, message_id: row.message_id,
    ts: row.ts, received_at_ms: row.received_at_ms, source_type: row.source_type,
    values: JSON.parse(row.values_json), link: JSON.parse(row.link_json) };
}

function unpackNode(row) {
  return { origin_node_id: row.origin_node_id, first_seen_at_ms: row.first_seen_at_ms,
    last_received_at_ms: row.last_received_at_ms, area_code: row.area_code || "", total_messages: row.total_messages,
    anomaly_events: row.anomaly_events,
    measurement: row.latest_message_id ? {
      origin_node_id: row.origin_node_id, message_id: row.latest_message_id, ts: row.latest_ts,
      received_at_ms: row.latest_received_at_ms, source_type: row.latest_source_type,
      values: JSON.parse(row.latest_values_json), link: JSON.parse(row.latest_link_json),
    } : null };
}

async function readNodes(url, env) {
  const allowed = new Set(["search", "page", "area", "status"]);
  if ([...url.searchParams.keys()].some(key => !allowed.has(key) || url.searchParams.getAll(key).length !== 1))
    return responseJson(400, { status: "invalid" });
  const search = (url.searchParams.get("search") || "").trim().toUpperCase();
  const area = (url.searchParams.get("area") || "").trim();
  const status = url.searchParams.get("status") || "all";
  const pageRaw = url.searchParams.get("page") || "1";
  const page = Number(pageRaw);
  if (search.length > 64 || area.length > 64 || !["all", "anomaly", "stale", "empty"].includes(status) ||
      !Number.isSafeInteger(page) || page < 1 || page > 100000)
    return responseJson(400, { status: "invalid" });
  try {
    const cutoff = Date.now() - 60000;
    const conditions = [], params = [];
    if (search) { conditions.push("instr(upper(origin_node_id), ?) > 0"); params.push(search); }
    if (area) { conditions.push("area_code = ?"); params.push(area === "__unassigned__" ? "" : area); }
    if (status === "anomaly") conditions.push("json_extract(latest_values_json, '$.anomaly_detected') = 1");
    if (status === "stale") { conditions.push("total_messages > 0 AND last_received_at_ms < ?"); params.push(cutoff); }
    if (status === "empty") conditions.push("total_messages = 0");
    const where = conditions.length ? ` WHERE ${conditions.join(" AND ")}` : "";
    const count = await env.DB.prepare(`SELECT COUNT(*) AS total FROM node_state${where}`).bind(...params).first();
    const rows = (await env.DB.prepare(`SELECT * FROM node_state${where} ORDER BY
      CASE WHEN json_extract(latest_values_json, '$.anomaly_detected') = 1 THEN 0
           WHEN total_messages > 0 AND last_received_at_ms < ? THEN 1
           WHEN total_messages = 0 THEN 2 ELSE 3 END,
      last_received_at_ms DESC, origin_node_id LIMIT ? OFFSET ?`)
      .bind(...params, cutoff, CATALOG_PAGE_SIZE, (page - 1) * CATALOG_PAGE_SIZE).all()).results;
    const attention = (await env.DB.prepare(`SELECT * FROM node_state
      WHERE json_extract(latest_values_json, '$.anomaly_detected') = 1
         OR (total_messages > 0 AND last_received_at_ms < ?)
         OR total_messages = 0
      ORDER BY CASE WHEN json_extract(latest_values_json, '$.anomaly_detected') = 1 THEN 0
                    WHEN total_messages > 0 AND last_received_at_ms < ? THEN 1
                    ELSE 2 END,
               last_received_at_ms DESC, origin_node_id LIMIT 6`)
      .bind(cutoff, cutoff).all()).results;
    const summary = await env.DB.prepare(`SELECT COUNT(*) AS nodes,
      COALESCE(SUM(CASE WHEN total_messages > 0 AND last_received_at_ms < ? THEN 1 ELSE 0 END),0) AS stale_demo_nodes,
      COALESCE(SUM(CASE WHEN json_extract(latest_values_json, '$.anomaly_detected') = 1 THEN 1 ELSE 0 END),0) AS latest_anomaly_nodes,
      COALESCE(SUM(CASE WHEN total_messages = 0 THEN 1 ELSE 0 END),0) AS empty_nodes,
      COALESCE(SUM(CASE WHEN json_extract(latest_values_json, '$.anomaly_detected') = 1
        OR (total_messages > 0 AND last_received_at_ms < ?) OR total_messages = 0
        THEN 1 ELSE 0 END),0) AS attention_nodes,
      COALESCE(SUM(total_messages),0) AS messages,
      COALESCE(SUM(anomaly_events),0) AS anomaly_events FROM node_state`).bind(cutoff, cutoff).first();
    const areas = (await env.DB.prepare(`SELECT area_code, COUNT(*) AS nodes,
      SUM(CASE WHEN json_extract(latest_values_json, '$.anomaly_detected') = 1 THEN 1 ELSE 0 END) AS latest_anomaly_nodes
      FROM node_state GROUP BY area_code ORDER BY area_code`).all()).results;
    return responseJson(200, { nodes: rows.map(unpackNode), attention: attention.map(unpackNode), total: count.total, page,
      page_size: CATALOG_PAGE_SIZE, summary, areas });
  } catch (error) {
    console.error(error);
    return responseJson(503, { status: "temporarily_unavailable" });
  }
}

function parseCursor(raw) {
  if (raw === null) return null;
  const match = /^(\d+)\.(\d+)$/.exec(raw);
  if (!match) return false;
  const ts = Number(match[1]), id = Number(match[2]);
  return Number.isSafeInteger(ts) && ts > 0 && Number.isSafeInteger(id) && id > 0 ? { ts, id } : false;
}

async function readPage(env, node, start, end, cursor, anomaly, limit) {
  const conditions = ["origin_node_id=?"], params = [node];
  if (start !== null) { conditions.push("ts>=?"); params.push(start); }
  if (end !== null) { conditions.push("ts<?"); params.push(end); }
  if (cursor) { conditions.push("(ts<? OR (ts=? AND id<?))"); params.push(cursor.ts, cursor.ts, cursor.id); }
  if (anomaly) conditions.push("json_extract(values_json, '$.anomaly_detected')=1");
  const rows = (await env.DB.prepare(`SELECT id, ${TELEMETRY_COLUMNS} FROM telemetry WHERE ${conditions.join(" AND ")} ORDER BY ts DESC, id DESC LIMIT ?`)
    .bind(...params, limit + 1).all()).results;
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return { items: page.map(unpack), next_cursor: rows.length > limit && last ? `${last.ts}.${last.id}` : null };
}

async function readDashboard(url, env) {
  const allowed = new Set(["node", "window", "from", "to", "history_cursor", "anomaly_cursor"]);
  if ([...url.searchParams.keys()].some(key => !allowed.has(key) || url.searchParams.getAll(key).length !== 1))
    return responseJson(400, { status: "invalid" });
  const node = url.searchParams.get("node");
  const window = url.searchParams.get("window") || "24h";
  const historyCursor = parseCursor(url.searchParams.get("history_cursor"));
  const anomalyCursor = parseCursor(url.searchParams.get("anomaly_cursor"));
  const fromRaw = url.searchParams.get("from"), toRaw = url.searchParams.get("to");
  const from = fromRaw === null ? null : Number(fromRaw), to = toRaw === null ? null : Number(toRaw);
  const custom = window === "custom";
  if (!node || !node.trim() || node.length > 128 ||
      (!custom && !Object.hasOwn(DASHBOARD_WINDOWS, window)) ||
      (custom && (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from <= 0 || to <= from)) ||
      (!custom && (fromRaw !== null || toRaw !== null)) ||
      historyCursor === false || anomalyCursor === false)
    return responseJson(400, { status: "invalid" });
  const start = custom ? from : DASHBOARD_WINDOWS[window] === null ? null : Date.now() - DASHBOARD_WINDOWS[window];
  const end = custom ? to : null;
  try {
    const row = await env.DB.prepare("SELECT * FROM node_state WHERE origin_node_id=?").bind(node).first();
    if (!row) return responseJson(404, { status: "node_not_found" });
    return await cachedRead(env, readKey('dashboard', url, revisionOf(row)), 30000, async () => {
      const [history, anomalies] = await Promise.all([
      readPage(env, node, start, end, historyCursor, false, 100),
      readPage(env, node, start, end, anomalyCursor, true, 25),
    ]);
    return responseJson(200, { node: unpackNode(row), history: history.items,
      history_next_cursor: history.next_cursor, anomalies: anomalies.items,
      anomaly_next_cursor: anomalies.next_cursor, filters: { node, window }, checked_at_ms: Date.now(), revision: revisionOf(row) });
    });
  } catch (error) {
    console.error(error);
    return responseJson(503, { status: "temporarily_unavailable" });
  }
}

function csvCell(value) {
  if (value === null || value === undefined) return '""';
  const raw = typeof value === "object" ? JSON.stringify(value) : String(value);
  const safe = typeof value === "string" && /^[=+\-@\t\r]/.test(raw) ? "'" + raw : raw;
  return '"' + safe.replaceAll('"', '""') + '"';
}

function csvTimestamp(value) {
  const date = Number.isFinite(value) ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toISOString() : "";
}

async function exportHistory(url, env) {
  const allowed = new Set(["node"]);
  if ([...url.searchParams.keys()].some(key => !allowed.has(key) || url.searchParams.getAll(key).length !== 1))
    return responseJson(400, { status: "invalid" });
  const node = url.searchParams.get("node");
  if (!node || !node.trim() || node.length > 128) return responseJson(400, { status: "invalid" });
  try {
    const exists = await env.DB.prepare("SELECT 1 FROM node_state WHERE origin_node_id=?").bind(node).first();
    if (!exists) return responseJson(404, { status: "node_not_found" });
    const items = [], seen = new Set();
    let cursor = null;
    do {
      const page = await readPage(env, node, null, null, cursor, false, 500);
      items.push(...page.items);
      cursor = page.next_cursor ? parseCursor(page.next_cursor) : null;
      if (cursor) {
        const key = `${cursor.ts}.${cursor.id}`;
        if (seen.has(key)) throw Error("repeated_cursor");
        seen.add(key);
      }
    } while (cursor);
    const valueKeys = [...new Set(items.flatMap(item => Object.keys(item.values || {})))].sort();
    const linkKeys = [...new Set(items.flatMap(item => Object.keys(item.link || {})))].sort();
    const columns = ["origin_node_id", "message_id", "ts_ms", "received_at_ms", "measured_at_utc", "received_at_utc", "source_type",
      ...valueKeys.map(key => "values." + key), ...linkKeys.map(key => "link." + key), "values_json", "link_json"];
    const rows = items.map(item => [item.origin_node_id, item.message_id, item.ts, item.received_at_ms,
      csvTimestamp(item.ts), csvTimestamp(item.received_at_ms), item.source_type,
      ...valueKeys.map(key => item.values?.[key]), ...linkKeys.map(key => item.link?.[key]), item.values || {}, item.link ?? null]
      .map(csvCell).join(","));
    const csv = "\uFEFF" + [columns.map(csvCell).join(","), ...rows].join("\r\n") + "\r\n";
    const filename = node.replace(/[^a-zA-Z0-9_-]/g, "_") + "-histori-" + new Date().toISOString().slice(0, 10) + ".csv";
    return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
  } catch (error) {
    console.error(error);
    return responseJson(503, { status: "temporarily_unavailable" });
  }
}

async function readTrend(url, env) {
  const allowed = new Set(["node", "window", "from", "to", "metric"]);
  if ([...url.searchParams.keys()].some(key => !allowed.has(key) || url.searchParams.getAll(key).length !== 1))
    return responseJson(400, { status: "invalid" });
  const node = url.searchParams.get("node"), metric = url.searchParams.get("metric");
  const window = url.searchParams.get("window") || "24h", custom = window === "custom";
  const fromRaw = url.searchParams.get("from"), toRaw = url.searchParams.get("to");
  const from = fromRaw === null ? null : Number(fromRaw), to = toRaw === null ? null : Number(toRaw);
  if (!node || !node.trim() || node.length > 128 || !TREND_METRICS.has(metric) ||
      (!custom && !Object.hasOwn(DASHBOARD_WINDOWS, window)) ||
      (custom && (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from <= 0 || to <= from)) ||
      (!custom && (fromRaw !== null || toRaw !== null)))
    return responseJson(400, { status: "invalid" });
  const now = Date.now(), start = custom ? from : DASHBOARD_WINDOWS[window] === null ? null : now - DASHBOARD_WINDOWS[window];
  const end = custom ? to : null;
  const conditions = ["origin_node_id=?"], params = [node];
  if (start !== null) { conditions.push("ts>=?"); params.push(start); }
  if (end !== null) { conditions.push("ts<?"); params.push(end); }
  const where = conditions.join(" AND ");
  try {
    const exists = await env.DB.prepare("SELECT * FROM node_state WHERE origin_node_id=?").bind(node).first();
    if (!exists) return responseJson(404, { status: "node_not_found" });
    return await cachedRead(env, readKey('trend', url, revisionOf(exists)), 60000, async () => {
    const calculatedAt = Date.now();
    const bounds = await env.DB.prepare(`SELECT COUNT(*) AS total, MIN(ts) AS first_ts, MAX(ts) AS last_ts
      FROM telemetry WHERE ${where}`).bind(...params).first();
    const rangeStart = start ?? bounds.first_ts ?? now;
    const rangeEnd = end ?? (window === "all" ? (bounds.last_ts ?? now) + 1 : Math.max(now, (bounds.last_ts ?? now) + 1));
    if (!bounds.total) return responseJson(200, { metric, range: { from: rangeStart, to: rangeEnd },
      total_messages: 0, buckets: [], calculated_at_ms: calculatedAt, revision: revisionOf(exists) });
    const bucketMs = Math.max(1, Math.ceil((rangeEnd - rangeStart) / 120));
    const path = `$.${metric}`;
    const rows = (await env.DB.prepare(`WITH bucketed AS (
      SELECT id, ts, CAST((ts - ?) / ? AS INTEGER) AS bucket,
        CASE WHEN json_type(values_json, ?) IN ('integer','real') THEN CAST(json_extract(values_json, ?) AS REAL)
             WHEN json_type(link_json, ?) IN ('integer','real') THEN CAST(json_extract(link_json, ?) AS REAL)
        END AS metric_value,
        CASE WHEN json_extract(values_json, '$.anomaly_detected') = 1 THEN 1 ELSE 0 END AS anomaly
      FROM telemetry WHERE ${where}
    ), grouped AS (
      SELECT bucket, MIN(ts) AS first_ts, MAX(ts) AS last_ts, AVG(metric_value) AS avg_value,
        MIN(metric_value) AS min_value, MAX(metric_value) AS max_value,
        COUNT(metric_value) AS sample_count, COUNT(*) AS message_count,
        SUM(anomaly) AS anomaly_count, MAX(CASE WHEN anomaly = 1 THEN id END) AS anomaly_id
      FROM bucketed GROUP BY bucket
    )
    SELECT grouped.*, t.message_id AS anomaly_message_id, t.ts AS anomaly_ts,
      t.received_at_ms AS anomaly_received_at_ms
    FROM grouped LEFT JOIN telemetry t ON t.id = grouped.anomaly_id ORDER BY grouped.bucket`)
      .bind(rangeStart, bucketMs, path, path, path, path, ...params).all()).results;
    return responseJson(200, { metric, range: { from: rangeStart, to: rangeEnd },
      total_messages: bounds.total, buckets: rows, calculated_at_ms: calculatedAt, revision: revisionOf(exists) });
    });
  } catch (error) {
    console.error(error);
    return responseJson(503, { status: "temporarily_unavailable" });
  }
}

async function readMessage(url, env) {
  const allowed = new Set(["node", "message_id"]);
  if ([...url.searchParams.keys()].some(key => !allowed.has(key) || url.searchParams.getAll(key).length !== 1))
    return responseJson(400, { status: "invalid" });
  const node = url.searchParams.get("node"), messageId = url.searchParams.get("message_id");
  if (!node || !node.trim() || node.length > 128 || !messageId || !messageId.trim() || messageId.length > 128)
    return responseJson(400, { status: "invalid" });
  try {
    const row = await env.DB.prepare(`SELECT ${TELEMETRY_COLUMNS} FROM telemetry
      WHERE origin_node_id=? AND message_id=?`).bind(node, messageId).first();
    return row ? responseJson(200, { item: unpack(row) }) : responseJson(404, { status: "message_not_found" });
  } catch (error) {
    console.error(error);
    return responseJson(503, { status: "temporarily_unavailable" });
  }
}

async function readLatest(url, env) {
  if ([...url.searchParams.keys()].some(k => k !== 'node') || url.searchParams.getAll('node').length !== 1 || !url.searchParams.get('node')?.trim())
    return responseJson(400, {status:'invalid'});
  try {
    const row = await env.DB.prepare('SELECT * FROM node_state WHERE origin_node_id=?').bind(url.searchParams.get('node')).first();
    return row ? responseJson(200, {node:unpackNode(row), revision:revisionOf(row), checked_at_ms:Date.now(), configuration:qualityConfig}) : responseJson(404,{status:'node_not_found'});
  } catch { return responseJson(503,{status:'latest_unavailable'}); }
}

const ASSET_PATHS = new Set(["/", "/index.html", "/quality-model.js", "/quality-view.js", "/device-model.js", "/device-view.js", "/source-policy.js", "/refresh-loop.js", "/assets/aurora-header.png", "/fonts/PlusJakartaSans-variable.ttf"]);
async function route(request, env) {
  const url = new URL(request.url);
  if (!env.DB || !env.INGEST_TOKEN) return responseJson(503, { status:"configuration_incomplete" });
  if (url.pathname === "/api/telemetry" && request.method === "POST") return ingest(request, env);
  if (!["GET", "HEAD"].includes(request.method)) return responseJson(405, {status:"method_not_allowed"});
  if (url.pathname === "/health") {
    try { await env.DB.prepare("SELECT 1").first(); return responseJson(200,{status:"ok"}); }
    catch { return responseJson(503,{status:"temporarily_unavailable"}); }
  }
  // No public unscoped/archive reads, including the old GET /api/telemetry route.
  const scope = deviceScope(env);
  if (url.pathname === "/api/nodes") return cachedRead(scope, readKey('nodes',url), 5000, () => readNodes(url, scope));
  if (url.pathname === "/api/latest") return cachedRead(scope, readKey('latest',url), 5000, () => readLatest(url, scope));
  if (url.pathname === "/api/dashboard") return readDashboard(url, scope);
  if (url.pathname === "/api/trend") return readTrend(url, scope);
  if (url.pathname === "/api/message") return readMessage(url, scope);
  if (url.pathname === "/api/export") return exportHistory(url, scope);
  if (url.pathname === "/api/quality") return readQuality(request, scope, qualityConfig);
  if (ASSET_PATHS.has(url.pathname)) {
    if (["/", "/index.html"].includes(url.pathname) && [...url.searchParams.keys()].some(k=>!["node","tab"].includes(k))) {
      const clean = new URL("/",url);for(const key of ["node","tab"])if(url.searchParams.has(key))clean.searchParams.set(key,url.searchParams.get(key));
      return Response.redirect(clean,302);
    }
    const asset = new URL(url);if(asset.pathname === "/")asset.pathname="/index.html";
    return env.ASSETS.fetch(new Request(asset, {method:"GET"}));
  }
  return responseJson(404,{status:"not_found"});
}
export default { async fetch(request, env) {
  const result = await route(request, env), headers = new Headers(result.headers);
  headers.set("Cache-Control","no-store");
  headers.set("X-Content-Type-Options","nosniff");
  headers.set("Referrer-Policy","same-origin");
  headers.set("Content-Security-Policy","default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'");
  return new Response(request.method === "HEAD" ? null : result.body,{status:result.status,headers});
}};
export { canonical, validate };
