/*
  RASI QIARA PUTRI ARIDHARMA
  23/518852/TK/57177
  AURORA - RX + CLOUD: penerima LoRa E32-900T30D -> Serial + upload otomatis ke dashboard AURORA
  ==============================================================================================
  Board  : "ESP32 Dev Module", core esp32 by Espressif 3.x, Serial 115200 (New Line)
  Daya   : USB laptop / adaptor 5V. Modul E32 dari 5V/VIN + kapasitor 470-1000 uF dekat VCC modul.
           Wi-Fi menambah arus puncak ~300 mA: pakai kabel USB pendek/bagus agar tidak brownout.
  Isi    : bagian LoRa SAMA dengan AURORA_RX_E32_proto.ino, ditambah Wi-Fi + HTTPS ke API dashboard.
 
  File di folder sketch ini:
    AURORA_RX_Cloud.ino  (ini)       aurora_json.h  (paket AUR -> JSON)
    root_ca.h            (sertifikat) secrets.h     (DIBUAT SENDIRI dari secrets.example.h)
 
  Alur   : terima sub-paket -> rakit sampai '\n' -> cek checksum XOR & 23 kolom -> balas "ACK,<seq>"
           -> cetak ke Serial -> masuk antrean -> task cloud (core 0) kirim POST /api/telemetry.
           Radio TIDAK pernah menunggu internet: upload jalan di task terpisah.
 
  Ke dashboard: node AURORA-PJUTS-01, source_type "physical", ts = jam NTP saat RX menerima paket.
  message_id = "rx-<ts>-<seq>", tetap sama saat retry -> server menjawab 201 stored / 200 duplicate.
 
  Perintah Serial: v = readable <-> CSV | s = statistik | c = baca konfigurasi | w = tulis ulang konfigurasi
                   r = reset statistik | n = status cloud | u = upload ON/OFF
                   i = tandai data sebagai uji injeksi fault ON/OFF | h = bantuan
*/
 
#include <Arduino.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <sys/time.h>
#include <time.h>
#include "aurora_json.h"
#include "root_ca.h"
#if __has_include("secrets.h")
#include "secrets.h"
#else
#error "Buat secrets.h dari secrets.example.h (isi WIFI_SSID, WIFI_PASS, INGEST_TOKEN)"
#endif
 
// Didefinisikan DI SINI (atas file) karena Arduino IDE membuat prototipe fungsi otomatis
// di bagian atas; tipe yang dipakai sebagai nilai balik fungsi harus sudah dikenal lebih dulu.
enum ParseResult { PARSE_OK, PARSE_NOT_AUR, PARSE_BAD_CHECKSUM, PARSE_BAD_FORMAT };
 
// Satu paket di antrean cloud. Juga di atas file karena dipakai sebagai parameter fungsi.
const size_t VALUES_MAX = 1400;
struct CloudEntry {
  uint32_t seq;
  uint32_t rxMs;      // millis() saat diterima (untuk menghitung ts bila jam belum sinkron)
  int64_t  ts;        // Unix ms; 0 = belum diketahui
  char     id[48];    // message_id; dibuat sekali, tidak berubah saat retry
  char     values[VALUES_MAX];
};
 
// ================= Pin board prototipe =================
const int PIN_LORA_RX  = 16;   // ESP RX  <- TXD modul
const int PIN_LORA_TX  = 17;   // ESP TX  -> RXD modul
const int PIN_LORA_M0  = 19;
const int PIN_LORA_M1  = 18;
const int PIN_LORA_AUX = 23;
const int PIN_LED      = 2;    // LED bawaan devkit
 
// ================= Parameter radio (HARUS sama dengan TX) =================
// Frekuensi = 862 MHz + CHAN x 1 MHz. OPTION bit [1:0]: 00=30, 01=27, 10=24, 11=21 dBm.
const uint8_t LORA_ADDH    = 0x00;
const uint8_t LORA_ADDL    = 0x00;   // transparan, alamat sama dengan TX
const uint8_t LORA_SPED    = 0x1A;   // 8N1, UART 9600, air rate 2.4 kbps
const uint8_t LORA_CHANNEL = 53;     // 915 MHz (sama dengan TX saat ini)
const uint8_t LORA_OPTION  = 0x47;   // transparan, push-pull, wake 250 ms, FEC ON, 21 dBm
 
