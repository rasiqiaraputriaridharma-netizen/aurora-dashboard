import { validTimestamp, qualityStates } from './quality-model.js';

const element = (tag, text, cls) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
};
const time = value => {
  if (!validTimestamp(value)) return 'Waktu tidak tersedia atau tidak valid';
  const date = new Date(value);
  return date.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }) + ' [' +
    date.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }) + ']';
};
const duration = value => value < 60000 ? `${Number((value / 1000).toFixed(1))} detik` :
  value < 3600000 ? `${Number((value / 60000).toFixed(1))} menit` :
    value < 86400000 ? `${Number((value / 3600000).toFixed(1))} jam` : `${Number((value / 86400000).toFixed(1))} hari`;
const age = value => value.issue || (value.ms === null ? 'Belum tersedia' : duration(value.ms));
const shortStatus = text => ({
  'Pengukuran terakhir sudah lama': 'Pengukuran lama',
  'Pengukuran terakhir masih baru': 'Pengukuran baru',
  'Waktu pengukuran perlu diperiksa': 'Periksa waktu ukur',
  'Kiriman terakhir baru diterima': 'Kiriman baru diterima',
  'Waktu kiriman perlu diperiksa': 'Periksa waktu kiriman',
  'Tidak ada flag anomali pada pengukuran terakhir': 'Tanpa flag anomali',
  'Status anomali belum dilaporkan': 'Anomali belum dilaporkan',
  'Status anomali belum tersedia': 'Anomali belum tersedia',
}[text] || text);

export class QualityPanel {
  constructor(root, fetcher = (...args) => fetch(...args)) {
    this.root = root; this.fetcher = fetcher; this.serial = 0; this.reset();
  }
  reset() {
    this.controller?.abort(); this.serial++;
    this.data = null; this.error = null; this.key = null; this.loadedAt = null;
    this.pending = false; this.detailError = null; this.snapshot = null; this.root.replaceChildren();
  }
  updateSnapshot(node, configuration) {
    const item = node.measurement;
    this.snapshot = {node:node.origin_node_id, configuration,
      latest:item ? {message_id:item.message_id,ts:item.ts,received_at_ms:item.received_at_ms,
        source_type:item.source_type,anomaly_detected:item.values?.anomaly_detected} : null,
      last_received_at_ms:node.last_received_at_ms};
    this.render();
  }
  async load(node, range) {
    const params = new URLSearchParams({ node, window: range.window });
    if (range.from !== undefined) params.set('from', range.from);
    if (range.to !== undefined) params.set('to', range.to);
    const key = params.toString();
    if (key !== this.key) { const snapshot=this.snapshot; this.reset(); this.snapshot=snapshot?.node===node?snapshot:null; this.key = key; }
    if(this.pending)return;
    this.controller?.abort(); const serial = ++this.serial;
    const controller = this.controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    this.pending = true; this.render();
    try {
      const response = await this.fetcher('/api/quality?' + key, { cache: 'no-store', signal: controller.signal });
      if (!response.ok) throw Error('HTTP ' + response.status);
      const data = await response.json();
      if (data.node !== node || !Array.isArray(data.gaps) || !data.configuration) throw Error('Respons kualitas data tidak valid');
      if (serial !== this.serial) return;
      this.data = data; this.error = null; this.loadedAt = Date.now();
    } catch (error) {
      if (serial === this.serial) this.error = error.name === 'AbortError' ? 'waktu tunggu habis' : error.message;
    } finally {
      clearTimeout(timeout);
      if (serial === this.serial) { this.pending = false; this.render(); }
    }
  }
  render(context = {}) {
    if (Object.hasOwn(context, 'detailError')) this.detailError = context.detailError;
    const notesOpen = this.root.querySelector?.('.quality-notes')?.open ?? false;
    this.root.replaceChildren();
    const rangeData = this.data;
    const data = rangeData ? {...rangeData, ...(this.snapshot || {})} : this.snapshot ? {
      ...this.snapshot, gaps:[],valid_timestamps:0,excluded_invalid:0,excluded_future:0,negative_delays:0
    } : null;
    const error = this.error || this.detailError;
    if (error) {
      const alert = element('p', this.detailError ? 'Dashboard gagal mengambil data. Data belum diperbarui.' : 'Dashboard gagal mengambil data kualitas. Perhitungan jeda belum diperbarui.', 'quality-alert api-alert');
      alert.title = String(error); this.root.append(alert);
    }
    if (!data) {
      this.root.append(element('p', error ? 'Kualitas data belum tersedia.' : 'Memuat kualitas data…', 'note'));
      return;
    }
    if (error && rangeData) this.root.append(element('p', 'Jeda memakai hasil tersimpan · ' + time(rangeData.checked_at_ms), 'note'));
    const state = qualityStates(data, Date.now(), error), latest = data.latest;
    const details = element('details', undefined, 'quality-notes');
    details.open = notesOpen;
    details.append(element('summary', 'Detail kualitas'));
    const lag = !latest ? 'Belum tersedia' : state.measurementAge.issue || state.receivedAge.issue || age(state.delay);
    const summary = element('dl', undefined, 'quality-summary');
    for (const [label, value] of [
      ['Usia data', age(state.measurementAge)],
      ['Keterlambatan', lag],
      ['Jeda pengukuran', data.valid_timestamps < 2 ? 'Belum dinilai' : String(data.gaps.length)],
    ]) {
      const group = element('div');
      const stale = label === 'Usia data' && latest && (state.measurementAge.issue || state.measurementAge.ms > data.configuration.stale_after_ms);
      group.append(element('dt', label), element('dd', value, stale ? 'stale' : undefined));
      summary.append(group);
    }
    this.root.append(summary);
    const badges = element('div', undefined, 'quality-badges');
    const measurementStyle = state.measurementAge.issue ? 'warning' : latest && state.measurementAge.ms > data.configuration.stale_after_ms ? 'stale' : 'unknown';
    const receptionStyle = state.lastPacketAge.issue ? 'warning' : latest && state.lastPacketAge.ms > data.configuration.stale_after_ms ? 'stale' : 'unknown';
    badges.append(element('span', shortStatus(state.measurement), 'badge ' + measurementStyle),
      element('span', shortStatus(state.reception), 'badge ' + receptionStyle),
      element('span', shortStatus(state.anomaly), 'badge ' + (latest?.anomaly_detected === true ? 'warning' : 'unknown')));
    details.append(badges);
    const fields = [
      ['Diukur', latest ? time(latest.ts) : 'Belum ada pengukuran'],
      ['Diterima cloud', latest ? time(latest.received_at_ms) : 'Belum tersedia'],
      ['Kiriman terakhir', latest ? time(data.last_received_at_ms) : 'Belum ada kiriman'],
      ['Usia kiriman', age(state.lastPacketAge)],
    ];
    const list = element('dl', undefined, 'quality-fields');
    for (const [label, value] of fields) {
      const group = element('div'); group.append(element('dt', label), element('dd', value)); list.append(group);
    }
    details.append(list);
    if (data.excluded_invalid || data.excluded_future || data.negative_delays)
      this.root.append(element('p', `Periksa waktu dalam rentang: ${data.excluded_invalid} timestamp ukur tidak valid, ${data.excluded_future} di masa depan (keduanya dikecualikan dari perhitungan celah), ${data.negative_delays} selisih waktu terima negatif.`, 'quality-alert'));
    if(rangeData?.checked_at_ms) this.root.append(element('p','Jeda dihitung · '+time(rangeData.checked_at_ms),'note'));
    else details.append(element('p','Jeda belum dihitung.','note'));
    this.root.append(details);
  }
}
