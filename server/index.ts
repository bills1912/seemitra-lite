/**
 * SEEMITRA LITE — SERVER
 * Menjalankan API (/api/...) dan menyajikan tampilan web (folder dist/).
 * Jalankan: npm start   (lihat PANDUAN.md untuk penjelasan lengkap)
 */
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { bodyLimit } from 'hono/body-limit';
import { secureHeaders } from 'hono/secure-headers';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db, master, ambilPengaturan, buatCadanganOtomatis, catat, kunciRahasia, transaksi, DATA_DIR, POLA_KODE_SATKER, cariSatker, cariSatkerId, diSatker, satkerAktif, usernameTerpakai, pesanUsername, tautkanUsername, lepasUsername, type Satker } from './db.ts';
import { bacaSesi, bersihkanSesi, buatSesi, cabutSesi, cocokSandi, cocokSandiTiruan, hapusSesi, hashSandi, sesiLengkap, bolehEkspor, PESAN_TANPA_IZIN_EKSPOR, wajibLogin, type Env } from './auth.ts';
import { pemilik } from './routes/pemilik.ts';
import { apiMaster } from './routes/master.ts';
import { pok, sinkronPemakaian } from './routes/pok.ts';
import { cekSandiBaru } from './sandi.ts';
import { cekKodeTotp } from './totp.ts';
import { akun } from './routes/akun.ts';
import { pastikanCadanganLuar, unggahCadanganLuar } from './s3.ts';
import { cekTurnstile, ipKlien, KUNCI_SITUS, turnstileAktif } from './turnstile.ts';
import { batasiPengguna, buatPembatas } from './pembatas.ts';
import { GagalError } from './util.ts';
import { data, ambilUnduhan, kirimFile, pemilikUnduhan } from './routes/data.ts';
import { laporan } from './routes/laporan.ts';
import { dokumen } from './routes/dokumen.ts';
import { sistem, hashToken } from './routes/sistem.ts';

const app = new Hono<Env>();
const PRODUKSI = process.env.NODE_ENV === 'production';

app.onError((err, c) => {
  if (err instanceof GagalError) return c.json({ pesan: err.message }, err.status as 400);
  console.error(err);
  // detail galat hanya ditulis ke log server, tidak ditampilkan ke pengguna
  return c.json({ pesan: PRODUKSI ? 'Terjadi kesalahan pada server.' : 'Terjadi kesalahan pada server: ' + err.message }, 500);
});

/* ---------- Header keamanan (semua respons) ---------- */
const TURNSTILE = 'https://challenges.cloudflare.com';
app.use('*', secureHeaders({
  contentSecurityPolicy: {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'", TURNSTILE],
    frameSrc: [TURNSTILE],
    connectSrc: ["'self'"],
    styleSrc: ["'self'", "'unsafe-inline'"], // animasi memakai atribut style
    imgSrc: ["'self'", 'data:', 'blob:'],
    fontSrc: ["'self'", 'data:'],
    objectSrc: ["'none'"],
    baseUri: ["'self'"],
    formAction: ["'self'"],
    frameAncestors: ["'none'"],
  },
  xFrameOptions: 'DENY',
  strictTransportSecurity: 'max-age=31536000; includeSubDomains',
  xContentTypeOptions: 'nosniff',
  referrerPolicy: 'same-origin',
  crossOriginEmbedderPolicy: false,
}));

/* ---------- Jangan diindeks mesin pencari (aplikasi internal) ---------- */
app.use('*', async (c, next) => { await next(); c.header('X-Robots-Tag', 'noindex, nofollow, noarchive'); });

/* ---------- Batas ukuran kiriman ---------- */
const terlaluBesar = (batas: string) => (c: import('hono').Context) =>
  c.json({ pesan: `Data yang dikirim terlalu besar (maksimal ${batas}).` }, 413);