const uint32_t RX_GAP_MS       = 1500;  // jeda antar-sub-paket; lebih dari ini = paket terpotong
const uint32_t CONFIG_RETRY_MS = 30000;
const size_t   RX_LINE_MAX     = 300;
const int      AUR_FIELDS      = aurora::FIELDS;    // AUR, seq, + 21 kolom data
 
// ================= Cloud =================
const char    *API_URL         = "https://aurora-operator.aurora-cloud.workers.dev/api/telemetry";
const char    *ORIGIN_NODE_ID  = "AURORA-PJUTS-01";   // node fisik yang sudah terdaftar di dashboard
const char    *RECEIVER_ID     = "AURORA-RX-PROTO";
const size_t   QUEUE_SLOTS     = 30;     // ~2,5 menit data (paket tiap 5 s) bila internet putus
const size_t   BODY_MAX        = 1800;
const uint32_t HTTP_TIMEOUT_MS = 20000;   // longgar untuk sinyal Wi-Fi lemah
const uint32_t BACKOFF_MAX_MS  = 15000;
const uint32_t WIFI_RETRY_MS   = 15000;
 
HardwareSerial &LoRa = Serial2;
 
// ================= Statistik =================
uint32_t rxOk = 0, rxDup = 0, rxBadChecksum = 0, rxBadFormat = 0, rxPartial = 0, rxOverflow = 0, ackSent = 0;
uint32_t lostSeq = 0, txSessions = 0, lastSeq = 0, lastRxMs = 0;
bool haveSeq = false, radioOk = false;
bool readableMode = true;   // true = tampilan mudah dibaca, false = baris CSV "RX,<ms>,AUR,..." (untuk logging). Ketik 'v'
uint32_t lastConfigTry = 0, ledPulseUntil = 0, lastStats = 0;
char rxLine[RX_LINE_MAX + 1];
size_t rxLen = 0;
uint32_t rxLastByteMs = 0;
 
// ================= Antrean cloud (dipakai 2 task -> dijaga mutex) =================
CloudEntry cq[QUEUE_SLOTS];
size_t cqHead = 0, cqCount = 0;
SemaphoreHandle_t cqMutex = nullptr;
 
volatile bool cloudEnabled = true;
volatile bool injectionTag = false;
volatile bool timeSynced   = false;
volatile int  lastHttp     = 0;
volatile uint32_t upStored = 0, upDup = 0, upRejected = 0, upNetFail = 0, upDropped = 0, upAuthFail = 0;
 
// =====================================================================
//                              Driver E32
// =====================================================================
bool waitAux(uint32_t timeoutMs) {
  uint32_t t0 = millis(), highSince = 0; bool high = false;
  while (millis() - t0 < timeoutMs) {
    if (digitalRead(PIN_LORA_AUX) == HIGH) {
      if (!high) { high = true; highSince = millis(); }
      if (millis() - highSince >= 3) return true;
    } else high = false;
    delay(1);
  }
  return false;
}
 
void loraSetMode(bool m0, bool m1) {
  waitAux(1000);
  digitalWrite(PIN_LORA_M0, m0);
  digitalWrite(PIN_LORA_M1, m1);
  delay(20);
  waitAux(1000);
  delay(20);
}
 
bool loraReadParams(uint8_t *r) {
  while (LoRa.available()) LoRa.read();
  const uint8_t cmd[3] = {0xC1, 0xC1, 0xC1};
  LoRa.write(cmd, 3);
  LoRa.flush();
  int n = 0;
  uint32_t t0 = millis();
  while (n < 6 && millis() - t0 < 500) if (LoRa.available()) r[n++] = LoRa.read();
  return n == 6 && (r[0] == 0xC0 || r[0] == 0xC2);
}
 
bool loraParamsMatch(const uint8_t *r) {
  return r[1] == LORA_ADDH && r[2] == LORA_ADDL && r[3] == LORA_SPED
      && r[4] == LORA_CHANNEL && r[5] == LORA_OPTION;
}
 
