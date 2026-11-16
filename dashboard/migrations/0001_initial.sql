CREATE TABLE telemetry (
    id INTEGER PRIMARY KEY,
    origin_node_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    ts INTEGER NOT NULL,
    received_at_ms INTEGER NOT NULL,
    source_type TEXT NOT NULL,
    values_json TEXT NOT NULL,
    link_json TEXT NOT NULL,
    UNIQUE (origin_node_id, message_id)
);
CREATE INDEX telemetry_by_node_time ON telemetry (origin_node_id, ts DESC, id DESC);
CREATE INDEX telemetry_by_time ON telemetry (ts DESC, id DESC);

CREATE TABLE login_attempts (
    ip TEXT PRIMARY KEY,
    failures INTEGER NOT NULL,
    blocked_until_ms INTEGER NOT NULL
);
