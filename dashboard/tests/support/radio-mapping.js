// Pure draft adapter. The fixture is read only by tests, never by the application.
import { parseIffatPacket } from './legacy/iffat-profile.js';
import { DEVICE_PROFILE, DEVICE_FIELDS } from './legacy/device-model.js';
export function mapRadioValues(raw) {
  const packet = parseIffatPacket(raw), values = { telemetry_profile: DEVICE_PROFILE };
  for (const field of DEVICE_FIELDS) {
    if (field.radio === 'format') values[field.key] = 'AUR';
    else if (field.radio === 'fault_label') values[field.key] = packet.prediction.label;
    else if (field.radio === 'suffix') values[field.key] = packet.checksum.raw;
    else { const item = packet.values[field.radio]; values[field.key] = !item.available ? 'NA' : field.radio === 'PIR' ? item.value === 1 : item.value; }
  }
  values.packet_raw = packet.raw;
  values.checksum_status = 'unverified';
  return values;
}
export function buildDraftDevicePayload(raw, context = {}) {
  const values = mapRadioValues(raw), required = ['origin_node_id', 'message_id', 'boot_session'];
  for (const key of required) if (typeof context[key] !== 'string' || !context[key].trim() || context[key].length > 128) throw Error('Metadata wajib: ' + key);
  if (!Number.isSafeInteger(context.measured_at_ms) || context.measured_at_ms <= 0 || context.measured_at_ms > Date.now() + 86400000) throw Error('Waktu ukur Unix ms yang tepercaya wajib tersedia');
  if (typeof context.verifyChecksum !== 'function' || context.verifyChecksum(raw) !== true) throw Error('Algoritme/verifikasi checksum belum tersedia atau gagal');
  values.checksum_status = 'verified_by_caller'; values.boot_session = context.boot_session;
  return { schema_version: '0.1', origin_node_id: context.origin_node_id, message_id: context.message_id,
    ts: context.measured_at_ms, source_type: 'physical', values };
}