// Bila parameter tidak bisa dipastikan, modul DITAHAN di sleep agar tidak memancarkan ACK salah frekuensi.
bool loraConfigure(bool force) {
  uint8_t r[6];
  loraSetMode(1, 1);
  bool ok = !force && loraReadParams(r) && loraParamsMatch(r);
  if (!ok) {
    while (LoRa.available()) LoRa.read();
    const uint8_t cmd[6] = {0xC0, LORA_ADDH, LORA_ADDL, LORA_SPED, LORA_CHANNEL, LORA_OPTION};
    LoRa.write(cmd, 6);
    LoRa.flush();
    uint32_t t0 = millis();
    while (millis() - t0 < 200) if (LoRa.available()) LoRa.read();
    waitAux(1000);
    ok = loraReadParams(r) && loraParamsMatch(r);
  }
  if (ok) {
    loraSetMode(0, 0);
    while (LoRa.available()) LoRa.read();
    rxLen = 0;
    Serial.printf("# LORA SIAP: CH %d = %d MHz\n", LORA_CHANNEL, 862 + LORA_CHANNEL);
  } else {
    Serial.println(F("# LORA CONFIG GAGAL: modul ditahan di sleep, coba lagi 30 s. Cek daya & wiring M0/M1/AUX/TX/RX."));
  }
  return ok;
}
 
void loraReadConfig() {
  Serial.println(F("\n# --- Konfigurasi LoRa E32-900T30D ---"));
  loraSetMode(1, 1);
  uint8_t r[6];
  bool ok = loraReadParams(r);
  if (radioOk) loraSetMode(0, 0);
  if (!ok) { Serial.println(F("# GAGAL membaca parameter.")); return; }
  const char *baud[]  = {"1200","2400","4800","9600","19200","38400","57600","115200"};
  const char *air[]   = {"0.3k","1.2k","2.4k","4.8k","9.6k","19.2k","19.2k","19.2k"};
  const char *power[] = {"30 dBm","27 dBm","24 dBm","21 dBm"};
  Serial.printf("# Mentah     : %02X %02X %02X %02X %02X %02X\n", r[0], r[1], r[2], r[3], r[4], r[5]);
  Serial.printf("# Alamat     : 0x%02X%02X | UART: %s | Air: %sbps | CH: %d (%d MHz)\n",
                r[1], r[2], baud[(r[3] >> 3) & 7], air[r[3] & 7], r[4], 862 + r[4]);
  Serial.printf("# Mode       : %s | IO: %s | FEC: %s | Daya: %s\n",
                (r[5] & 0x80) ? "fixed" : "transparan", (r[5] & 0x40) ? "push-pull" : "open-drain",
                (r[5] & 0x04) ? "ON" : "OFF", power[r[5] & 3]);
  Serial.printf("# Sesuai kode: %s\n", loraParamsMatch(r) ? "YA" : "TIDAK");
}
 
void sendAck(uint32_t seq) {
  if (!waitAux(300)) return;   // modul sibuk; TX mencatat ACK timeout
  delay(30);                   // beri waktu modul TX kembali ke mode terima
  char ack[20];
  int n = snprintf(ack, sizeof(ack), "ACK,%lu\n", (unsigned long)seq);
  LoRa.write((const uint8_t *)ack, n);
  LoRa.flush();
  ackSent++;
}
 
// =====================================================================
//              Validasi paket AUR (checksum + jumlah kolom + seq)
// =====================================================================
// Format TX 4 Nov: AUR,seq,...,I_bat_sq,NTC3,T_LM75,lux_amb,lux_lamp,PIR,fault,label,fault_mask,soc,pir_cnt*CS
ParseResult checkPacket(const char *line, uint32_t &seq) {
  if (strncmp(line,"AUR,",4))return PARSE_NOT_AUR;
  const int result=aurora::validatePacket(line,seq);
  return result==0?PARSE_OK:result==1?PARSE_BAD_CHECKSUM:PARSE_BAD_FORMAT;
}
 
// =====================================================================
//                              Cloud
// =====================================================================
int64_t nowUnixMs() {
  struct timeval tv;
  gettimeofday(&tv, nullptr);
  if (tv.tv_sec < 1700000000) return 0;   // jam belum sinkron NTP
  return (int64_t)tv.tv_sec * 1000LL + tv.tv_usec / 1000;
}
 
void makeId(CloudEntry &e) {
  snprintf(e.id, sizeof(e.id), "rx-%lld-%lu", (long long)e.ts, (unsigned long)e.seq);
}
 