const KB = 1024, MB = 1024 * KB;
app.use('/api/auth/*', bodyLimit({ maxSize: 16 * KB, onError: terlaluBesar('16 KB') }));
const batasCadangan = bodyLimit({ maxSize: 200 * MB, onError: terlaluBesar('200 MB') });
const batasUmum = bodyLimit({ maxSize: 5 * MB, onError: terlaluBesar('5 MB') });
const batasPok = bodyLimit({ maxSize: 16 * MB, onError: terlaluBesar('15 MB') });
app.use('/api/*', (c, next) => (c.req.path === '/api/cadangan/pulihkan' ? batasCadangan(c, next) : c.req.path === '/api/pok/impor' ? batasPok(c, next) : batasUmum(c, next)));

/* ---------- Cek asal permintaan (anti CSRF) ----------
 * Perubahan data (POST/PUT/DELETE) hanya diterima dari halaman aplikasi ini sendiri. */
const ALAMAT_SAH = new Set([process.env.RAILWAY_PUBLIC_DOMAIN, ...(process.env.ALAMAT_APLIKASI ?? '').split(',')].map((x) => (x ?? '').trim().toLowerCase()).filter(Boolean));
function asalSah(c: import('hono').Context) {
  const situs = c.req.header('sec-fetch-site');
  if (situs && situs !== 'same-origin' && situs !== 'none') return false;
  const asal = c.req.header('origin');
  if (!asal) return true; // bukan dari browser lintas situs (browser selalu mengirim Origin untuk POST lintas situs)
  let host: string;
  try { host = new URL(asal).host.toLowerCase(); } catch { return false; }
  return host === (c.req.header('host') ?? '').toLowerCase() || host === (c.req.header('x-forwarded-host') ?? '').toLowerCase() || ALAMAT_SAH.has(host);
}
app.use('/api/*', async (c, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method) && !asalSah(c)) {
    return c.json({ pesan: 'Permintaan ditolak: asal halaman tidak dikenal. Buka aplikasi dari alamat resminya lalu coba lagi.' }, 403);
  }
  await next();
});

app.get('/api/sehat', (c) => c.json({ ok: true }));

/* ---------- Pembatas laju (anti tebak sandi / anti bot) ---------- */
const gagalPerAkun = buatPembatas(5, 5 * 60e3);   // 5 salah per akun / 5 menit
const gagalPerIp = buatPembatas(20, 15 * 60e3);   // 20 salah per IP / 15 menit
const daftarPerIp = buatPembatas(5, 60 * 60e3);   // 5 pendaftaran per IP / jam
const cekUndanganPerIp = buatPembatas(30, 15 * 60e3); // 30 pemeriksaan tautan undangan per IP / 15 menit
const PESAN_TERLALU_BANYAK = 'Terlalu banyak percobaan. Silakan tunggu beberapa menit lalu coba lagi.';
const PESAN_CAPTCHA = 'Verifikasi keamanan gagal. Muat ulang halaman lalu coba lagi.';

/* ---------- Login (multi-satker) ----------
 * Username unik di seluruh satker → cukup username + sandi; satker terdeteksi otomatis dari indeks master.
 * Akun PEMILIK platform disimpan di master dan hanya bisa didaftarkan SEKALI. */
/** Kode yang wajib dimasukkan saat mendaftarkan akun pemilik (isi SETUP_TOKEN di Railway). */
const SETUP_TOKEN = (process.env.SETUP_TOKEN ?? '').trim();
const samaPersis = (a: string, b: string) => {
  const x = crypto.createHash('sha256').update(a).digest(), y = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(x, y);
};
const teks = (v: unknown) => (typeof v === 'string' ? v.trim() : null);
const adaPemilik = () => Boolean(master.prepare('SELECT 1 FROM pemilik').get());
const adaSatker = () => Boolean(master.prepare('SELECT 1 FROM satker').get());
/** Pendaftaran pemilik wajib memakai kode setup bila sudah ada satker berjalan (atau SETUP_TOKEN diisi). */
const perluKodePemilik = () => Boolean(SETUP_TOKEN) || adaSatker();

