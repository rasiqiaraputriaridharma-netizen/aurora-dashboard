// Draft device profile. No fixture values, identities, dates or inferred sensor locations.
import { isVisibleMeasurement } from './source-policy.js';
export { isVisibleMeasurement, isDemoMeasurement, sourceLabel } from './source-policy.js';
export const DEVICE_PROFILE = 'pjuts-radio-draft-1';
export const DEVICE_FIELDS = [
  ['format', 'packet_format', 'Format paket', '', 'Diagnostik', false],
  ['sequence', 'packet_sequence', 'Urutan paket', '', 'Diagnostik', false],
  ['t', 'device_time_raw', 'Waktu perangkat (mentah)', '', 'Diagnostik', false],
  ['duty', 'duty_raw', 'Duty / PWM', '', 'Lampu', true],
  ['V_main', 'main_voltage', 'Tegangan', 'V', 'Rangkaian utama', true],
  ['I_main', 'main_current', 'Arus', 'A', 'Rangkaian utama', true],
  ['P_main', 'main_power', 'Daya', 'W', 'Rangkaian utama', true],
  ['V_pv', 'pv_voltage', 'Tegangan', 'V', 'Panel surya', true],
  ['I_pv', 'pv_current', 'Arus', 'A', 'Panel surya', true],
  ['P_pv', 'pv_power', 'Daya', 'W', 'Panel surya', true],
  ['V_bat', 'battery_voltage', 'Tegangan', 'V', 'Baterai', true],
  ['I_bat', 'battery_current', 'Arus', 'A', 'Baterai', true],
  ['I_bat_sq', 'battery_current_squared_raw', 'I_bat_sq (mentah)', '', 'Diagnostik', false],
  ...[1, 2, 3, 4, 5].map(n => ['NTC' + n, 'sensor_temperature_' + n, 'Suhu sensor ' + n, '°C', 'Suhu', true]),
  ['T_LM75', 'lm75_temperature', 'Suhu sensor LM75', '°C', 'Suhu', true],
  ['lux_amb', 'lux_ambient', 'Cahaya sekitar', 'lx', 'Lampu', true],
  ['lux_lamp', 'lux_lamp', 'Cahaya lampu', 'lx', 'Lampu', true],
  ['PIR', 'motion_detected', 'Gerak PIR', '', 'Lampu', false],
  ['fault_code', 'prediction_code', 'Kode prediksi', '', 'Prediksi gangguan', false],
  ['fault_label', 'prediction_label', 'Nama prediksi', '', 'Prediksi gangguan', false],
  ['suffix', 'packet_checksum', 'Suffix / checksum', '', 'Diagnostik', false],
].map(([radio, key, label, unit, group, graph]) => ({ radio, key, label, unit, group, graph }));
export const DEVICE_METRICS = DEVICE_FIELDS.filter(field => field.graph);
export const PRIMARY_KEYS = ['battery_voltage', 'pv_power', 'duty_raw', 'lux_lamp', 'lux_ambient', 'prediction_label'];
export function deviceReading(measurement, key) {
  const values = isVisibleMeasurement(measurement) ? measurement.values : null;
  if (!values || values.telemetry_profile !== DEVICE_PROFILE || !Object.hasOwn(values, key)) return { state: 'missing', text: '—' };
  const value = values[key];
  if (value === 'NA') return { state: 'unavailable', text: 'Belum tersedia' };
  const field = DEVICE_FIELDS.find(item => item.key === key);
  if (key === 'prediction_label' && value === 'BATTERY_LOW') return { state: 'present', text: 'Baterai rendah (prediksi)' };
  if (key === 'motion_detected') return typeof value === 'boolean' ? { state: 'present', text: value ? 'Terdeteksi' : 'Tidak terdeteksi' } : { state: 'invalid', text: 'Nilai tidak valid' };
  if (field?.graph && (typeof value !== 'number' || !Number.isFinite(value))) return { state: 'invalid', text: 'Nilai tidak valid' };
  return { state: 'present', text: typeof value === 'number' ? new Intl.NumberFormat('id-ID', { maximumFractionDigits: 6 }).format(value) + (field?.unit ? ' ' + field.unit : '') : String(value) };
}
