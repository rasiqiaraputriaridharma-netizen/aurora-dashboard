# AURORA A-06 — Dashboard dan RX Wi-Fi

Salinan repo untuk peninjauan source rilis 5 November 2026. Worker tercatat: `47b2800e-988c-4fcb-8089-c7838dbe4c84`.

| Lokasi | Isi |
|---|---|
| `dashboard/` | Frontend, Worker Cloudflare, skema D1, tes dan konfigurasi Wrangler |
| `firmware/rx-wifi/` | Sketch ESP32 RX untuk format CSV23 dengan contoh konfigurasi |
| `evidence/` | Bukti rilis, pemeriksaan dashboard dan parser yang sudah tercatat |
| `PROVENANCE.md` | Asal, cakupan dan batas verifikasi source |

Buka folder di VS Code. Baca `dashboard/src/worker.js` untuk API, `dashboard/public/index.html` untuk dashboard, dan `dashboard/migrations/` untuk schema. Lihat `dashboard/package.json` serta lockfile untuk dependensi yang direkam. Konfigurasi Wrangler merujuk pada infrastruktur proyek. Tinjau lingkungan dan binding sebelum memakai perintah remote.

Untuk menyiapkan RX, buat `secrets.h` dari `secrets.example.h` secara lokal. Periksa toolchain dan konfigurasi perangkat sebelum kompilasi. Jangan commit konfigurasi asli atau binary berisi credential.

Untuk memulai repo lokal setelah ekstraksi, jalankan `sh init-repo.sh` dari folder ini. Tinjau perubahan sebelum commit. Jika memakai GitHub, buat repo privat dan atur remote secara manual.