app.get('/api/auth/saya', (c) => {
  const s = sesiLengkap(c);
  const perluSetup = !adaPemilik() && !adaSatker(); // aplikasi benar-benar baru
  const satkerDaftar = c.req.query('daftar');
  const sDaftar = satkerDaftar && POLA_KODE_SATKER.test(satkerDaftar) ? cariSatker(satkerDaftar) : undefined;
  return c.json({
    pengguna: s?.pengguna ?? null,
    perluSetup,
    bolehDaftarPemilik: !adaPemilik(),
    perluKodeSetup: !adaPemilik() && perluKodePemilik(),
    // pendaftaran umum hanya lewat tautan ?daftar=<kode satker> yang dibuka admin satker itu
    pendaftaranTerbuka: sDaftar?.status === 'aktif' ? diSatker(sDaftar, () => ambilPengaturan().pendaftaran_terbuka) : false,
    satkerDaftar: sDaftar?.status === 'aktif' ? { kode: sDaftar.kode, nama: sDaftar.nama } : null,
    turnstile: turnstileAktif() ? KUNCI_SITUS : null,
  });
});

type Undangan = { id: number; peran: string; untuk: string | null; username: string | null };
/** Token undangan berbentuk "<kode satker>.<token acak>" → satker + baris undangannya */
function cariUndangan(token: unknown): { satker: Satker; u: Undangan } | undefined {
  if (typeof token !== 'string' || token.length < 20 || token.length > 120) return undefined;
  const m = /^(\d{4})\.(.+)$/.exec(token);
  const kandidat = m ? [cariSatker(m[1])].filter(Boolean) as Satker[] : (master.prepare('SELECT id, kode, nama, status FROM satker').all() as Satker[]);
  const rahasia = m ? m[2] : token; // undangan lama (sebelum multi-satker) tidak berawalan kode
  for (const st of kandidat) {
    if (st.status !== 'aktif') continue;
    const u = diSatker(st, () => db.prepare("SELECT id, peran, untuk, username FROM undangan WHERE hash_token = ? AND dipakai IS NULL AND kedaluwarsa > datetime('now','localtime')").get(hashToken(rahasia)) as Undangan | undefined);
    if (u) return { satker: st, u };
  }
  return undefined;
}

/** Memeriksa tautan undangan (dipakai halaman daftar untuk menampilkan "Anda diundang sebagai …"). */
app.get('/api/auth/undangan/:token', (c) => {
  const ip = ipKlien(c);
  if (cekUndanganPerIp.penuh(ip)) throw new GagalError(PESAN_TERLALU_BANYAK, 429);
  const h = cariUndangan(c.req.param('token'));
  if (!h) cekUndanganPerIp.tambah(ip);
  return c.json(h ? { sah: true, peran: h.u.peran, untuk: h.u.untuk, username: h.u.username, satker: { kode: h.satker.kode, nama: h.satker.nama } } : { sah: false });
});

/**
 * Pendaftaran akun.
 * - jenis "pemilik": akun pengelola platform, HANYA SEKALI (wajib kode setup bila sudah ada satker).
 * - lewat tautan undangan satker → akun langsung aktif di satker itu dengan peran dari undangan.
 * - lewat tautan pendaftaran umum satker (?daftar=<kode>, bila dibuka admin) → status "menunggu".
 */
