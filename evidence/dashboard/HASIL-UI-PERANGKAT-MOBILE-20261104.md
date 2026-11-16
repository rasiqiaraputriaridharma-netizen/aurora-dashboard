> Riwayat preview sebelum revisi terakhir. Status dan pemetaan terkini: HASIL-PUBLIKASI-UI-20261104.md. LM75 sudah dipulihkan sebagai Suhu lingkungan; UI gerak hanya akumulasi. Revisi sudah dipublikasikan, bukan menunggu persetujuan lagi.

# Perapian dashboard AURORA — preview lokal, 4 November 2026

## Status dan asal source

Source dasar: ../optimization-20261103, versi publik f9093669-9518-4842-a92e-6f65ee5eeaf0. Enam aset yang terkait tampilan dicocokkan lewat GET dan seluruh hash identik sebelum perubahan. Satu GET latest dipakai hanya untuk inventaris nama field. Tidak ada POST telemetri, perubahan cloud/database/firmware, instalasi paket atau subagen.

Salinan sebelum perubahan ada di baseline/. Manifest/hash dan hasil GET tersedia di evidence/. Source salinan belajar aurora-learning tidak dipakai.

Revisi terbaru pengguna menggantikan rencana suhu baterai/LM75: suhu utama sekarang **Suhu lampu dari NTC3**. Tidak ada kartu suhu baterai atau LM75 pada pembacaan utama. Kanal lain dari histori lama tetap tersimpan dan dapat dilihat melalui detail pesan/diagnostik/CSV.

## Yang selesai

- HP menampilkan kartu per PJUTS: nama, wilayah, kondisi, waktu kiriman, pembacaan singkat dan Buka detail. Tabel desktop dipertahankan. Keduanya memakai respons katalog yang sama, tanpa query tambahan untuk kartu.
- Pembacaan Lampu ada di atas. Kelompok Baterai, Gerak, Panel surya, Rangkaian utama dan diagnostik berada sebelum kualitas/grafik, tersedia pada kedua tab detail.
- Baterai menempatkan SOC sebagai angka dan batang horizontal, diikuti tegangan serta arus. Pembacaan yang sama tidak diulang di ringkasan atas. Field SOC yang belum tersedia tetap —, tanpa batang terisi atau label sehat/rusak.
- Suhu lampu memakai sensor_temperature_3 saja. Tidak ada fallback ke LM75, perataan suhu atau konversi voltage divider pada browser.
- Gerak membedakan status PIR, total deteksi, dan kejadian pada periode terpilih. Ketiganya tidak disamakan. Pemilih periode tersedia di detail, tidak tersembunyi hanya di tab Riwayat.
- Area Deteksi anomali dan Perlu perhatian memakai komponen yang bisa merender satu kartu per kode yang telah dikenali, dengan node dan waktu sampel. Sampel lama diberi Data lama. Kejadian historis tidak digabung sebagai gangguan yang aktif bersamaan.
- Grafik SVG menyesuaikan lebar wadah; histori tetap memiliki scroll tabel sendiri. Pagination, pemilih metrik/periode, detail pesan, CSV dan kualitas tetap tersedia.

## Field dan batas integrasi

| Informasi | Field/adaptor sekarang | Keputusan |
|---|---|---|
| Suhu lampu | values.sensor_temperature_3, °C | Label baru mengikuti revisi pengguna; nilai sudah dalam °C dari firmware |
| NTC1/2/4/5 dan LM75 | field lama tetap tersedia | Dikeluarkan dari pembacaan/selector suhu utama; tersedia di diagnostik dan ekspor jika pernah dikirim |
| Tegangan/arus baterai | battery_voltage/battery_current | Tetap mempertahankan nol dan arus negatif |
| SOC | OPTIONAL_BINDINGS.socPercent = null | Belum ada SOC pada snapshot publik; tidak menghitung dari tegangan. Hubungkan setelah nama field, skala0–100 dan sumber algoritma dikonfirmasi |
| Status PIR | motion_detected boolean | Hanya status, bukan penghitung kejadian |
| Total deteksi PIR | OPTIONAL_BINDINGS.motionTotal = null | Revisi menjanjikan counter, tetapi nama field dan semantik reset belum tersedia |
| Kejadian per periode | input ringkasan lengkap ke komponen, belum ada adaptor data nyata | — sampai tersedia data/ringkasan yang cukup untuk seluruh periode |
| Prediksi tunggal | prediction_code + anomaly_detected | Nama kode0–14 diperiksa pada AlgoritmaKode.h tim. Unknown tidak dijadikan kartu alarm |
| Beberapa anomali | komponen daftar laporan terverifikasi | Diuji dengan dua laporan dalam satu fixture; adaptor live belum mengekstrak beberapa laporan |
| anomaly_mask | Sudah ada pada latest publik | Definisi bit belum ditemukan; tidak ditebak atau dipecah menjadi gangguan secara sepihak |
| Mode operasi | OPTIONAL_BINDINGS.operationMode = null | Adaptive adalah default yang diminta untuk firmware; dashboard belum memiliki field mode terkonfirmasi dan tidak menambahkan kontrol mode |

