import { PRIMARY_NODE_ID } from '../public/source-policy.js';
// Only the commissioned physical node is exposed on every read path.
// No CREATE VIEW, migration or writes are performed on either database.
export function deviceScope(env) {
  const predicate = `source_type='physical' AND origin_node_id='${PRIMARY_NODE_ID}'`;
  const visible = `(SELECT * FROM telemetry WHERE ${predicate})`;
  // Catalog counters are maintained by migration 0004's source-aware INSERT trigger.
  // Reading one node must not rank or recount its history.
  const states = `(SELECT * FROM node_state WHERE origin_node_id='${PRIMARY_NODE_ID}')`;
  function statement(sql, args = []) {
    const scopedSql = sql.replace(/\bFROM telemetry\b/g, 'FROM ' + visible).replace(/\bFROM node_state\b/g, 'FROM ' + states);
    return {
      bind: (...values) => statement(sql, values),
      first: () => env.DB.prepare(scopedSql).bind(...args).first(),
      all: () => env.DB.prepare(scopedSql).bind(...args).all(),
      run: async () => { throw Error('Device scope is read-only'); },
    };
  }
  return { ...env, _cacheIdentity: env.DB, DB: { prepare: sql => statement(sql) } };
}