// Dipanggil dari loop() (core 1) untuk setiap paket BARU yang valid.
void cloudEnqueue(const char *line, uint32_t seq, uint32_t rxMs) {
  static char buf[RX_LINE_MAX + 1];
  static char vals[VALUES_MAX];
  char *f[AUR_FIELDS];
  char *cs = nullptr;
  if (aurora::splitFields(line, buf, sizeof(buf), f, &cs) != AUR_FIELDS) return;
  if (!aurora::buildValues(vals, sizeof(vals), f, cs, line, injectionTag)) {
    Serial.println(F("# CLOUD: values terlalu panjang, paket dilewati"));
    return;
  }
  xSemaphoreTake(cqMutex, portMAX_DELAY);
  if (cqCount == QUEUE_SLOTS) {             // penuh: buang yang paling lama, data terbaru lebih penting
    cqHead = (cqHead + 1) % QUEUE_SLOTS;
    cqCount--;
    upDropped++;
  }
  CloudEntry &e = cq[(cqHead + cqCount) % QUEUE_SLOTS];
  e.seq = seq;
  e.rxMs = rxMs;
  e.ts = nowUnixMs();
  e.id[0] = 0;
  if (e.ts) makeId(e);
  strlcpy(e.values, vals, sizeof(e.values));
  cqCount++;
  xSemaphoreGive(cqMutex);
}
 
// Hapus entri terdepan HANYA bila masih entri yang sama (bisa saja sudah tergeser karena antrean penuh).
void cloudPop(const char *id) {
  xSemaphoreTake(cqMutex, portMAX_DELAY);
  if (cqCount && strcmp(cq[cqHead].id, id) == 0) {
    cqHead = (cqHead + 1) % QUEUE_SLOTS;
    cqCount--;
  }
  xSemaphoreGive(cqMutex);
}
 
// ---- PATCH LATENSI 18 Nov 2026 ----
// Sebelumnya setiap kiriman membuka koneksi TLS baru (handshake ulang, +-3,5-4,5 s per paket),
// padahal TX mengirim tiap 5 s. Antrean yang sempat menumpuk (mis. saat Wi-Fi tersendat)
// hampir tidak pernah terkuras sehingga latensi RX->cloud tertahan sampai +-150 s.
// Sekarang satu koneksi TLS dipakai ulang (keep-alive). Koneksi hanya ditutup dan dibuka ulang
// bila kiriman gagal, sehingga perlindungan terhadap koneksi rusak di sinyal lemah tetap ada.
WiFiClientSecure gTls;                      // objek global: koneksi bertahan di antara kiriman
HTTPClient       gHttp;
bool             gTlsConfigured = false;
volatile uint32_t lastPostMs = 0;          // durasi kiriman terakhir (ms), tampil di perintah 'n'
 
void httpReset() {                          // tutup koneksi; kiriman berikutnya membuka koneksi baru
  gHttp.end();
  gTls.stop();
}
 
int httpPost(const char *body, const char *id, bool &idMatched) {
  if (!gTlsConfigured) {
    gTls.setCACert(AURORA_ROOT_CA);         // verifikasi sertifikat tetap AKTIF
    gTls.setHandshakeTimeout(HTTP_TIMEOUT_MS / 1000);
    gHttp.setReuse(true);                   // keep-alive: handshake hanya saat koneksi belum ada
    gHttp.setTimeout(HTTP_TIMEOUT_MS);
    gHttp.setConnectTimeout(HTTP_TIMEOUT_MS);
    gTlsConfigured = true;
  }
  idMatched = false;
  const uint32_t t0 = millis();
  if (!gHttp.begin(gTls, API_URL)) { httpReset(); return -100; }
  gHttp.addHeader("Content-Type", "application/json");
  gHttp.addHeader("Accept", "application/json");
  gHttp.addHeader("Authorization", String("Bearer ") + INGEST_TOKEN);
  const int code = gHttp.POST((uint8_t *)body, strlen(body));
  String resp = code > 0 ? gHttp.getString() : String();
  if (code > 0 && code < 500) gHttp.end();  // end() dengan reuse=true: koneksi TLS tetap terbuka
  else httpReset();                         // gagal koneksi / 5xx: buang koneksi, buka baru berikutnya
  lastPostMs = millis() - t0;
  char needle[64];
  snprintf(needle, sizeof(needle), "\"%s\"", id);
  idMatched = resp.indexOf(needle) >= 0;
  if (code <= 0)
    Serial.printf("# CLOUD gagal koneksi (%d: %s) setelah %lu ms, rssi=%d dBm%s\n", code,
                  HTTPClient::errorToString(code).c_str(), (unsigned long)lastPostMs, WiFi.RSSI(),
                  WiFi.RSSI() < -75 ? " -> SINYAL LEMAH, dekatkan hotspot/router" : "");
  else if (code >= 300 || !idMatched) Serial.printf("# CLOUD HTTP %d: %s\n", code, resp.substring(0, 200).c_str());
  return code;
}
 
