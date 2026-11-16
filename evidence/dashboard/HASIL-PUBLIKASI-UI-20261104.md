# Periode grafik diperbaiki — 4 November 2026, 21.18 WIB

Worker aktif `6356cd29-4c31-43a7-a038-a225ce0e11b7`; versi sebelumnya `c9459961-6e7b-4768-a698-28b51f472537`. Source aktif tetap ui-refinement-20261104. Hanya public/index.html berubah. Kontrol bersama Periode/CSV dipindah ke bawah tab Grafik/Riwayat, tepat sebelum grafik. Overflow panel dibuat visible dan lapisan panel disesuaikan agar pilihan menu tidak terpotong atau tertutup grafik. Tidak menggandakan select atau event listener.

38 tes DOM/UI lulus. Browser lokal berhasil klik Semua waktu dan Pilih tanggal, memperlihatkan input tanggal, serta memilih24jam pada viewport390px tanpa lebar halaman berlebih (scrollWidth390). Override ukuran sudah direset. Browser publik berhasil membuka seluruh opsi dan klik7hari. HTML publik200 cocok hash; screenshot dan source sebelum/sesudah tersimpan di evidence/period-controls-20261104. Filter mengubah laporan sesuai perilaku lama; polling ringan, pemetaan23kolom, SOC/PIR/mask, CSV dan backend tidak diubah. Tidak ada perubahan database/credential/firmware atau telemetryPOSTMac.

Rollback bila dibutuhkan ke versi `c9459961-6e7b-4768-a698-28b51f472537`, tanpa reset database. Catatan sebelumnya di bawah adalah riwayat.

---

# Paket TX4November sudah dipetakan — 4 November 2026

Worker aktif `c9459961-6e7b-4768-a698-28b51f472537`; sebelumnya `645ca0b0-16bc-4b12-a163-63726761c61f`. SOC=values.soc; counterPIR=values.pir_cnt; anomaly_mask bitk=kodek terverifikasi pada source TX terbaru. Semua kode aktif1–14 dirender dinamis, tanpa batasdua kartu. NTC3/LM75 dan penghapusan panel diagnostik dipertahankan. Histori lama/CSV dan polling/cache tetap. Aset publik cocok source; API latest200, paket terakhir masih322 tanpa SOC/counter baru. Tidak ada DB/reset/token/firmware terunggah atau telemetryPOSTMac.

RX23kolom dan panduan di ../aurora-protocol-update-20261104. Compile jobs1 dengan placeholder lulus;29tesparser+37UI+8API=74 lokal lulus. Penerimaan/perangkat/cloud baru menunggu upload RX dan TX fisik. Mask adalah OR dalam jendela5detik, counter dapat reset pr/boot; SOC estimasi firmware. Laporan/pemetaan rinci README-MULAI.md dan PEMETAAN.md pada folder persiapan.

Catatan sebelum ini adalah riwayat; kebutuhan definisi mask/SOC/counter sudah dijawab source terbaru, tetapi data fisiknya belum diterima.

---

# Penghapusan panel diagnostik sudah online — 4 November 2026, 20.18 WIB

Worker aktif `645ca0b0-16bc-4b12-a163-63726761c61f`; sebelumnya `f66823f2-122b-4f81-89cf-38d9a9b9bb42`. Source aktif tetap ui-refinement-20261104. Hanya public/device-view.js berubah: panel Diagnostik & paket dan kartu NTC1/2/4/5 dihapus dari halaman utama. Detail pesan/API/CSV mempertahankan data mentah lama; tidak ada penghapusan histori atau perubahan model/kontrak.

36 pemeriksaan UI terarah lulus, termasuk panel hilang, suhu lampu/lingkungan tetap, dan field lama tetap tersedia melalui Detail pesan. Tes lama yang mengharuskan kartu diagnostik disesuaikan dengan keputusan penghapusan; pemeriksaan NA pada model tetap. Worker/query/cache/API/auth dan komponen lain cocok hash rilis sebelumnya. Sintaks JS valid. Browser publik mengonfirmasi nol panel diagnostik/kartu suhu lama dan API latest200. Aset publik cocok hash. Browser localhost tidak tersedia saat pemeriksaan ini; tidak mengklaim pemeriksaan visual lokal tambahan.

Bukti, source sebelum/sesudah, screenshot dan versi pemulihan: `evidence/cleanup-diagnostics-20261104-201501`. Tidak ada database, firmware, hardware atau telemetry POST dari Mac yang diubah/dijalankan.

Format LoRa terbaru belum terintegrasi: source Kalman/TX dan parser RX yang benar-benar digunakan belum diberikan. Paket terakhir publik masih rx-1793787989067-322, lima NTC, tanpa soc/pir_cnt/fault_mask baru. SOC/counter tetap —, pemetaan mask belum ditebak. Setelah source tersedia, sesuaikan jumlah/posisi kolom serta XOR pada RX dan JSON bernama pada dashboard; pertahankan kompatibilitas histori lama. Panel anomali tetap dinamis tanpa batas dua kartu.

Catatan versi sebelumnya di bawah merupakan riwayat.

---

# Publikasi revisi perangkat/mobile AURORA — 4 November 2026

## Hasil

Sudah dipublikasikan ke https://aurora-operator.aurora-cloud.workers.dev/ .
Worker: `f66823f2-122b-4f81-89cf-38d9a9b9bb42`; sebelumnya `f9093669-9518-4842-a92e-6f65ee5eeaf0`. Waktu publikasi: 2026-11-04T12:54:11.568379+00:00 (19.54 WIB).

