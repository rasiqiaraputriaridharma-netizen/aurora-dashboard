// Presentation mapping for the user's example, not a final radio/cloud protocol.
export const FIELD_MAP = [
  ['format'], ['sequence'], ['t'], ['duty'],
  ['V_main', 'V'], ['I_main', 'A'], ['P_main', 'W'],
  ['V_pv', 'V'], ['I_pv', 'A'], ['P_pv', 'W'],
  ['V_bat', 'V'], ['I_bat', 'A'], ['I_bat_sq'],
  ['NTC1', '°C'], ['NTC2', '°C'], ['NTC3', '°C'], ['NTC4', '°C'], ['NTC5', '°C'],
  ['T_LM75', '°C'], ['lux_amb', 'lx'], ['lux_lamp', 'lx'], ['PIR'],
  ['fault_code'], ['fault_label'],
].map(([key, unit = ''], index) => ({ key, unit, index }));

const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
export function parseIffatPacket(input) {
  if (typeof input !== 'string' || input.length > 1024) throw Error('Paket contoh tidak valid.');
  const raw = input.trim(), match = /^(.*)\*([0-9a-fA-F]{2})$/.exec(raw);
  if (!match) throw Error('Suffix paket tidak sesuai contoh.');
  const fields = match[1].split(',');
  if (fields.length !== FIELD_MAP.length || fields[0] !== 'AUR') throw Error('Susunan field paket tidak sesuai contoh.');
  if (!/^[A-Z][A-Z0-9_]{0,47}$/.test(fields[23])) throw Error('Label prediksi tidak valid.');
  const values = {};
  for (const field of FIELD_MAP.slice(1, -1)) {
    const text = fields[field.index];
    if (text === 'NA' && field.index >= 3 && field.index <= 21) {
      values[field.key] = { raw: text, value: null, available: false, unit: field.unit };
      continue;
    }
    if (!NUMBER.test(text) || !Number.isFinite(Number(text))) throw Error('Angka tidak valid: ' + field.key);
    values[field.key] = { raw: text, value: Number(text), available: true, unit: field.unit };
  }
  for (const key of ['sequence', 'fault_code'])
    if (!Number.isSafeInteger(values[key].value) || values[key].value < 0) throw Error('Kode/urutan tidak valid.');
  if (values.PIR.available && ![0, 1].includes(values.PIR.value)) throw Error('PIR pada contoh harus 0, 1 atau NA.');
  return {
    kind: 'user_packet_fixture', mapping_version: 'iffat-example-0.1', raw,
    values, prediction: { code: values.fault_code.value, label: fields[23], verified: false },
    checksum: { raw: match[2], status: 'unverified', reason: 'Algoritme belum tersedia' },
    identity: { origin_node_id: null, message_id: null, boot_session: null },
    time: { measured_at_ms: null, received_at_ms: null }, link: null,
  };
}

export const GROUPS = [
  { title: 'Lampu', fields: [['duty', 'Duty / PWM'], ['lux_lamp', 'Cahaya lampu'], ['lux_amb', 'Cahaya sekitar'], ['PIR', 'Gerak PIR']] },
  { title: 'Panel surya', fields: [['V_pv', 'Tegangan'], ['I_pv', 'Arus'], ['P_pv', 'Daya']] },
  { title: 'Baterai', fields: [['V_bat', 'Tegangan'], ['I_bat', 'Arus']] },
  { title: 'Rangkaian utama', fields: [['V_main', 'Tegangan'], ['I_main', 'Arus'], ['P_main', 'Daya']] },
  { title: 'Suhu', fields: [['NTC1', 'Suhu sensor 1'], ['NTC2', 'Suhu sensor 2'], ['NTC3', 'Suhu sensor 3'], ['NTC4', 'Suhu sensor 4'], ['NTC5', 'Suhu sensor 5'], ['T_LM75', 'Suhu sensor LM75']] },
];

export function formatReading(sample, key) {
  const field = sample.values[key];
  if (!field?.available) return 'Belum tersedia';
  if (key === 'PIR') return field.value === 1 ? 'Terdeteksi' : 'Tidak terdeteksi';
  const number = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 6 }).format(field.value);
  return number + (field.unit ? ' ' + field.unit : '');
}