void cloudTask(void *) {
  static char body[BODY_MAX];
  static char id[48];
  uint32_t backoff = 2000, lastWifiTry = 0;
  bool ntpStarted = false, wifiAnnounced = false;
 
  WiFi.persistent(false);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  lastWifiTry = millis();
  Serial.printf("# CLOUD: menyambung Wi-Fi \"%s\" ...\n", WIFI_SSID);
 
  for (;;) {
    if (!cloudEnabled) { vTaskDelay(pdMS_TO_TICKS(500)); continue; }
 
    if (WiFi.status() != WL_CONNECTED) {
      if (wifiAnnounced) { Serial.println(F("# CLOUD: Wi-Fi terputus")); wifiAnnounced = false; }
      if (millis() - lastWifiTry >= WIFI_RETRY_MS) {
        lastWifiTry = millis();
        httpReset();                         // koneksi TLS lama tidak berlaku setelah Wi-Fi putus
        WiFi.disconnect();
        WiFi.begin(WIFI_SSID, WIFI_PASS);
        Serial.printf("# CLOUD: mencoba Wi-Fi \"%s\" lagi ...\n", WIFI_SSID);
      }
      vTaskDelay(pdMS_TO_TICKS(500));
      continue;
    }
    if (!wifiAnnounced) {
      wifiAnnounced = true;
      Serial.printf("# CLOUD: Wi-Fi OK ip=%s rssi=%d dBm\n", WiFi.localIP().toString().c_str(), WiFi.RSSI());
    }
    if (!ntpStarted) {
      configTime(0, 0, "pool.ntp.org", "time.google.com", "time.cloudflare.com");
      ntpStarted = true;
    }
    const int64_t now = nowUnixMs();
    if (!now) { vTaskDelay(pdMS_TO_TICKS(500)); continue; }
    if (!timeSynced) { timeSynced = true; Serial.println(F("# CLOUD: jam NTP sinkron, upload dimulai")); }
 
    // Ambil entri tertua; lengkapi ts/id sekali bila paket diterima sebelum jam sinkron.
    bool have = false, tooBig = false;
    xSemaphoreTake(cqMutex, portMAX_DELAY);
    if (cqCount) {
      CloudEntry &e = cq[cqHead];
      if (!e.ts) {
        e.ts = now - (int64_t)(uint32_t)(millis() - e.rxMs);
        makeId(e);
      }
      strlcpy(id, e.id, sizeof(id));
      const int n = snprintf(body, sizeof(body),
        "{\"schema_version\":\"0.1\",\"origin_node_id\":\"%s\",\"message_id\":\"%s\",\"ts\":%lld,"
        "\"source_type\":\"physical\",\"values\":%s,"
        "\"link\":{\"transport\":\"lora-e32\",\"hop_count\":1,\"receiver_id\":\"%s\"}}",
        ORIGIN_NODE_ID, e.id, (long long)e.ts, e.values, RECEIVER_ID);
      have = true;
      tooBig = n <= 0 || (size_t)n >= sizeof(body);
    }
    xSemaphoreGive(cqMutex);
 
    if (!have) { vTaskDelay(pdMS_TO_TICKS(100)); continue; }
    if (tooBig) { Serial.println(F("# CLOUD: body terlalu besar, dibuang")); upRejected++; cloudPop(id); continue; }
 
    bool idMatched = false;
    const int code = httpPost(body, id, idMatched);
    lastHttp = code;
 
    if ((code == 201 || code == 200) && idMatched) {
      if (code == 201) upStored++; else upDup++;
      cloudPop(id);
      backoff = 2000;
      if (readableMode) Serial.printf("# CLOUD %s %s (%lu ms)\n", code == 201 ? "TERSIMPAN" : "duplikat (sudah ada)", id, (unsigned long)lastPostMs);
      vTaskDelay(pdMS_TO_TICKS(20));
    } else if (code == 400 || code == 409 || code == 413) {
      upRejected++;                          // dikirim ulang pun tetap ditolak -> buang, lihat log di atas
      cloudPop(id);
    } else if (code == 401) {
      upAuthFail++;                          // token salah: antrean dipertahankan, cek secrets.h
      Serial.println(F("# CLOUD 401: INGEST_TOKEN salah/kedaluwarsa. Perbaiki secrets.h lalu upload ulang."));
      vTaskDelay(pdMS_TO_TICKS(30000));
    } else {
      upNetFail++;                           // jaringan/server: coba lagi dengan body & ID yang SAMA
      vTaskDelay(pdMS_TO_TICKS(backoff));
      backoff = backoff * 2 > BACKOFF_MAX_MS ? BACKOFF_MAX_MS : backoff * 2;
    }
  }
}
 
