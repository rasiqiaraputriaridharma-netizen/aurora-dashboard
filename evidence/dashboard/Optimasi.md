# Publikasi optimasi AURORA — 3 November 2026

## Hasil

Optimasi yang disetujui sudah online pada https://aurora-operator.aurora-cloud.workers.dev/ . Versi aktif `f9093669-9518-4842-a92e-6f65ee5eeaf0`, menggantikan `c7b112a7-2d25-4095-99d7-32478182b139`.

Publikasi memakai source optimasi yang diarsipkan, bukan HTML root yang berisi revisi responsif/alarm lain. SQL0004 memperbaiki pemeliharaan ringkasan physical; diterapkan sekali, tercatat di ledger migrasi. Tidak mengubah autentikasi, token, firmware, interval sensor, retensi atau kontrak telemetri.

## Bukti

- 53 pemeriksaan host, bundel dry-run dan browser preview lulus pada tahap persiapan; source aplikasi yang dideploy cocok hash yang diperiksa. Tidak mengulang tes tanpa perubahan aplikasi.
- Cadangan SQL sebelum/sesudah lolos integrity check. Telemetri0→0; satu registry PJUTS-01/Yogyakarta dan total physical0 cocok. Tidak ada baris mentah yang dihapus oleh publikasi ini.
- 9 aset publik identik dengan source yang ditinjau. Latest200 menampilkan PJUTS-01 tanpa pengukuran; demo/02 tetap404.
- Dua SELECT resmi yang setara lookup latest dan COUNT registry masing-masing mencatat1rows_read,0rows_written. Ini pengukuran dua query, bukan total pemakaian harian atau uji dengan histori besar di D1.
- Daftar, halaman histori, grafik, kualitas dan CSV masih503. Satu capture log Worker pada GET daftar mengonfirmasi kuota baca harian D1 habis. Setelah sebab jelas, pemeriksaan data cloud dihentikan. Keberhasilan SELECT melalui CLI tidak meniadakan penolakan kuota pada Worker.
- Tidak ada kiriman telemetri Mac, upload firmware atau pengoperasian alat. Pengiriman sensor fisik belum diuji pada publikasi ini.

## Status operasional

**Deploy selesai; pembacaan data publik belum pulih seluruhnya karena kuota.** HTML/aset tersedia. Registry tidak hilang. Tunggu batas harian00.00UTC/07.00WIB; pada saat pemeriksaan ini berikutnya4November07.00WIB. Setelah itu periksa daftar/detail dahulu dengan satu tab. Saat belum ada telemetri, jumlah pengukuran0 dan grafik kosong adalah benar.

Histori/grafik/celah adalah laporan snapshot yang diperbarui melalui navigasi, filter, pagination, metrik atau tombol Perbarui laporan. Latest diperiksa sekitar5detik saat tab terlihat; backoff ketika gagal. Histori24jam/sebulan tidak otomatis menghapus data. Histori sebelum reset tidak kembali online dengan perubahan filter; tersedia pada cadangan sebelumnya.

Estimasi persiapan: lookup status1–2baris setiap5detik≈17.280–34.560baris/hari/pengguna, di luar unggahan, laporan, CSV, indeks/trigger, pengunjung dan cache dingin. Klaim Free cukup untuk24/7/arsip bulanan tetap menunggu pengukuran nyata. Tidak membuat jadwal retensi atau mengurangi histori.

## Source, bukti dan pemulihan

Gunakan `optimization-20261103/wrangler.toml` sebagai konfigurasi source publik saat ini. Folder root `src/public` tetap pekerjaan lain yang belum digabung; jangan deploy root langsung dan jangan mengulang helper publikasi/reset yang sudah selesai.

Bukti publikasi ditunjuk `evidence/optimization-publication-path.txt`: status/versi, manifest source, salinan reviewed-source, hash aset, respons GET, metadata query dan kesimpulan. CadanganSQL/logCLI berada di folder.private yang tercatat di status; jangan dibagikan atau masuk aset publik.

Pemulihan darurat Worker ke versi sebelumnya hanya bila ada regresi terbukti; kuota503bukan alasan rollback. Versi lama memiliki query histori yang boros. Jangan memulihkan SQL database hanya untuk memperbaiki UI; rawrows telah diperiksa dan tetap.

## Tiga tahap berikut

1. Setelah kuota pulih, buka daftar dan detail PJUTS-01; pastikan API berhasil meski grafik masih kosong.
2. Saat jalur baca sehat, uji pengirim physical dengan token utama yang sama. Cocokkan ACK, ID, waktu dan nilai pada dashboard; jangan menghasilkan telemetri pengganti dari Mac.
3. Ukur konsumsi D1 dan pertumbuhan penyimpanan saat interval sensor/pengunjung nyata sudah diketahui, sebelum menyimpulkan kapasitas jangka panjang.
