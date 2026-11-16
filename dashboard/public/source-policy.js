// Public deployment: one commissioned PJUTS, physical measurements only.
export const PRIMARY_NODE_ID = 'AURORA-PJUTS-01';
// Retained for compatibility with archived tools; this node is no longer accepted.
export const DEMO_NODE_ID = 'AURORA-DEMO-ESP32';
export function isDemoMeasurement(item) {
  return item?.origin_node_id === DEMO_NODE_ID && item?.source_type === 'simulated';
}
export function isVisibleMeasurement(item) {
  return item?.origin_node_id === PRIMARY_NODE_ID && item?.source_type === 'physical';
}
export function sourceLabel(item) {
  return isVisibleMeasurement(item) ? 'Perangkat' : '—';
}
