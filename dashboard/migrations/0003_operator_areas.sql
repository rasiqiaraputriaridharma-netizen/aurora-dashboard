-- Operator grouping is deployment metadata, never inferred from a telemetry ID.
ALTER TABLE node_state ADD COLUMN area_code TEXT NOT NULL DEFAULT '';
CREATE INDEX node_state_by_area_received ON node_state (area_code, last_received_at_ms DESC, origin_node_id);
