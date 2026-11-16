import { PRIMARY_NODE_ID } from '../public/source-policy.js';
// Only the commissioned physical node is exposed on every read path.
// No CREATE VIEW, migration or writes are performed on either database.
export function deviceScope(env) {
  const predicate = `source_type='physical' AND origin_node_id='${PRIMARY_NODE_ID}'`;
  const visible = `(SELECT * FROM telemetry WHERE ${predicate})`;
  const states = `(SELECT registry.origin_node_id, registry.area_code,
    ranked.first_seen AS first_seen_at_ms, ranked.last_received AS last_received_at_ms,
    ranked.ts AS latest_ts, ranked.received_at_ms AS latest_received_at_ms,
    ranked.message_id AS latest_message_id, ranked.source_type AS latest_source_type,
    COALESCE(ranked.values_json,'{}') AS latest_values_json,
    COALESCE(ranked.link_json,'{}') AS latest_link_json,
    COALESCE(ranked.total,0) AS total_messages, COALESCE(ranked.anomalies,0) AS anomaly_events
    FROM node_state registry LEFT JOIN (
      SELECT *, MIN(received_at_ms) OVER (PARTITION BY origin_node_id) AS first_seen,
        MAX(received_at_ms) OVER (PARTITION BY origin_node_id) AS last_received,
        COUNT(*) OVER (PARTITION BY origin_node_id) AS total,
        SUM(CASE WHEN json_extract(values_json,'$.anomaly_detected')=1 THEN 1 ELSE 0 END)
          OVER (PARTITION BY origin_node_id) AS anomalies,
        ROW_NUMBER() OVER (PARTITION BY origin_node_id ORDER BY ts DESC,id DESC) AS rank
      FROM telemetry WHERE ${predicate}
    ) ranked ON ranked.origin_node_id=registry.origin_node_id AND ranked.rank=1 WHERE registry.origin_node_id='${PRIMARY_NODE_ID}')`;
  function statement(sql, args = []) {
    const scopedSql = sql.replace(/\bFROM telemetry\b/g, 'FROM ' + visible).replace(/\bFROM node_state\b/g, 'FROM ' + states);
    return {
      bind: (...values) => statement(sql, values),
      first: () => env.DB.prepare(scopedSql).bind(...args).first(),
      all: () => env.DB.prepare(scopedSql).bind(...args).all(),
      run: async () => { throw Error('Device scope is read-only'); },
    };
  }
  return { ...env, DB: { prepare: sql => statement(sql) } };
}
