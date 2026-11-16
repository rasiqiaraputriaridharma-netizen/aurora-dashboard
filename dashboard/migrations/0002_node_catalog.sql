-- Materialized catalog: one row per origin, updated atomically only for a new telemetry row.
CREATE TABLE node_state (
    origin_node_id TEXT PRIMARY KEY,
    first_seen_at_ms INTEGER,
    last_received_at_ms INTEGER,
    latest_ts INTEGER,
    latest_received_at_ms INTEGER,
    latest_message_id TEXT,
    latest_source_type TEXT,
    latest_values_json TEXT,
    latest_link_json TEXT,
    total_messages INTEGER NOT NULL DEFAULT 0,
    anomaly_events INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX node_state_by_received ON node_state (last_received_at_ms DESC, origin_node_id);
CREATE INDEX telemetry_anomaly_by_node_time ON telemetry (origin_node_id, ts DESC, id DESC)
    WHERE json_extract(values_json, '$.anomaly_detected') = 1;

INSERT INTO node_state (origin_node_id) VALUES ('AURORA-PJUTS-01'), ('AURORA-PJUTS-02');

WITH ranked AS (
    SELECT origin_node_id, message_id, ts, received_at_ms, source_type, values_json, link_json,
           MIN(received_at_ms) OVER (PARTITION BY origin_node_id) AS first_seen,
           MAX(received_at_ms) OVER (PARTITION BY origin_node_id) AS last_received,
           COUNT(*) OVER (PARTITION BY origin_node_id) AS total,
           SUM(CASE WHEN json_extract(values_json, '$.anomaly_detected') = 1 THEN 1 ELSE 0 END)
               OVER (PARTITION BY origin_node_id) AS anomalies,
           ROW_NUMBER() OVER (PARTITION BY origin_node_id ORDER BY ts DESC, id DESC) AS rank
    FROM telemetry
)
INSERT INTO node_state (origin_node_id, first_seen_at_ms, last_received_at_ms, latest_ts,
    latest_received_at_ms, latest_message_id, latest_source_type, latest_values_json, latest_link_json,
    total_messages, anomaly_events)
SELECT origin_node_id, first_seen, last_received, ts, received_at_ms, message_id, source_type,
       values_json, link_json, total, anomalies
FROM ranked WHERE rank = 1
ON CONFLICT(origin_node_id) DO UPDATE SET
    first_seen_at_ms = excluded.first_seen_at_ms,
    last_received_at_ms = excluded.last_received_at_ms,
    latest_ts = excluded.latest_ts,
    latest_received_at_ms = excluded.latest_received_at_ms,
    latest_message_id = excluded.latest_message_id,
    latest_source_type = excluded.latest_source_type,
    latest_values_json = excluded.latest_values_json,
    latest_link_json = excluded.latest_link_json,
    total_messages = excluded.total_messages,
    anomaly_events = excluded.anomaly_events;

CREATE TRIGGER telemetry_catalog_insert AFTER INSERT ON telemetry BEGIN
    INSERT INTO node_state (origin_node_id, first_seen_at_ms, last_received_at_ms, latest_ts,
        latest_received_at_ms, latest_message_id, latest_source_type, latest_values_json, latest_link_json,
        total_messages, anomaly_events)
    VALUES (NEW.origin_node_id, NEW.received_at_ms, NEW.received_at_ms, NEW.ts,
        NEW.received_at_ms, NEW.message_id, NEW.source_type, NEW.values_json, NEW.link_json,
        1, CASE WHEN json_extract(NEW.values_json, '$.anomaly_detected') = 1 THEN 1 ELSE 0 END)
    ON CONFLICT(origin_node_id) DO UPDATE SET
        first_seen_at_ms = MIN(COALESCE(node_state.first_seen_at_ms, excluded.first_seen_at_ms), excluded.first_seen_at_ms),
        last_received_at_ms = MAX(COALESCE(node_state.last_received_at_ms, excluded.last_received_at_ms), excluded.last_received_at_ms),
        latest_ts = CASE WHEN node_state.latest_ts IS NULL OR excluded.latest_ts >= node_state.latest_ts THEN excluded.latest_ts ELSE node_state.latest_ts END,
        latest_received_at_ms = CASE WHEN node_state.latest_ts IS NULL OR excluded.latest_ts >= node_state.latest_ts THEN excluded.latest_received_at_ms ELSE node_state.latest_received_at_ms END,
        latest_message_id = CASE WHEN node_state.latest_ts IS NULL OR excluded.latest_ts >= node_state.latest_ts THEN excluded.latest_message_id ELSE node_state.latest_message_id END,
        latest_source_type = CASE WHEN node_state.latest_ts IS NULL OR excluded.latest_ts >= node_state.latest_ts THEN excluded.latest_source_type ELSE node_state.latest_source_type END,
        latest_values_json = CASE WHEN node_state.latest_ts IS NULL OR excluded.latest_ts >= node_state.latest_ts THEN excluded.latest_values_json ELSE node_state.latest_values_json END,
        latest_link_json = CASE WHEN node_state.latest_ts IS NULL OR excluded.latest_ts >= node_state.latest_ts THEN excluded.latest_link_json ELSE node_state.latest_link_json END,
        total_messages = node_state.total_messages + 1,
        anomaly_events = node_state.anomaly_events + excluded.anomaly_events;
END;