app.post('/api/auth/daftar', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const ip = ipKlien(c);
  if (daftarPerIp.penuh(ip)) throw new GagalError(PESAN_TERLALU_BANYAK, 429);
  if (!(await cekTurnstile(body.turnstile, ip, 'daftar'))) throw new GagalError(PESAN_CAPTCHA, 403);
  const nama = teks(body.nama), username = teks(body.username), sandi = typeof body.sandi === 'string' ? body.sandi : null;
  if (!nama || !username || !sandi) throw new GagalError('Semua isian wajib diisi.');
  if (nama.length > 100) throw new GagalError('Nama maksimal 100 karakter.');
  if (!/^[A-Za-z0-9._-]{3,30}$/.test(username)) throw new GagalError('Username 3–30 karakter, hanya huruf, angka, titik, garis bawah, atau strip.');

  /* ---- akun pemilik (sekali saja) ---- */
  if (body.jenis === 'pemilik') {
    if (adaPemilik()) throw new GagalError('Akun Master sudah terdaftar (hanya boleh satu).', 403);
    if (perluKodePemilik() && (!SETUP_TOKEN || !samaPersis(String(body.kode_setup ?? '').trim(), SETUP_TOKEN))) {
      daftarPerIp.tambah(ip);
      throw new GagalError(SETUP_TOKEN ? 'Kode setup salah.' : 'Pendaftaran Master memerlukan SETUP_TOKEN di pengaturan server (Railway → Variables).', 403);
    }
    cekSandiBaru(sandi, username, 'admin');
    if (usernameTerpakai(username)) throw new GagalError('Username sudah dipakai. Pilih username lain.');
    const hash = await hashSandi(sandi);
    daftarPerIp.tambah(ip);
    const r = master.prepare('INSERT INTO pemilik (username, nama, password_hash) VALUES (?, ?, ?)').run(username, nama, hash);
    master.prepare('INSERT INTO riwayat_pemilik (pemilik, aksi) VALUES (?, ?)').run(nama, 'Membuat akun Master');
    buatSesi(c, Number(r.lastInsertRowid), 'pemilik');
    return c.json({ ok: true, masuk: true });
  }

  /* ---- akun satker ---- */
  const h = cariUndangan(body.undangan);
  let satker: Satker | undefined = h?.satker;
  if (!h) {
    if (body.undangan) { daftarPerIp.tambah(ip); throw new GagalError('Tautan undangan tidak berlaku (sudah dipakai, dibatalkan, atau lewat 72 jam). Minta tautan baru kepada admin.', 403); }
    const kode = String(body.satker ?? '');
    satker = POLA_KODE_SATKER.test(kode) ? cariSatker(kode) : undefined;
    if (!satker || satker.status !== 'aktif' || !diSatker(satker, () => ambilPengaturan().pendaftaran_terbuka)) {
      throw new GagalError('Pendaftaran hanya bisa lewat tautan undangan dari admin satker Anda.', 403);
    }
  }
  const undangan = h?.u;
  // undangan yang sudah menetapkan username: pendaftar wajib memakai username itu
  if (undangan?.username && undangan.username.toLowerCase() !== username.toLowerCase()) throw new GagalError(`Gunakan username dari undangan: ${undangan.username}`);
  cekSandiBaru(sandi, username, undangan?.peran ?? 'operator');
  const hash = await hashSandi(sandi);
  daftarPerIp.tambah(ip);
  return diSatker(satker!, () => {
    try { pesanUsername(username); } catch { throw new GagalError('Username sudah dipakai. Pilih username lain.'); }
    let id = 0;
    try {
      transaksi(() => {
        const peran = undangan ? undangan.peran : 'operator';
        const r = db.prepare('INSERT INTO pengguna (username, nama, password_hash, peran, status) VALUES (?, ?, ?, ?, ?)').run(
          username, nama, hash, peran, undangan ? 'aktif' : 'menunggu');
        id = Number(r.lastInsertRowid);
        if (undangan) {
          // tandai terpakai; bila undangan sudah dipakai orang lain di saat bersamaan → batalkan
          const t = db.prepare("UPDATE undangan SET dipakai = datetime('now','localtime'), dipakai_oleh = ? WHERE id = ? AND dipakai IS NULL").run(username, undangan.id);
          if (!t.changes) throw new Error('undangan terpakai');
          catat(nama, 'Mendaftar lewat undangan', `${username} (${peran})`);
        } else catat(nama, 'Mendaftar akun (menunggu persetujuan)', username);
      });
    } catch {
      lepasUsername(username);
      throw new GagalError('Pendaftaran gagal: username sudah dipakai atau undangan baru saja terpakai.');
    }
    tautkanUsername(username, id);
    if (undangan) {
      buatSesi(c, id);
      return c.json({ ok: true, masuk: true });
    }
    return c.json({ ok: true, masuk: false });
  });
});