void printCloud() {
  size_t q;
  xSemaphoreTake(cqMutex, portMAX_DELAY); q = cqCount; xSemaphoreGive(cqMutex);
  Serial.printf("# CLOUD %s | wifi=%s rssi=%d | jam=%s | antre=%u/%u | simpan=%lu dup=%lu tolak=%lu gagal_net=%lu buang=%lu auth=%lu | http_terakhir=%d post_terakhir=%lums%s\n",
                cloudEnabled ? "ON" : "OFF",
                WiFi.status() == WL_CONNECTED ? "OK" : "PUTUS", WiFi.status() == WL_CONNECTED ? WiFi.RSSI() : 0,
                timeSynced ? "OK" : "BELUM", unsigned(q), unsigned(QUEUE_SLOTS),
                (unsigned long)upStored, (unsigned long)upDup, (unsigned long)upRejected, (unsigned long)upNetFail,
                (unsigned long)upDropped, (unsigned long)upAuthFail, lastHttp, (unsigned long)lastPostMs,
                injectionTag ? " | TANDA UJI INJEKSI AKTIF" : "");
}
 
// =====================================================================
//                         Penanganan paket
// =====================================================================
void printStats() {
  const uint32_t expected = rxOk + lostSeq;
  const float pdr = expected ? (100.0f * rxOk / expected) : 0.0f;
  Serial.printf("# STAT rx_ok=%lu hilang=%lu pdr=%.2f%% dup=%lu checksum=%lu format=%lu terpotong=%lu overflow=%lu ack=%lu sesi_tx=%lu last_s=%ld\n",
                (unsigned long)rxOk, (unsigned long)lostSeq, pdr, (unsigned long)rxDup, (unsigned long)rxBadChecksum,
                (unsigned long)rxBadFormat, (unsigned long)rxPartial, (unsigned long)rxOverflow, (unsigned long)ackSent,
                (unsigned long)txSessions, rxOk ? long((millis() - lastRxMs) / 1000) : -1L);
  printCloud();
}
 
void resetStats() {
  rxOk = rxDup = rxBadChecksum = rxBadFormat = rxPartial = rxOverflow = ackSent = lostSeq = txSessions = 0;
  haveSeq = false;
}
 
// =====================================================================
//                 Tampilan mudah dibaca (mode readable)
// =====================================================================
const char *FAULT_NAME[15] = {
  "NONE", "PV_LOW_GENERATION", "PV_SENSOR_FAULT", "PV_ABNORMAL_VOLTAGE", "BATTERY_LOW",
  "BATTERY_ABNORMAL", "BATTERY_OVERVOLTAGE", "LAMP_FAULT", "LOAD_FAULT", "LOAD_LEAKAGE",
  "LIGHT_SENSOR_FAULT", "THERMAL_ABNORMAL", "THERMAL_OVERLIMIT", "COMMUNICATION_FAULT",
  "COMMUNICATION_DATA_INVALID"};
 
// Cetak nilai + satuan; "NA" dicetak apa adanya tanpa satuan
void pv(const char *val, const char *unit) {
  if (!strcmp(val, "NA")) Serial.print("NA");
  else                    Serial.printf("%s %s", val, unit);
}
 
