/**
 * KONSOL MASTER (pemilik platform, multi-satker)
 * Hierarki: Master (1 akun, di atas semua satker) → Admin satker → Operator / Pengamat.
 * Master membuat & mengatur satker, mengundang admin, melihat statistik, dan bisa "masuk ke satker" mana pun
 * dengan kendali penuh seperti admin satker itu. Semua tindakan Master di satker tercatat di riwayat satker
 * atas nama "<nama> (Master)", dan keluar-masuknya tercatat di riwayat Master.
 */
import { Hono, type Context } from 'hono';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db, master, catat, diSatker, cariSatker, cariSatkerId, usernameTerpakai, POLA_KODE_SATKER, SATKER_DIR, type Satker } from '../db.ts';
import { bacaSesi, cabutSesiPemilik, cabutSesiSatker, cocokSandi, hashSandi, wajibPemilik, MASA_SESI_JAM, BATAS_DIAM_JAM, type Env } from '../auth.ts';
import { cekSandiBaru } from '../sandi.ts';
import { hashToken, MASA_UNDANGAN_JAM } from './sistem.ts';
import { GagalError } from '../util.ts';
import { daftarSambungan, hapusSambungan, simpanSambungan, ujiSambungan } from './pok.ts';

export const pemilik = new Hono<Env>();
pemilik.use('/pemilik/*', wajibPemilik);

const teks = (v: unknown, maks: number) => (typeof v === 'string' ? v.trim().slice(0, maks) : '');
/** id & nama akun Master yang sedang masuk (sama di konsol maupun saat berada di dalam satker) */
const idMaster = (c: Context<Env>) => c.get('pengguna').master!;
const namaMaster = (c: Context<Env>) => (master.prepare('SELECT nama FROM pemilik WHERE id = ?').get(idMaster(c)) as { nama: string }).nama;
const catatPemilik = (c: Context<Env>, aksi: string, detail?: string) =>
  master.prepare('INSERT INTO riwayat_pemilik (pemilik, aksi, detail) VALUES (?, ?, ?)').run(namaMaster(c), aksi, detail ?? null);
const POLA_USERNAME = /^[A-Za-z0-9._-]{3,30}$/;

function satkerDariParam(c: Context<Env>): Satker {
  const s = cariSatkerId(Number(c.req.param('id')));
  if (!s) throw new GagalError('Satker tidak ditemukan.', 404);
  return s;
}

/** Undangan admin baru untuk satker (dijalankan di database satker itu). Token: "<kode>.<acak>". */
function undangAdmin(c: Context<Env>, st: Satker, untuk: string, username: string) {
  if (username) {
    if (!POLA_USERNAME.test(username)) throw new GagalError('Username 3–30 karakter: huruf, angka, titik, garis bawah, atau strip.');
    if (usernameTerpakai(username)) throw new GagalError('Username sudah dipakai akun lain.');
  }
  const token = crypto.randomBytes(32).toString('base64url');
  diSatker(st, () => {
    if (username && db.prepare("SELECT 1 FROM undangan WHERE username = ? COLLATE NOCASE AND dipakai IS NULL AND kedaluwarsa > datetime('now','localtime')").get(username)) {
      throw new GagalError('Username sudah dipesan undangan lain yang masih berlaku.');
    }
    db.prepare(`INSERT INTO undangan (hash_token, peran, untuk, username, dibuat_oleh, kedaluwarsa) VALUES (?, 'admin', ?, ?, ?, datetime('now','localtime', '+${MASA_UNDANGAN_JAM} hours'))`)
      .run(hashToken(token), untuk || null, username || null, `${namaMaster(c)} (Master)`);
    catat(`${namaMaster(c)} (Master)`, 'Buat undangan admin satker', `${untuk || '-'}${username ? ` (${username})` : ''}`);
  });
  return { token: `${st.kode}.${token}`, jam: MASA_UNDANGAN_JAM };
}

/** Ukuran file database satker (MB) */
function ukuranMb(kode: string) {
  let n = 0;
  for (const f of ['seemitra.db', 'seemitra.db-wal']) {
    try { n += fs.statSync(path.join(SATKER_DIR, kode, f)).size; } catch { /* belum ada */ }
  }
  return Math.round((n / 1048576) * 100) / 100;
}