Source kerja aktif: `ui-refinement-20261104/`. Arsip tepat yang dideploy: `evidence/release-20261104/published-source/`, dengan manifest SHA-256. Hanya tiga berkas aplikasi berbeda dari source publik sebelumnya: `public/index.html`, `public/device-model.js`, `public/device-view.js`. Source root `src/public` belum digabung; jangan deploy konfigurasi root.

- Lampu: duty, cahaya lampu, Suhu lampu dari NTC3 (`sensor_temperature_3`).
- Lingkungan: Suhu lingkungan dari LM75 (`lm75_temperature`), cahaya sekitar, satu Akumulasi deteksi gerak.
- SOC tetap di Baterai bersama tegangan dan arus. Nilai hilang tidak dijadikan nol.
- Status PIR sesaat dan hitungan periode yang belum didukung dihapus dari alur utama. Counter mengikuti nilai perangkat, tanpa menghitung paket boolean atau mereset dari browser.
- Daftar anomali dinamis: tidak dibatasi dua kotak; kode dikenal dirender satu per jenis dengan node/waktu, penanda data lama, dan deduplikasi. Kejadian historis berbeda tidak digabung sebagai gangguan aktif.
- Kartu daftar HP dipertahankan; desktop memakai tabel. Subsistem sebelum grafik, histori, kualitas, filter, pagination, detail pesan dan CSV tetap tersedia.

## Pemeriksaan

60 pemeriksaan lokal lulus: API7, kebijakan sumber7, DOM/UI35, optimasi11. Mencakup NTC3/LM75, NA/nol/negatif, SOC kosong/0/100/invalid, counter kosong/0/42/duplikat/reset0/invalid, satu/tiga/seluruh14 kode anomali dikenal, unknown, API503/pemulihan dan fungsi laporan.

Browser lokal memeriksa lebar320/390/1280px melalui matriks ukuran tetap: halaman tidak melebar, kartu HP dan tabel desktop tampil sesuai. Galeri lokal memperlihatkan empat laporan bersamaan. Ini bukan uji HP fisik atau pembuktian multi-anomali perangkat.

Sesudah deploy: sembilan aset publik cocok hash source; GET latest, daftar dan dashboard24jam HTTP200. Galeri `/__preview/components` dan `/__preview/responsive` HTTP404; node demo tetap404. Browser publik memperlihatkan kelompok Lampu/Lingkungan/Baterai, tanpa banner fixture atau status PIR sesaat. Screenshot dan JSON pemeriksaan tersedia di `evidence/release-20261104/`.

Snapshot sebelum/sesudah sama-sama 322 pengukuran. ID terakhir `rx-1793787989067-322`, sumber `physical`, waktu ukur `1793787989067`, waktu terima `1793787992516` tetap sama. Nilai akhir LM75 38.5°C dan NTC3 `NA`. Pemeriksaan ini hanya GET; tidak mengirim telemetri dari Mac atau melakukan perubahan database, token, migrasi maupun firmware.

Worker/query/cache, timer polling ringan, backoff, jeda tab tersembunyi, ACK/deduplikasi dan key metrik API tetap identik baseline. Tidak ada klaim penghematan harian D1 baru atau keberhasilan hardware baru.

## Field yang masih dibutuhkan dari tim

| Field | Keadaan nyata / kebutuhan |
|---|---|
| NTC3 | Kanal sudah dipetakan sebagai Suhu lampu; paket terakhir NA. Konversi/kalibrasi °C tetap di firmware. |
| LM75 | Sudah diterima dan tampil sebagai Suhu lingkungan. |
| SOC | Belum ada field terkonfirmasi. Tim perlu menetapkan nama field, persen0–100, sumber perhitungan dan validitas. Dashboard tetap —. |
| Akumulasi PIR | Belum ada counter. Tim perlu nama field, definisi kejadian, cakupan, reset/rollover dan identitas sesi. `motion_detected` tidak digunakan sebagai total. Dashboard tetap —. |
| Beberapa anomali live | `anomaly_mask` ada, tetapi definisi bit/versi belum tersedia. Komponen dinamis siap; adaptor live sementara hanya memakai kode prediksi tunggal yang dapat dipetakan secara benar. Tidak menebak bit atau membuat alarm tambahan. |

`OPTIONAL_BINDINGS` di `public/device-model.js` sengaja belum mengikat SOC/counter. Tidak menambahkan array/objek bersarang ke kontrak values. Nilai mentah lama tetap tersedia; pengurangan kartu tidak menghapus histori/CSV. Kalibrasi NTC, default adaptive dimming, kontrol/manual logging dan algoritma tidak diubah.

## Pemulihan dan source berikutnya

Jika revisi UI perlu ditarik, gunakan rollback Worker resmi ke `f9093669-9518-4842-a92e-6f65ee5eeaf0`; tidak perlu reset database atau menjalankan helper reset. Arsip source sebelumnya tetap di `../optimization-20261103/`. Pemulihan merupakan petunjuk, tidak dijalankan pada pekerjaan ini.

Source yang dipublikasikan diarsipkan tanpa fixture, server lokal, tes, dokumentasi maupun credential. Tidak ada layanan baru atau perubahan akses. Paket lokal pengujian tetap terpisah dan tidak ikut di website publik.