OPTIONAL_BINDINGS berada di public/device-model.js dan sengaja null. Ini tempat pemetaan setelah kontrak disepakati, bukan nama field baru yang otomatis diwajibkan API. Nilai contoh komponen berasal dari opsi fixture lokal; tidak disisipkan ke values perangkat atau database cloud.

### Kebutuhan spesifik kepada Iffat/tim firmware

1. Kirim NTC3 sebagai suhu lampu dalam °C, dipetakan sink ke sensor_temperature_3. Revisi voltage divider: pull-up33kΩ dan NTC pull-down nominal100kΩ. Firmware menangani pembacaan, kurva/Beta dan kalibrasinya; resistor saja belum menentukan konversi temperatur lengkap. Serial logging serta seleksi kanal adalah bagian firmware.
2. Tentukan nama field total deteksi PIR, definisi satu kejadian, kapan counter bertambah, reset/rollover dan identitas boot/sesi. Boolean true berulang bukan beberapa kejadian. Untuk jumlah per periode, perlu event bertanggal atau ringkasan/delta counter lengkap dengan batas waktu dan kontinuitas yang memadai; paket duplikat/reset/gap tidak boleh menambah hitungan secara keliru. Jangan menghitung hanya halaman100baris pertama. Belum ada penghitungan range dari perangkat nyata pada tahap ini.
3. Konfirmasi field SOC, satuan/skala, dan algoritma/perangkat sumber. Perhitungan diharapkan dari tim firmware; dashboard menerima hasilnya.
4. Berikan definisi bit anomaly_mask beserta versi kode dan contoh satu/dua gangguan bersamaan. Saat ini komponen multi-kartu siap, tetapi makna field live belum dapat diverifikasi.
5. Default adaptive dimming (cahaya, daya PV dan PIR) serta pergantian manual/logging melalui serial dikerjakan pada firmware. Jika mode ingin ditampilkan, kirim field mode dengan nilai yang disepakati. Tidak ada pengubahan kontrol/dimming/Kalman pada pekerjaan dashboard ini.

## Pemeriksaan

59 pemeriksaan host lulus: API7, kebijakan sumber7, alur DOM/tampilan34, optimasi11. Dua penyesuaian harness: metadata wilayah fixture ditetapkan Yogyakarta agar sesuai skenario, dan pembanding performa tetap menunjuk baseline sebelum optimasi yang benar. Pemeriksaan aktual nilai/ACK/kueri tidak dilemahkan.

Mencakup SOC kosong/NA/0/75/100/invalid, NTC3 nol/NA/tidak dikirim tanpa fallback, arus negatif, komponen dua kode/unknown/duplikat, PIR boolean bukan total, total0sah, ringkasan periode berbeda/tidak lengkap, API503/pemulihan, filter, pagination, CSV dan polling latest saja.

Browser memeriksa lebar390px langsung. Karena override ukuran browser tidak selalu diterapkan, matriks iframe berukuran tetap dipakai untuk320/390/1280px. Halaman aplikasi pada320/390 tidak melebar, kartu menggantikan tabel pada HP, desktop mempertahankan tabel. Histori320px memuat100baris dan tombol halaman berikutnya; SVG266px tetap di wadah. Pengujian komponen memperlihatkan dua kartu gangguan dan batang SOC75/0/100 yang berbeda dari nilai tidak tersedia/invalid. Keadaan kosong dan pemuatan pertama503 membedakan registry satu node dari jumlah tidak diketahui.

Matriks dan screenshot ada di evidence/. Ini pemeriksaan renderer browser pada ukuran layar, bukan uji HP fisik, radio, sensor atau algoritma. Hasil uji kegagalan/pemulihan browser tambahan dicatat terpisah pada evidence/browser-final.json.

Kode Worker, migrasi, query, autentikasi, ACK/deduplikasi, cache dan timer tidak diubah. Daftar keys DEVICE_METRICS tetap lengkap untuk kompatibilitas API dan histori; hanya label/group kanalNTC3 dan pilihan metrik yang terlihat di UI disesuaikan.

## Preview

- http://127.0.0.1:8888/ — daftar dan detail dengan fixture lokal berlabel.
- http://127.0.0.1:8888/?node=AURORA-PJUTS-01 — detail.
- http://127.0.0.1:8888/__preview/components — SOC0/75/100/kosong/invalid dan dua anomali; seluruhnya fixture.
- http://127.0.0.1:8889/ — registry tanpa pengukuran.
- http://127.0.0.1:8890/ — API503buatan.
- http://127.0.0.1:8888/__preview/responsive — matriks sebelum/sesudah dan keadaan pengujian.

Server GET/HEAD-only mendengarkan127.0.0.1, memakai SQLite memori. Penyajian fixture mengizinkan frame hanya dari harness loopback8888; header keamanan Worker/produksi tidak diubah. Jangan menyalin pengaturan frame server pengujian ke cloud.

Belum deploy. Tidak ada klaim bahwa SOC, counter PIR per periode, multi-anomali live, adaptive dimming atau penerimaan NTC3 fisik telah berhasil diuji.