/* ---------- Ringkasan: daftar satker + statistik pemakaian (angka saja) ---------- */
pemilik.get('/pemilik/ringkasan', (c) => {
  const batas = [Date.now() - MASA_SESI_JAM * 3600e3, Date.now() - BATAS_DIAM_JAM * 3600e3];
  const pok = daftarSambungan();
  const daftar = (master.prepare('SELECT id, kode, nama, status, dibuat FROM satker ORDER BY kode').all() as (Satker & { dibuat: string })[]).map((st) => {
    const angka = diSatker(st, () => {
      const n = (q: string) => (db.prepare(q).get() as { n: number }).n;
      return {
        pengguna: n("SELECT COUNT(*) n FROM pengguna WHERE status = 'aktif'"),
        admin: n("SELECT COUNT(*) n FROM pengguna WHERE status = 'aktif' AND peran = 'admin'"),
        menunggu: n("SELECT COUNT(*) n FROM pengguna WHERE status = 'menunggu'"),
        undangan: n("SELECT COUNT(*) n FROM undangan WHERE dipakai IS NULL AND kedaluwarsa > datetime('now','localtime')"),
        mitra: n('SELECT COUNT(*) n FROM mitra'),
        kegiatan: n('SELECT COUNT(*) n FROM kegiatan'),
        penugasan: n('SELECT COUNT(*) n FROM penugasan'),
      };
    });
    const sesi = (master.prepare("SELECT COUNT(*) n FROM sesi WHERE jenis = 'satker' AND satker_id = ? AND dicabut IS NULL AND dibuat > ? AND terakhir_aktif > ?").get(st.id, ...batas) as { n: number }).n;
    const terakhir = (master.prepare("SELECT MAX(waktu) w FROM log_masuk WHERE satker_id = ? AND hasil LIKE 'berhasil%'").get(st.id) as { w: string | null }).w;
    return { ...st, ...angka, sesi_aktif: sesi, terakhir_masuk: terakhir, ukuran_mb: ukuranMb(st.kode), pok: pok.get(st.id) ?? null };
  });
  const p = master.prepare('SELECT nama, username FROM pemilik WHERE id = ?').get(idMaster(c));
  return c.json({ pemilik: p, satker: daftar });
});

/* ---------- Satker baru (database & folder terpisah langsung dibuat) ---------- */
pemilik.post('/pemilik/satker', async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const kode = teks(b.kode, 4), nama = teks(b.nama, 120);
  if (!POLA_KODE_SATKER.test(kode)) throw new GagalError('Kode satker harus 4 angka (mis. 1220).');
  if (nama.length < 3) throw new GagalError('Nama satker wajib diisi.');
  if (cariSatker(kode)) throw new GagalError(`Satker dengan kode ${kode} sudah ada.`);
  master.prepare('INSERT INTO satker (kode, nama) VALUES (?, ?)').run(kode, nama);
  const st = cariSatker(kode)!;
  let undangan;
  try {
    undangan = undangAdmin(c, st, teks(b.admin_nama, 100), teks(b.admin_username, 30));
  } catch (e) {
    // satker tetap dibuat; undangan bisa dibuat ulang dari daftar satker
    catatPemilik(c, 'Buat satker', `${kode} – ${nama}`);
    throw e;
  }
  catatPemilik(c, 'Buat satker', `${kode} – ${nama}`);
  return c.json({ ok: true, satker: st, ...undangan });
});

pemilik.put('/pemilik/satker/:id', async (c) => {
  const st = satkerDariParam(c);
  const b = await c.req.json().catch(() => ({}));
  const nama = b.nama === undefined ? st.nama : teks(b.nama, 120);
  if (nama.length < 3) throw new GagalError('Nama satker wajib diisi.');
  const status = b.status === undefined ? st.status : b.status === 'nonaktif' ? 'nonaktif' : 'aktif';
  master.prepare('UPDATE satker SET nama = ?, status = ? WHERE id = ?').run(nama, status, st.id);
  // dinonaktifkan → semua pengguna satker itu langsung keluar
  if (status === 'nonaktif' && st.status !== 'nonaktif') cabutSesiSatker(st.id);
  const ubah = [nama !== st.nama ? `nama: ${st.nama} → ${nama}` : '', status !== st.status ? (status === 'aktif' ? 'diaktifkan' : 'DINONAKTIFKAN') : ''].filter(Boolean).join(', ');
  if (ubah) catatPemilik(c, 'Ubah satker', `${st.kode} (${ubah})`);
  return c.json({ ok: true });
});

