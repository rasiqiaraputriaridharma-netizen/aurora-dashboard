// Explicit rules for this trial. No inference about network causes or packet delivery rate.
export function validTimestamp(value) {
  return Number.isSafeInteger(value) && value > 0 && value <= 8640000000000000;
}

export function timestampAge(value, now) {
  if (!validTimestamp(value)) return { ms: null, issue: 'Waktu tidak tersedia atau tidak valid' };
  if (value > now) return { ms: null, issue: 'Waktu berada di masa depan; periksa jam sumber' };
  return { ms: now - value, issue: null };
}

export function receptionDelay(measured, received) {
  if (!validTimestamp(measured) || !validTimestamp(received))
    return { ms: null, issue: 'Waktu ukur/terima tidak valid; keterlambatan tidak dihitung' };
  if (received < measured)
    return { ms: null, issue: 'Waktu terima mendahului waktu ukur (selisih negatif); periksa jam sumber' };
  return { ms: received - measured, issue: null };
}

export function findGaps(rows, config, now) {
  const gaps = [];
  let invalid = 0, future = 0, negativeDelay = 0;
  const valid = [];
  for (const row of rows) {
    if (!validTimestamp(row.ts)) { invalid++; continue; }
    if (row.ts > now) { future++; continue; }
    if (validTimestamp(row.received_at_ms) && row.received_at_ms < row.ts) negativeDelay++;
    valid.push(row);
  }
  valid.sort((a, b) => a.ts - b.ts || String(a.message_id).localeCompare(String(b.message_id)));
  for (let i = 1; i < valid.length; i++) {
    const previous = valid[i - 1], next = valid[i];
    const duration = next.ts - previous.ts;
    if (duration > config.interval_ms + config.tolerance_ms)
      gaps.push({ from_ts: previous.ts, to_ts: next.ts, duration_ms: duration,
        before_message_id: previous.message_id, after_message_id: next.message_id });
  }
  return { gaps, valid_timestamps: valid.length, excluded_invalid: invalid,
    excluded_future: future, negative_delays: negativeDelay };
}

export function qualityStates(data, now, error = null) {
  const latest = data?.latest;
  const measurement = latest ? timestampAge(latest.ts, now) : { ms: null, issue: null };
  const received = latest ? timestampAge(latest.received_at_ms, now) : { ms: null, issue: null };
  const lastPacket = latest ? timestampAge(data.last_received_at_ms, now) : { ms: null, issue: null };
  const delay = latest ? receptionDelay(latest.ts, latest.received_at_ms) : { ms: null, issue: null };
  const stale = data?.configuration?.stale_after_ms ?? 60000;
  return {
    api: error ? 'Dashboard gagal mengambil data; data yang tersimpan belum diperbarui.' : null,
    measurement: !latest ? 'Belum ada pengukuran' : measurement.issue ? 'Waktu pengukuran perlu diperiksa' :
      measurement.ms > stale ? 'Pengukuran terakhir sudah lama' : 'Pengukuran terakhir masih baru',
    reception: !latest ? 'Belum ada kiriman tercatat' : lastPacket.issue ? 'Waktu kiriman perlu diperiksa' :
      lastPacket.ms > stale ? 'Belum ada kiriman baru' : 'Kiriman terakhir baru diterima',
    anomaly: !latest ? 'Status anomali belum tersedia' : latest.anomaly_detected === true ?
      'Anomali dilaporkan' + (latest.source_type === 'simulated' ? ' (simulasi)' : '') :
      latest.anomaly_detected === false ? 'Tidak ada flag anomali pada pengukuran terakhir' : 'Status anomali belum dilaporkan',
    measurementAge: measurement, receivedAge: received, lastPacketAge: lastPacket, delay,
  };
}