void printReadable(const char *line, uint32_t now) {
  static char buf[RX_LINE_MAX + 1];
  char *f[AUR_FIELDS];
  char *cs = nullptr;
  if (aurora::splitFields(line, buf, sizeof(buf), f, &cs) != AUR_FIELDS) return;
 
  const uint32_t expected = rxOk + lostSeq;
  Serial.printf("\n========== PAKET #%s | t_TX %s s | diterima %lu ms ==========\n",
                f[1], f[2], (unsigned long)now);
  Serial.print("Lampu   : duty ");      pv(f[3], "%");   Serial.print("  | lux_lamp "); pv(f[16], "lx"); Serial.println();
  Serial.print("Beban   : ");           pv(f[4], "V");   Serial.print("  "); pv(f[5], "A");  Serial.print("  "); pv(f[6], "W"); Serial.println();
  Serial.print("PV      : ");           pv(f[7], "V");   Serial.print("  "); pv(f[8], "A");  Serial.print("  "); pv(f[9], "W"); Serial.println();
  Serial.print("Baterai : ");           pv(f[10], "V");  Serial.print("  "); pv(f[11], "A"); Serial.println();
  Serial.print("Suhu    : Lampu ");     pv(f[13], "C");
  Serial.print(" | LM75 ");             pv(f[14], "C");  Serial.println();
  Serial.print("Sekitar : lux_amb ");   pv(f[15], "lx"); Serial.printf(" | PIR %s\n", strcmp(f[17], "1") ? "tidak ada gerakan" : "ADA GERAKAN");
 
  Serial.printf("SOC     : %s %% | Akumulasi PIR: %s (reset boot/pr)\n",f[21],f[22]);
  const uint16_t mask = (uint16_t)strtoul(f[20], nullptr, 10);
  Serial.printf("Status  : %s (kode %s)", f[19], f[18]);
  if (mask) {
    Serial.print(" | semua aktif: ");
    bool first = true;
    for (int k = 1; k <= 14; k++) if (mask & (1u << k)) {
      Serial.printf("%s%s", first ? "" : ", ", FAULT_NAME[k]);
      first = false;
    }
  }
  Serial.println();
  Serial.printf("Link    : diterima %lu | hilang %lu | PDR %.1f %%\n",
                (unsigned long)rxOk, (unsigned long)lostSeq, expected ? 100.0f * rxOk / expected : 0.0f);
}
 
void handleLine(const char *line, uint32_t now) {
  uint32_t seq = 0;
  const ParseResult res = checkPacket(line, seq);
  if (res == PARSE_NOT_AUR)      { rxBadFormat++;   Serial.printf("# RX bukan AUR: %s\n", line); return; }
  if (res == PARSE_BAD_CHECKSUM) { rxBadChecksum++; Serial.printf("# RX checksum salah: %s\n", line); return; }
  if (res == PARSE_BAD_FORMAT)   { rxBadFormat++;   Serial.printf("# RX format salah: %s\n", line); return; }
 
  sendAck(seq);                // duplikat juga dibalas
  lastRxMs = now;
  ledPulseUntil = now + 60;
 
  if (haveSeq && seq == lastSeq) { rxDup++; return; }
  if (!haveSeq) { haveSeq = true; txSessions++; }
  else if (seq < lastSeq) {
    txSessions++;
    Serial.printf("# TX boot ulang terdeteksi (seq %lu -> %lu)\n", (unsigned long)lastSeq, (unsigned long)seq);
  } else if (seq > lastSeq + 1) {
    lostSeq += seq - lastSeq - 1;
  }
  lastSeq = seq;
  rxOk++;
  if (readableMode) printReadable(line, now);
  else              Serial.printf("RX,%lu,%s\n", (unsigned long)now, line);
  if (cloudEnabled) cloudEnqueue(line, seq, now);   // hanya paket BARU yang diunggah
}
 
void pollRadio(uint32_t now) {
  while (LoRa.available()) {
    const char c = char(LoRa.read());
    rxLastByteMs = now;
    if (c == '\n') {
      rxLine[rxLen] = 0;
      if (rxLen) handleLine(rxLine, now);
      rxLen = 0;
    } else if (rxLen < RX_LINE_MAX) {
      rxLine[rxLen++] = c;
    } else {
      rxOverflow++;
    }
  }
  if (rxLen && uint32_t(now - rxLastByteMs) > RX_GAP_MS) {
    rxLine[rxLen] = 0;
    rxPartial++;
    Serial.printf("# RX terpotong (%u byte): %s\n", unsigned(rxLen), rxLine);
    rxLen = 0;
  }
}
 
void printHelp() {
  Serial.println(F("# v=tampilan readable/CSV | s=statistik | c=baca konfigurasi | w=tulis ulang konfigurasi | r=reset statistik"));
  Serial.println(F("# n=status cloud | u=upload ON/OFF | i=tandai uji injeksi fault ON/OFF | h=bantuan"));
}
 
