# AURORA A-06: Backend, Dashboard, dan LoRa RX Jalur Wi-Fi

Source subsistem *software* AURORA (Capstone A-06, DTETI UGM 2026), dikerjakan oleh **Rasi Qiara Putri Aridharma** (23/518852/TK/57177).

Repositori ini berisi:

| Folder | Isi |
|---|---|
| `dashboard/src/` | Backend REST API pada Cloudflare Workers (`worker.js`, `device-scope.js`, `read-cache.js`) |
| `dashboard/migrations/` | Skema basis data D1: tabel `telemetry`, tabel `node_state`, dan trigger |
| `dashboard/public/` | Dashboard web (polling 5 s, status "Belum ada kiriman baru" setelah 60 s) |
| `dashboard/tests/` | Skrip uji kontrak API dan alur dashboard |
| `firmware/rx-wifi/AURORA_RX_Cloud/` | Program LoRa RX (ESP32 + E32): menerima paket LoRa lalu mengirimnya ke backend melalui Wi-Fi |

## Alur data

```
Node tiang --LoRa--> LoRa RX (ESP32) --HTTPS POST + Bearer token--> Worker --> D1
                                                                       ^
                                              Dashboard --GET (polling)-+
```

Kontrak `POST /api/telemetry`:

| Kode | Arti |
|---|---|
| 201 | Paket baru tersimpan |
| 200 | ID sudah ada, isi sama (duplikat) |
| 409 | ID sama, isi berbeda (konflik) |
| 400 / 413 | Isi tidak valid / terlalu besar |
| 401 | Token salah |
| 503 | Basis data tidak dapat diakses |

## Menjalankan backend dan dashboard

Butuh Node.js dan akun Cloudflare.

```sh
cd dashboard
npm install
npx wrangler login
npx wrangler d1 create aurora-telemetry        # salin database_id ke wrangler.toml
npx wrangler d1 migrations apply aurora-telemetry --remote
npx wrangler secret put INGEST_TOKEN           # token yang sama dipakai di secrets.h LoRa RX
npx wrangler deploy
```

`database_id` pada `wrangler.toml` adalah milik deployment asli. Ganti dengan ID basis data Anda sendiri.

## Menjalankan LoRa RX

1. Buka `firmware/rx-wifi/AURORA_RX_Cloud/AURORA_RX_Cloud.ino` di Arduino IDE, board **ESP32 Dev Module** (core esp32 3.x).
2. Salin `secrets.example.h` menjadi `secrets.h`, lalu isi `WIFI_SSID`, `WIFI_PASS`, dan `INGEST_TOKEN`.
3. Ubah `API_URL` di bagian atas `.ino` ke alamat Worker Anda.
4. Upload, lalu buka Serial Monitor 115200. Ketik `h` untuk daftar perintah.

`secrets.h` sudah masuk `.gitignore`. Jangan pernah meng-commit token atau sandi Wi-Fi.

## Catatan desain

- Paket ganda dicegah dengan `UNIQUE (origin_node_id, message_id)` dan `INSERT OR IGNORE`.
- Dashboard membaca keadaan terakhir dari `node_state` (1 baris per tiang), bukan menghitung ulang dari riwayat.
- LoRa RX memisahkan tugas penerimaan LoRa dan pengiriman ke cloud pada dua inti ESP32, memakai antrean 30 slot, percobaan ulang dengan jeda 2 sampai 15 s dengan ID paket yang sama, serta satu koneksi HTTPS yang dipakai ulang (keep-alive).

## Versi dan asal source

Backend dan dashboard pada paket ini mengacu pada rilis 5 November 2026, Worker `47b2800e-988c-4fcb-8089-c7838dbe4c84`. Firmware RX memuat patch reuse koneksi berlabel 18 November 2026; keberadaan source tidak membuktikan tanggal firmware di-flash atau hasil uji fisik. Pembaruan dokumentasi repo ini dilakukan Desember 2026, tanpa memundurkan tanggal commit atau mengubah deployment cloud.

Repo berfokus pada cloud/dashboard dan integrasi RX Wi-Fi, bukan seluruh hardware atau algoritma TX tim. Pengembangan dan dokumentasi menggunakan bantuan AI. Riwayat Git merupakan arsip source untuk replikasi, bukan catatan lengkap seluruh proses pengerjaan awal.

Model, pin, kanal radio, dan konfigurasi jaringan harus diperiksa terhadap perangkat yang dipakai. Jalur RX Wi-Fi CSV ini berbeda dari firmware biner tiang/relay/sink tim. Jangan menyalin konfigurasi radio tanpa mencocokkan perangkat.