pemilik.post('/pemilik/satker/:id/undangan-admin', async (c) => {
  const st = satkerDariParam(c);
  if (st.status !== 'aktif') throw new GagalError('Aktifkan satker terlebih dahulu.');
  const b = await c.req.json().catch(() => ({}));
  const hasil = undangAdmin(c, st, teks(b.untuk, 100), teks(b.username, 30));
  catatPemilik(c, 'Undang admin satker', `${st.kode}${b.untuk ? ` – ${teks(b.untuk, 100)}` : ''}`);
  return c.json(hasil);
});

/* ---------- Catatan ---------- */
pemilik.get('/pemilik/log-masuk', (c) => c.json(master.prepare(
  'SELECT l.id, l.waktu, l.username, l.ip, l.user_agent, l.hasil, s.kode AS satker FROM log_masuk l LEFT JOIN satker s ON s.id = l.satker_id ORDER BY l.id DESC LIMIT 300',
).all()));
pemilik.get('/pemilik/riwayat', (c) => c.json(master.prepare('SELECT id, waktu, pemilik, aksi, detail FROM riwayat_pemilik ORDER BY id DESC LIMIT 300').all()));

/* ---------- Sandi pemilik ---------- */
pemilik.post('/pemilik/ganti-sandi', async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const p = master.prepare('SELECT id, username FROM pemilik WHERE id = ?').get(idMaster(c)) as { id: number; username: string };
  const r = master.prepare('SELECT password_hash FROM pemilik WHERE id = ?').get(p.id) as { password_hash: string };
  if (typeof b.sandi_lama !== 'string' || !(await cocokSandi(b.sandi_lama, r.password_hash))) throw new GagalError('Kata sandi lama salah.');
  if (typeof b.sandi !== 'string') throw new GagalError('Kata sandi baru wajib diisi.');
  cekSandiBaru(b.sandi, p.username, 'admin');
  master.prepare('UPDATE pemilik SET password_hash = ? WHERE id = ?').run(await hashSandi(b.sandi), p.id);
  cabutSesiPemilik(p.id, bacaSesi(c)?.id); // perangkat lain keluar
  catatPemilik(c, 'Ganti kata sandi Master');
  return c.json({ ok: true });
});

/* ---------- Masuk ke / keluar dari satker (kendali penuh, tercatat) ---------- */
pemilik.post('/pemilik/masuk-satker', async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const st = cariSatkerId(Number(b.id));
  const sesi = bacaSesi(c);
  if (!st) throw new GagalError('Satker tidak ditemukan.', 404);
  if (!sesi || sesi.jenis !== 'pemilik') throw new GagalError('Sesi tidak valid.', 401);
  master.prepare('UPDATE sesi SET satker_id = ? WHERE id = ?').run(st.id, sesi.id);
  const nama = namaMaster(c);
  catatPemilik(c, 'Masuk ke satker', `${st.kode} – ${st.nama}`);
  diSatker(st, () => catat(`${nama} (Master)`, 'Master masuk ke satker ini'));
  return c.json({ ok: true });
});
pemilik.post('/pemilik/keluar-satker', (c) => {
  const sesi = bacaSesi(c);
  if (!sesi || sesi.jenis !== 'pemilik') throw new GagalError('Sesi tidak valid.', 401);
  const st = sesi.satker_id ? cariSatkerId(sesi.satker_id) : undefined;
  master.prepare('UPDATE sesi SET satker_id = NULL WHERE id = ?').run(sesi.id);
  if (st) catatPemilik(c, 'Kembali ke konsol', `${st.kode} – ${st.nama}`);
  return c.json({ ok: true });
});

/* ---------- Integrasi Auto POK (hanya Master yang mengatur alamat & kunci API tiap satker) ---------- */
pemilik.put('/pemilik/satker/:id/pok', async (c) => {
  const st = satkerDariParam(c);
  const b = await c.req.json().catch(() => ({}));
  const info = await simpanSambungan(st, { url: b.url, kunci: b.kunci }, `${namaMaster(c)} (Master)`);
  catatPemilik(c, 'Hubungkan Auto POK', `${st.kode} → ${String(b.url ?? '').slice(0, 120)} (izin ${info.izin})`);
  return c.json({ ok: true, info });
});
pemilik.post('/pemilik/satker/:id/pok/uji', async (c) => {
  const st = satkerDariParam(c);
  return c.json({ ok: true, info: await ujiSambungan(st) });
});
pemilik.delete('/pemilik/satker/:id/pok', (c) => {
  const st = satkerDariParam(c);
  hapusSambungan(st, `${namaMaster(c)} (Master)`);
  catatPemilik(c, 'Putuskan Auto POK', st.kode);
  return c.json({ ok: true });
});
