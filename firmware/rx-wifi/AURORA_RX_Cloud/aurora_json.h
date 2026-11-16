// AURORA RX -> JSON dashboard. C++ murni (tanpa Arduino) supaya bisa dites di laptop.
// Mengubah paket "AUR,seq,t,duty,...,label,fault_mask*CS" menjadi object "values" untuk API
// POST /api/telemetry. Nama key mengikuti model dashboard (public/device-model.js).
#pragma once
#include <stdint.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

namespace aurora {

constexpr int FIELDS = 23;   // AUR, seq, + 21 kolom data

// Pecah baris (sudah lolos checksum) menjadi kolom. buf = salinan yang diubah.
// Mengembalikan jumlah kolom; checksum menunjuk 2 digit hex setelah '*'.
inline int splitFields(const char *line, char *buf, size_t bufSize, char **f, char **checksum) {
  if (!line || !buf || !bufSize || strlen(line) >= bufSize) return -1;
  strcpy(buf,line); *checksum=nullptr;
  char *star=strrchr(buf,'*'); if(star){*star=0;*checksum=star+1;}
  int n=0; char *c=buf;
  while(true){if(n>=FIELDS)return -1;f[n++]=c;char *comma=strchr(c,',');if(!comma)break;*comma=0;c=comma+1;}
  return n;
}

// Angka JSON yang sah: -?(0|[1-9][0-9]*)(\.[0-9]+)?
inline bool isJsonNumber(const char *s) {
  if (!s || !*s) return false;
  const char *p = s;
  if (*p == '-') p++;
  if (*p == '0') p++;
  else if (*p >= '1' && *p <= '9') { while (*p >= '0' && *p <= '9') p++; }
  else return false;
  if (*p == '.') {
    p++;
    if (!(*p >= '0' && *p <= '9')) return false;
    while (*p >= '0' && *p <= '9') p++;
  }
  return *p == 0;
}

struct Writer {
  char *buf;
  size_t cap;
  size_t len = 0;
  bool overflow = false;
  bool first = true;
  Writer(char *b, size_t c) : buf(b), cap(c) { if (cap) buf[0] = 0; }
  void ch(char c) {
    if (len + 1 < cap) { buf[len++] = c; buf[len] = 0; }
    else overflow = true;
  }
  void raw(const char *s) { while (*s) ch(*s++); }
  void str(const char *s) {
    ch('"');
    for (; *s; ++s) {
      const unsigned char c = (unsigned char)*s;
      if (c == '"' || c == '\\') { ch('\\'); ch((char)c); }
      else if (c < 0x20) { char e[8]; snprintf(e, sizeof e, "\\u%04x", c); raw(e); }
      else ch((char)c);
    }
    ch('"');
  }
  void open() { ch('{'); first = true; }
  void close() { ch('}'); }
  void key(const char *k) { if (!first) ch(','); first = false; str(k); ch(':'); }
  void kStr(const char *k, const char *v) { key(k); str(v); }
  void kBool(const char *k, bool v) { key(k); raw(v ? "true" : "false"); }
  // Nilai sensor: "NA" tetap string "NA" (dashboard menampilkan "Belum tersedia"), BUKAN 0.
  void kNum(const char *k, const char *tok) {
    key(k);
    if (isJsonNumber(tok)) raw(tok);
    else str(tok);
  }
};

inline bool unsignedField(const char *s, uint32_t &value) {
  if(!s||!*s)return false; uint64_t v=0;
  for(const char *p=s;*p;++p){if(*p<'0'||*p>'9')return false;v=v*10+(*p-'0');if(v>0xffffffffULL)return false;}
  value=(uint32_t)v;return true;
}
// 0=valid,1=checksum mismatch,2=format/value invalid. No coercion of invalid tokens to zero.
inline int validatePacket(const char *line,uint32_t &seq) {
  if(!line||strlen(line)>300)return 2;
  const char *star=strchr(line,'*');if(!star||strlen(star)!=3)return 2;
  for(int i=1;i<=2;++i)if(!((star[i]>='0'&&star[i]<='9')||(star[i]>='a'&&star[i]<='f')||(star[i]>='A'&&star[i]<='F')))return 2;
  uint8_t x=0;for(const char *p=line;p<star;++p)x^=(uint8_t)*p;
  if(x!=strtoul(star+1,nullptr,16))return 1;
  char buf[301],*f[FIELDS],*cs; if(splitFields(line,buf,sizeof(buf),f,&cs)!=FIELDS||strcmp(f[0],"AUR"))return 2;
  if(!unsignedField(f[1],seq))return 2;
  for(int i=2;i<=16;++i)if(strcmp(f[i],"NA")&&(!isJsonNumber(f[i])||!isfinite(strtod(f[i],nullptr))))return 2;
  if(strcmp(f[17],"0")&&strcmp(f[17],"1"))return 2;
  uint32_t code,mask,count;
  if(!unsignedField(f[18],code)||code>14||!unsignedField(f[20],mask)||(mask&~0x7ffeU)||!unsignedField(f[22],count))return 2;
  if(!*f[19]||((code==0)!=(mask==0))||(code&&!(mask&(1u<<code))))return 2;
  if(strcmp(f[21],"NA")&&(!isJsonNumber(f[21])||!isfinite(strtod(f[21],nullptr))||strtod(f[21],nullptr)<0||strtod(f[21],nullptr)>100))return 2;
  return 0;
}

// f[] = hasil splitFields (23 kolom). line = paket asli tanpa '\n'.
// injectionTest = true menandai data sesi uji injeksi fault (bukan kondisi alat sebenarnya).
inline bool buildValues(char *out, size_t cap, char **f, const char *checksum, const char *line,
                        bool injectionTest) {
  // TX 4 Nov: 13 NTC3,14 LM75,15 amb,16 lamp,17 PIR,18 fault,19 label,20 mask,21 SOC,22 counter.
  static const char *const KEYS[] = {
    nullptr,"packet_sequence","device_time_raw","duty_raw",
    "main_voltage","main_current","main_power","pv_voltage","pv_current","pv_power",
    "battery_voltage","battery_current","battery_current_squared_raw",
    "sensor_temperature_3","lm75_temperature","lux_ambient","lux_lamp"};
  Writer w(out, cap);
  w.open();
  w.kStr("telemetry_profile", "pjuts-radio-draft-1");   // WAJIB: tanpa ini dashboard menulis "Format telemetri belum didukung"
  w.kStr("packet_format", f[0]);
  for (int i = 1; i <= 16; i++) w.kNum(KEYS[i], f[i]);
  w.kBool("motion_detected", strcmp(f[17], "1") == 0);
  w.kNum("prediction_code", f[18]);
  w.kStr("prediction_label", f[19]);
  w.kNum("anomaly_mask", f[20]);
  w.kNum("soc", f[21]);
  w.kNum("pir_cnt", f[22]);
  w.kStr("packet_schema", "aur-23-20261104");
  const bool anomaly = strtoul(f[20], nullptr, 10) != 0;
  w.kBool("anomaly_detected", anomaly);
  w.kStr("anomaly_code", anomaly ? f[19] : "NONE");
  w.kStr("packet_checksum", checksum ? checksum : "");
  w.kStr("checksum_status", "xor_verified");
  w.kStr("duty_unit", "percent");
  w.kStr("time_source", "receiver_ntp");
  if (injectionTest) w.kStr("data_mode", "fault_injection_test");
  w.kStr("packet_raw", line);
  w.close();
  return !w.overflow;
}

}  // namespace aurora
