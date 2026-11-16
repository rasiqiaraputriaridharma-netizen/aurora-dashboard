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
  ...[1, 2, 3, 4, 5].map(n => ['NTC' + n, 'sensor_temperature_' + n, n === 3 ? 'Suhu lampu' : 'Suhu sensor ' + n, '°C', n === 3 ? 'Lampu' : 'Suhu', true]),
  ['T_LM75', 'lm75_temperature', 'Suhu lingkungan', '°C', 'Lingkungan', true],
  ['lux_amb', 'lux_ambient', 'Cahaya sekitar', 'lx', 'Lingkungan', true],
  ['lux_lamp', 'lux_lamp', 'Cahaya lampu', 'lx', 'Lampu', true],
  ['PIR', 'motion_detected', 'Gerak PIR', '', 'Lampu', false],
  ['fault_code', 'prediction_code', 'Kode prediksi', '', 'Prediksi gangguan', false],
  ['fault_label', 'prediction_label', 'Nama prediksi', '', 'Prediksi gangguan', false],
  ['soc', 'soc', 'SOC', '%', 'Baterai', true],
  ['pir_cnt', 'pir_cnt', 'Akumulasi deteksi gerak', '', 'Lingkungan', false],
  ['suffix', 'packet_checksum', 'Suffix / checksum', '', 'Diagnostik', false],
].map(([radio, key, label, unit, group, graph]) => ({ radio, key, label, unit, group, graph }));
export const DEVICE_METRICS = DEVICE_FIELDS.filter(field => field.graph);
// Keep DEVICE_METRICS complete for the existing API and historical exports.
export const VISIBLE_DEVICE_METRICS = DEVICE_METRICS.filter(field => !['soc','sensor_temperature_1','sensor_temperature_2','sensor_temperature_4','sensor_temperature_5'].includes(field.key));
export const PRIMARY_KEYS = ['duty_raw', 'lux_lamp', 'sensor_temperature_3'];
// Unbound until the team confirms actual JSON field names and units.
export const OPTIONAL_BINDINGS = Object.freeze({socPercent:"soc",motionTotal:"pir_cnt",operationMode:null});
export function optionalReading(measurement, field, {min=0,max=Number.MAX_SAFE_INTEGER,integer=false}={}) {
  if (!isVisibleMeasurement(measurement) || !field || !Object.hasOwn(measurement.values||{},field)) return {state:'missing',text:'—'};
  const value=measurement.values[field];
  if(value==='NA')return {state:'unavailable',text:'Belum tersedia'};
  if(typeof value!=='number'||!Number.isFinite(value)||value<min||value>max||(integer&&!Number.isSafeInteger(value)))return {state:'invalid',text:'Nilai tidak valid'};
  return {state:'present',value,text:new Intl.NumberFormat('id-ID',{maximumFractionDigits:1}).format(value)};
}
export function socReading(value) {
  if(value===undefined)return {state:'missing',text:'—'};
  if(value==='NA')return {state:'unavailable',text:'Belum tersedia'};
  if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>100)return {state:'invalid',text:'Nilai tidak valid'};
  return {state:'present',value,text:new Intl.NumberFormat('id-ID',{maximumFractionDigits:1}).format(value)+'%'};
}
// Verified names: team firmware sink/src/AlgoritmaKode.h. Mask bits are undocumented.
export const ANOMALY_LABELS = Object.freeze({1:'Produksi panel rendah',2:'Sensor panel',3:'Tegangan panel',4:'Baterai rendah',5:'Kondisi baterai',6:'Tegangan baterai tinggi',7:'Gangguan lampu',8:'Gangguan beban',9:'Kebocoran beban',10:'Sensor cahaya',11:'Suhu tidak wajar',12:'Suhu berlebih',13:'Komunikasi',14:'Data komunikasi'});
export function reportedAnomalies(measurement) {
  if(!isVisibleMeasurement(measurement))return {state:'missing',reports:[]};
  const v=measurement.values||{},code=v.prediction_code;
  if(Object.hasOwn(v,'anomaly_mask')){
    const mask=v.anomaly_mask;
    if(!Number.isSafeInteger(mask)||mask<0||mask>65535)return {state:'missing',reports:[]};
    const reports=Object.keys(ANOMALY_LABELS).map(Number).filter(k=>(mask&(1<<k))!==0).map(code=>({code,label:ANOMALY_LABELS[code]}));
    if(reports.length)return {state:'reported',reports};
    if(mask!==0)return {state:'missing',reports:[]};
  }
  if(v.anomaly_detected===true&&Number.isSafeInteger(code)&&Object.hasOwn(ANOMALY_LABELS,code))return {state:'reported',reports:[{code,label:ANOMALY_LABELS[code]}]};
  if(v.anomaly_detected===false&&code===0&&v.prediction_label==='NONE')return {state:'none',reports:[]};
  return {state:'missing',reports:[]};
}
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