/** Catatan setiap percobaan masuk (berhasil maupun gagal) — admin satker melihat miliknya, pemilik melihat semua. */
function catatMasuk(c: import('hono').Context, username: string, hasil: string, satkerId: number | null = satkerAktif()?.id ?? null) {
  master.prepare('INSERT INTO log_masuk (satker_id, username, ip, user_agent, hasil) VALUES (?, ?, ?, ?, ?)')
    .run(satkerId, username.slice(0, 64) || '-', ipKlien(c), (c.req.header('user-agent') ?? '').slice(0, 300), hasil);
}

/* Tiket verifikasi 2 langkah: diberikan setelah sandi benar, berlaku 5 menit, ditandatangani server. */
const MASA_TIKET_MS = 5 * 60e3;
const ttdTiket = (isi: string) => crypto.createHmac('sha256', kunciRahasia()).update('tiket2fa:' + isi).digest('base64url');
const buatTiket = (id: number, kode: string) => { const isi = Buffer.from(JSON.stringify({ id, kode, exp: Date.now() + MASA_TIKET_MS })).toString('base64url'); return `${isi}.${ttdTiket(isi)}`; };
function bacaTiket(t: unknown): { id: number; kode: string } | null {
  if (typeof t !== 'string' || t.length > 400) return null;
  const [isi, ttd] = t.split('.');
  if (!isi || !ttd || !samaPersis(ttdTiket(isi), ttd)) return null;
  try { const { id, kode, exp } = JSON.parse(Buffer.from(isi, 'base64url').toString()); return typeof exp === 'number' && Date.now() < exp && Number.isInteger(id) && typeof kode === 'string' ? { id, kode } : null; } catch { return null; }
}

app.post('/api/auth/masuk', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const ip = ipKlien(c);
  // username dinormalisasi sekali, dipakai untuk pembatas DAN pencarian akun
  const u = String(typeof body.username === 'string' ? body.username : '').trim().toLowerCase().slice(0, 64);
  const sandi = typeof body.sandi === 'string' ? body.sandi.slice(0, 256) : '';
  if (gagalPerAkun.penuh(u) || gagalPerIp.penuh(ip)) { catatMasuk(c, u, 'dikunci sementara', null); throw new GagalError(PESAN_TERLALU_BANYAK, 429); }
  // CAPTCHA diperiksa sebelum database & hash sandi supaya bot tidak membebani server
  if (!(await cekTurnstile(body.turnstile, ip, 'masuk'))) {
    gagalPerIp.tambah(ip);
    catatMasuk(c, u, 'gagal pemeriksaan keamanan', null);
    throw new GagalError(PESAN_CAPTCHA, 403);
  }
  const gagal = (satkerId: number | null, hasil: string) => {
    gagalPerAkun.tambah(u); gagalPerIp.tambah(ip);
    catatMasuk(c, u, hasil, satkerId);
    return new GagalError('Username atau kata sandi salah.', 401);
  };

  /* akun pemilik platform */
  const pemilik = u ? master.prepare('SELECT id, password_hash FROM pemilik WHERE username = ? COLLATE NOCASE').get(u) as { id: number; password_hash: string } | undefined : undefined;
  if (pemilik) {
    if (!(await cocokSandi(sandi, pemilik.password_hash))) throw gagal(null, 'sandi salah (Master)');
    gagalPerAkun.hapus(u);
    buatSesi(c, pemilik.id, 'pemilik');
    catatMasuk(c, u, 'berhasil (Master)', null);
    return c.json({ ok: true });
  }

  /* akun satker: cari satkernya lewat indeks username */
  const indeks = u ? master.prepare('SELECT satker_id FROM akun WHERE username = ? COLLATE NOCASE').get(u) as { satker_id: number } | undefined : undefined;
  const satker = indeks ? cariSatkerId(indeks.satker_id) : undefined;
  if (!satker) { await cocokSandiTiruan(sandi); throw gagal(null, 'username tidak dikenal'); }
  return diSatker(satker, async () => {
    const akun = db.prepare('SELECT id, nama, password_hash, status, totp_aktif FROM pengguna WHERE username = ? COLLATE NOCASE').get(u) as
      | { id: number; nama: string; password_hash: string; status: string; totp_aktif: number } | undefined;
    const benar = akun ? await cocokSandi(sandi, akun.password_hash) : await cocokSandiTiruan(sandi);
    if (!akun || !benar) throw gagal(satker.id, akun ? 'sandi salah' : 'username tidak dikenal');
    if (satker.status !== 'aktif') { catatMasuk(c, u, 'satker nonaktif'); throw new GagalError('Satker Anda sedang dinonaktifkan oleh pengelola aplikasi.', 403); }
    if (akun.status !== 'aktif') { catatMasuk(c, u, 'belum disetujui'); throw new GagalError('Akun Anda sudah terdaftar tetapi belum disetujui admin. Hubungi admin aplikasi.', 403); }
    if (akun.totp_aktif) {
      catatMasuk(c, u, 'sandi benar, menunggu kode 2 langkah');
      return c.json({ ok: true, perlu2fa: true, tiket: buatTiket(akun.id, satker.kode) });
    }
    gagalPerAkun.hapus(u);
    buatSesi(c, akun.id);
    catatMasuk(c, u, 'berhasil');
    return c.json({ ok: true });
  });
});