void pollConsole() {
  static char buf[16]; static size_t n = 0;
  while (Serial.available()) {
    const char ch = char(Serial.read());
    if (ch == '\r') continue;
    if (ch != '\n') { if (n < sizeof(buf) - 1) buf[n++] = ch; continue; }
    buf[n] = 0; n = 0;
    if      (!strcmp(buf, "v")) {
      readableMode = !readableMode;
      Serial.println(readableMode ? F("# Tampilan: READABLE (ketik v untuk CSV)")
                                  : F("# Tampilan: CSV RX,<ms>,AUR,... (ketik v untuk readable)"));
    }
    else if (!strcmp(buf, "s")) printStats();
    else if (!strcmp(buf, "c")) loraReadConfig();
    else if (!strcmp(buf, "w")) { radioOk = loraConfigure(true); loraReadConfig(); }
    else if (!strcmp(buf, "r")) { resetStats(); Serial.println(F("# statistik direset")); }
    else if (!strcmp(buf, "n")) printCloud();
    else if (!strcmp(buf, "u")) {
      cloudEnabled = !cloudEnabled;
      Serial.println(cloudEnabled ? F("# Upload cloud: ON") : F("# Upload cloud: OFF (paket baru tidak diantrekan)"));
    }
    else if (!strcmp(buf, "i")) {
      injectionTag = !injectionTag;
      Serial.println(injectionTag ? F("# Tanda UJI INJEKSI: ON (paket berikutnya diberi data_mode=fault_injection_test)")
                                  : F("# Tanda UJI INJEKSI: OFF"));
    }
    else if (!strcmp(buf, "h")) printHelp();
    else if (buf[0]) Serial.printf("# perintah tidak dikenal: %s\n", buf);
  }
}
 
// =====================================================================
//                              Setup / Loop
// =====================================================================
void setup() {
  // M0/M1 HIGH = sleep: modul tidak memancar sebelum konfigurasi dipastikan
  pinMode(PIN_LORA_M0, OUTPUT);
  pinMode(PIN_LORA_M1, OUTPUT);
  digitalWrite(PIN_LORA_M0, HIGH);
  digitalWrite(PIN_LORA_M1, HIGH);
  pinMode(PIN_LORA_AUX, INPUT_PULLUP);
  pinMode(PIN_LED, OUTPUT);
 
  Serial.begin(115200);
  delay(300);
 
  LoRa.setRxBufferSize(1024);
  LoRa.begin(9600, SERIAL_8N1, PIN_LORA_RX, PIN_LORA_TX);
  delay(100);                  // modul E32 butuh waktu setelah power-up
  waitAux(1000);
  radioOk = loraConfigure(false);
  lastConfigTry = millis();
 
  Serial.printf("# AURORA RX + CLOUD | %d MHz | pin M0=%d M1=%d AUX=%d RX=%d TX=%d | node %s\n",
                862 + LORA_CHANNEL, PIN_LORA_M0, PIN_LORA_M1, PIN_LORA_AUX, PIN_LORA_RX, PIN_LORA_TX, ORIGIN_NODE_ID);
  printHelp();
  if (radioOk) loraReadConfig();
 
  cqMutex = xSemaphoreCreateMutex();
  if (!strcmp(INGEST_TOKEN, "ISI_TOKEN") || !strcmp(WIFI_SSID, "ISI_NAMA_WIFI")) {
    cloudEnabled = false;
    Serial.println(F("# CLOUD OFF: secrets.h masih berisi contoh. Isi WIFI_SSID/WIFI_PASS/INGEST_TOKEN lalu upload ulang."));
  } else {
    // Task upload di core 0 (core Wi-Fi); loop() + radio tetap di core 1, tidak pernah menunggu internet.
    xTaskCreatePinnedToCore(cloudTask, "cloud", 12288, nullptr, 1, nullptr, 0);
  }
}
 
void loop() {
  const uint32_t now = millis();
  pollConsole();
  if (!radioOk) {
    if (uint32_t(now - lastConfigTry) >= CONFIG_RETRY_MS) {
      lastConfigTry = now;
      radioOk = loraConfigure(false);
    }
    digitalWrite(PIN_LED, (now / 100) % 2);   // kedip cepat = radio bermasalah
    delay(1);
    return;
  }
  pollRadio(now);
  digitalWrite(PIN_LED, uint32_t(ledPulseUntil - now) <= 60u ? HIGH : LOW);   // kedip sesaat tiap paket valid
  if (uint32_t(now - lastStats) >= 60000u) { lastStats = now; printStats(); }
  delay(1);
}
 
