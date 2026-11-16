-- Local preparation only: source-aware maintenance of the existing catalog.
-- No telemetry is deleted. Apply once before the optimized Worker is published.
DROP TRIGGER telemetry_catalog_insert;
CREATE TRIGGER telemetry_catalog_insert AFTER INSERT ON telemetry
WHEN NEW.origin_node_id='AURORA-PJUTS-01' AND NEW.source_type='physical' BEGIN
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

INSERT OR IGNORE INTO node_state(origin_node_id) VALUES ('AURORA-PJUTS-01');
WITH ranked AS (
 SELECT *, MIN(received_at_ms) OVER () AS first_seen,
 MAX(received_at_ms) OVER () AS last_received, COUNT(*) OVER () AS total,
 SUM(CASE WHEN json_extract(values_json,'$.anomaly_detected')=1 THEN 1 ELSE 0 END) OVER () AS anomalies,
 ROW_NUMBER() OVER (ORDER BY ts DESC,id DESC) AS rank
 FROM telemetry WHERE origin_node_id='AURORA-PJUTS-01' AND source_type='physical'
)
UPDATE node_state SET
 first_seen_at_ms=(SELECT first_seen FROM ranked WHERE rank=1),
 last_received_at_ms=(SELECT last_received FROM ranked WHERE rank=1),
 latest_ts=(SELECT ts FROM ranked WHERE rank=1),
 latest_received_at_ms=(SELECT received_at_ms FROM ranked WHERE rank=1),
 latest_message_id=(SELECT message_id FROM ranked WHERE rank=1),
 latest_source_type=(SELECT source_type FROM ranked WHERE rank=1),
 latest_values_json=(SELECT values_json FROM ranked WHERE rank=1),
 latest_link_json=(SELECT link_json FROM ranked WHERE rank=1),
 total_messages=COALESCE((SELECT total FROM ranked WHERE rank=1),0),
 anomaly_events=COALESCE((SELECT anomalies FROM ranked WHERE rank=1),0)
 WHERE origin_node_id='AURORA-PJUTS-01';