/** Langkah kedua: kode 6 angka dari aplikasi autentikator. */
app.post('/api/auth/masuk-2fa', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const ip = ipKlien(c);
  const t = bacaTiket(body.tiket);
  const satker = t ? cariSatker(t.kode) : undefined;
  if (!t || !satker || satker.status !== 'aktif') throw new GagalError('Waktu memasukkan kode sudah habis. Silakan masuk ulang.', 401);
  return diSatker(satker, () => {
    const akun = db.prepare("SELECT id, username, totp_rahasia, totp_aktif FROM pengguna WHERE id = ? AND status = 'aktif'").get(t.id) as
      { id: number; username: string; totp_rahasia: string | null; totp_aktif: number } | undefined;
    if (!akun) throw new GagalError('Akun tidak ditemukan.', 401);
    const u = akun.username.toLowerCase();
    if (gagalPerAkun.penuh(u) || gagalPerIp.penuh(ip)) { catatMasuk(c, u, 'dikunci sementara'); throw new GagalError(PESAN_TERLALU_BANYAK, 429); }
    if (!akun.totp_aktif || !akun.totp_rahasia || !cekKodeTotp(akun.totp_rahasia, body.kode)) {
      gagalPerAkun.tambah(u); gagalPerIp.tambah(ip);
      catatMasuk(c, u, 'kode 2 langkah salah');
      throw new GagalError('Kode salah. Periksa 6 angka terbaru di aplikasi autentikator Anda.', 401);
    }
    gagalPerAkun.hapus(u);
    buatSesi(c, akun.id);
    catatMasuk(c, u, 'berhasil (2 langkah)');
    return c.json({ ok: true });
  });
});

app.post('/api/auth/keluar', (c) => {
  const s = bacaSesi(c);
  if (s) cabutSesi(s.id); // hanya perangkat ini; "keluar dari semua perangkat" ada di menu Akun
  hapusSesi(c);
  return c.json({ ok: true });
});

/* ---------- Unduhan file (alamat sekali pakai berumur 15 menit) ---------- */
app.get('/api/unduh/:token/:nama?', (c) => {
  const s = sesiLengkap(c);
  const u = ambilUnduhan(c.req.param('token'), s?.penyewa ? pemilikUnduhan(s.pengguna.id, s.penyewa.satker.id) : '');
  if (!u) return c.html('<p style="font-family:sans-serif;padding:2rem">Tautan unduhan sudah kedaluwarsa. Silakan klik tombol unduh lagi di aplikasi.</p>', 410);
  return kirimFile(c, u.buf, u.nama, u.tipe);
});

/* ---------- API Master Admin (tanda tangan HMAC) & login sekali klik — sebelum wajibLogin ---------- */
app.route('/api', apiMaster);

/* ---------- API yang memerlukan login ---------- */
app.use('/api/*', wajibLogin);

/* ---------- Peran "pengamat": hanya melihat ---------- */
const BOLEH_UNTUK_PENGAMAT = ['/api/ganti-sandi', '/api/akun/'];
app.use('/api/*', async (c, next) => {
  const p = c.get('pengguna');
  if (p.peran === 'pengamat') {
    const ubah = !['GET', 'HEAD'].includes(c.req.method);
    if ((ubah && !BOLEH_UNTUK_PENGAMAT.some((x) => c.req.path.startsWith(x))) || /^\/api\/mitra\/\d+\/sensitif$/.test(c.req.path)) {
      return c.json({ pesan: 'Akun Anda hanya untuk melihat data (pengamat). Hubungi admin bila perlu mengubah data.' }, 403);
    }
  }
  await next();
});

/* ---------- Batas laju per pengguna untuk data massal (anti sedot data) ---------- */
const batasDaftarMitra = batasiPengguna('daftar mitra', 60, 60e3, 'Terlalu sering memuat daftar mitra.');
const batasEkspor = batasiPengguna('ekspor Excel', 10, 60 * 60e3, 'Batas ekspor Excel (10 kali per jam) tercapai.');
const batasDokumen = batasiPengguna('pembuatan SPK/BAST', 30, 60 * 60e3, 'Batas pembuatan SPK/BAST (30 kali per jam) tercapai.');
app.use('/api/*', async (c, next) => {
  const p = c.req.path, m = c.req.method;
  if (m === 'GET' && p === '/api/mitra') return batasDaftarMitra(c, next);
  const ekspor = m === 'GET' && (p === '/api/mitra-ekspor' || p === '/api/rekap/ekspor');
  const dokumen = m === 'POST' && (p === '/api/dokumen/spk' || p === '/api/dokumen/bast');
  if ((ekspor || dokumen) && !bolehEkspor(c.get('pengguna'))) return c.json({ pesan: PESAN_TANPA_IZIN_EKSPOR }, 403);
  if (ekspor) return batasEkspor(c, next);
  if (dokumen) return batasDokumen(c, next);
  return next();
});
app.route('/api', pemilik);
app.route('/api', pok);
app.route('/api', akun);
app.route('/api', data);
app.route('/api', laporan);
app.route('/api', dokumen);
app.route('/api', sistem);
app.all('/api/*', (c) => c.json({ pesan: 'Alamat API tidak ditemukan.' }, 404));

/* ---------- Tampilan web ---------- */
const DIST = path.resolve(import.meta.dirname, '../dist');
if (fs.existsSync(DIST)) {
  app.use('/assets/*', serveStatic({ root: path.relative(process.cwd(), DIST) }));
  app.use('/*', serveStatic({ root: path.relative(process.cwd(), DIST) }));
  const indexHtml = () => fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
  app.get('*', (c) => c.html(indexHtml()));
}

const PORT = Number(process.env.PORT || 3000);
serve({ fetch: app.fetch, port: PORT, hostname: '0.0.0.0' }, () => {
  console.log(`Seemitra Lite berjalan di http://localhost:${PORT}  (data: ${DATA_DIR})`);
});

/* ---------- Pekerjaan berkala: cadangan harian (+ salinan ke penyimpanan luar), bersih-bersih sesi ---------- */
/* Tiap satker dicadangkan sendiri-sendiri (file & folder terpisah), berurutan agar server tidak terbebani. */
function tugasBerkala() {
  for (const st of master.prepare("SELECT id, kode, nama, status FROM satker WHERE status = 'aktif' ORDER BY id").all() as Satker[]) {
    try {
      diSatker(st, () => {
        const nama = buatCadanganOtomatis();
        (nama ? unggahCadanganLuar(nama) : pastikanCadanganLuar()).catch((e) => console.error(`[cadangan-luar ${st.kode}] gagal:`, e));
        sinkronPemakaian().catch((e) => console.error(`[autopok ${st.kode}] sinkron gagal:`, (e as Error).message));
      });
    } catch (e) { console.error(`[cadangan ${st.kode}] gagal:`, e); }
  }
  try { bersihkanSesi(); } catch (e) { console.error(e); }
}
tugasBerkala();
setInterval(tugasBerkala, 6 * 3600e3);
