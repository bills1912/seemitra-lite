/**
 * API MASTER ADMIN — dipanggil HANYA oleh aplikasi "Master Admin" (server ke server, protokol 1).
 * Protokol yang sama dipakai Auto POK, sehingga semua aplikasi dikelola dengan cara seragam.
 *
 * Keamanan: setiap permintaan ditandatangani HMAC-SHA256 dengan rahasia bersama MASTER_API_SECRET
 * (variabel Railway, minimal 32 karakter, sama persis dengan yang disimpan di Master Admin).
 *   X-Master-Waktu : waktu kirim (milidetik)  → ditolak bila selisih > 5 menit
 *   X-Master-Nonce : acak sekali pakai        → ditolak bila dipakai ulang (anti replay)
 *   X-Master-Tanda : hex(HMAC(rahasia, METHOD \n PATH?QUERY \n WAKTU \n NONCE \n sha256(BODY)))
 * Tanpa MASTER_API_SECRET, seluruh API ini mati (503).
 *
 * Login sekali klik (SSO): POST /api/master/sso {satkerId, penggunaId?} → token sekali pakai 60 detik → browser membuka
 * GET /api/sso/<token> → masuk sebagai SATU akun nyata di satker itu (bawaan: admin aktif pertama).
 * Tidak ada akun Master di aplikasi ini; semua tindakan lewat SSO tercatat "<nama> (via Master Admin)".
 *
 * Pengguna baru dibuat lewat UNDANGAN (cara resmi Seemitra): Master Admin menerima tautan undangan
 * untuk diberikan ke orangnya, yang lalu membuat kata sandinya sendiri.
 */
import { Hono, type Context } from 'hono';
import crypto from 'node:crypto';
import { db, master, catat, diSatker, cariSatker, cariSatkerId, usernameTerpakai, lepasUsername, POLA_KODE_SATKER, type Satker } from '../db.ts';
import fs from 'node:fs';
import path from 'node:path';
import { buatSesi, cabutSemuaSesi, cabutSesi, cabutSesiSatker, hashSandi, MASA_SESI_JAM, BATAS_DIAM_JAM } from '../auth.ts';
import { SATKER_DIR } from '../db.ts';
import { hapusSambungan, simpanSambungan, statusSemuaSatker } from './pok.ts';
import { hashToken, MASA_UNDANGAN_JAM } from './sistem.ts';
import { GagalError } from '../util.ts';
import { kendali } from '../fitur.ts';

const RAHASIA = (process.env.MASTER_API_SECRET ?? '').trim();
const AKTOR = 'Master Admin';
const sha = (b: string | Buffer) => crypto.createHash('sha256').update(b).digest('hex');
const teks = (v: unknown, maks: number) => (typeof v === 'string' ? v.trim().slice(0, maks) : '');
const POLA_USERNAME = /^[A-Za-z0-9._-]{3,30}$/;
const PERAN = ['admin', 'operator', 'pengamat'];
const catatPemilik = (aksi: string, detail?: string) =>
  master.prepare('INSERT INTO riwayat_pemilik (pemilik, aksi, detail) VALUES (?, ?, ?)').run(AKTOR, aksi, detail ?? null);

const nonceTerpakai = new Map<string, number>();
setInterval(() => { const t = Date.now() - 11 * 60e3; for (const [k, v] of nonceTerpakai) if (v < t) nonceTerpakai.delete(k); }, 60e3).unref();

/** Sandi sementara yang memenuhi aturan sandi admin (≥ 12 karakter, acak) */
function sandiSementara() {
  const huruf = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = ''; for (let i = 0; i < 14; i++) s += huruf[crypto.randomInt(huruf.length)];
  return s + '!';
}

function satkerParam(c: Context): Satker {
  const s = cariSatkerId(Number(c.req.param('id')));
  if (!s) throw new GagalError('Satker tidak ditemukan.', 404);
  return s;
}

export const apiMaster = new Hono();

/* ---------- Pemeriksaan tanda tangan ---------- */
apiMaster.use('/master/*', async (c, next) => {
  if (RAHASIA.length < 32) return c.json({ pesan: 'API Master belum diaktifkan (MASTER_API_SECRET belum diatur).' }, 503);
  const waktu = Number(c.req.header('x-master-waktu'));
  const nonce = c.req.header('x-master-nonce') ?? '';
  const tanda = c.req.header('x-master-tanda') ?? '';
  if (!Number.isFinite(waktu) || Math.abs(Date.now() - waktu) > 5 * 60e3) return c.json({ pesan: 'Waktu permintaan tidak valid.' }, 401);
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(nonce) || nonceTerpakai.has(nonce)) return c.json({ pesan: 'Permintaan ditolak (nonce).' }, 401);
  const mentah = Buffer.from(await c.req.arrayBuffer());
  const u = new URL(c.req.url);
  const harap = crypto.createHmac('sha256', RAHASIA).update(`${c.req.method}\n${u.pathname}${u.search}\n${waktu}\n${nonce}\n${sha(mentah)}`).digest('hex');
  const a = Buffer.from(harap), b = Buffer.from(tanda);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return c.json({ pesan: 'Tanda tangan Master Admin tidak valid.' }, 401);
  nonceTerpakai.set(nonce, Date.now());
  let isi: unknown = {};
  if (mentah.length) { try { isi = JSON.parse(mentah.toString('utf8')); } catch { return c.json({ pesan: 'Format data tidak valid.' }, 400); } }
  c.set('isiMaster' as never, isi as never);
  await next();
});
const isi = (c: Context) => (c.get('isiMaster' as never) ?? {}) as Record<string, unknown>;

const hitung = (st: Satker) => diSatker(st, () => {
  const n = (q: string) => (db.prepare(q).get() as { n: number }).n;
  return {
    pengguna: n("SELECT COUNT(*) n FROM pengguna WHERE status = 'aktif'"),
    admin: n("SELECT COUNT(*) n FROM pengguna WHERE status = 'aktif' AND peran = 'admin'"),
    menunggu: n("SELECT COUNT(*) n FROM pengguna WHERE status = 'menunggu'"),
    undangan: n("SELECT COUNT(*) n FROM undangan WHERE dipakai IS NULL AND kedaluwarsa > datetime('now','localtime')"),
    mitra: n('SELECT COUNT(*) n FROM mitra'), kegiatan: n('SELECT COUNT(*) n FROM kegiatan'), penugasan: n('SELECT COUNT(*) n FROM penugasan'),
  };
});
/** Batas waktu sesi yang masih berlaku: [dibuat setelah, aktif terakhir setelah] */
const batasSesi = () => [Date.now() - MASA_SESI_JAM * 3600e3, Date.now() - BATAS_DIAM_JAM * 3600e3];
const SESI_BERLAKU = "s.jenis = 'satker' AND s.dicabut IS NULL AND s.dibuat > ? AND s.terakhir_aktif > ?";
/** Ukuran file database satker (MB) */
function ukuranMb(kode: string) {
  let n = 0;
  for (const f of ['seemitra.db', 'seemitra.db-wal']) { try { n += fs.statSync(path.join(SATKER_DIR, kode, f)).size; } catch { /* belum ada */ } }
  return Math.round((n / 1048576) * 100) / 100;
}

/* ---------- Info aplikasi ---------- */

/** Versi aplikasi (dari "version" di package.json) + kode commit build Railway — ditampilkan sebagai chip di Master Admin. */
const VERSI = (() => {
  for (const p of ['../../package.json']) {
    try { const v = JSON.parse(fs.readFileSync(new URL(p, import.meta.url), 'utf8')); if (v.versi || v.version) return String(v.versi ?? v.version); } catch { /* coba berikutnya */ }
  }
  return null;
})();
const KOMIT = (process.env.RAILWAY_GIT_COMMIT_SHA ?? '').slice(0, 7) || null;

apiMaster.get('/master/info', (c) => {
  const satker = master.prepare('SELECT id, kode, nama, status FROM satker').all() as Satker[];
  const pengguna = satker.reduce((p, s) => p + hitung(s).pengguna, 0);
  const terakhir = (master.prepare("SELECT MAX(waktu) w FROM log_masuk WHERE hasil LIKE 'berhasil%'").get() as { w: string | null }).w;
  return c.json({
    aplikasi: 'seemitra-lite', nama: 'Seemitra Lite', protokol: 1, versi: VERSI, komit: KOMIT,
    keterangan: 'Administrasi kegiatan mitra statistik: penugasan, honor, SBML, SPK & BAST',
    peran: [
      { kode: 'admin', nama: 'Admin satker', keterangan: 'Semua akses di satkernya + kelola pengguna' },
      { kode: 'operator', nama: 'Operator', keterangan: 'Mengelola mitra, kegiatan, dan penugasan' },
      { kode: 'pengamat', nama: 'Pengamat', keterangan: 'Hanya melihat' },
    ],
    jumlahSatker: satker.length, jumlahSatkerAktif: satker.filter((s) => s.status === 'aktif').length, jumlahPengguna: pengguna, aktivitasTerakhir: terakhir,
    kolomSatker: { kode: 'Kode satker (4 angka BPS, mis. 1220)' },
    caraBuatPengguna: 'undangan',
    multiSatker: true,
    fitur: ['statistik', 'riwayat', 'log-masuk', 'sesi', 'integrasi-pok', 'sso-pengguna', 'hapus-pengguna', 'progres', 'kendali-fitur', 'kelola-undangan'],
  });
});

/* ---------- Kendali fitur (aktif/nonaktif per satker, peran, pengguna) ---------- */
const PERAN_INFO = [
  { kode: 'admin', nama: 'Admin satker' }, { kode: 'operator', nama: 'Operator' }, { kode: 'pengamat', nama: 'Pengamat' },
];
apiMaster.get('/master/kendali-fitur', (c) => c.json({
  ...kendali.untukMaster(PERAN_INFO),
  catatan: 'Pengguna dipilih per satker. Fitur dasar (Beranda, daftar mitra & kegiatan, akun) selalu aktif.',
}));
apiMaster.patch('/master/kendali-fitur', (c) => {
  const b = isi(c);
  try { kendali.simpan(b, PERAN); } catch (e) { throw new GagalError((e as Error).message); }
  const nama = kendali.katalog.find((f) => f.kode === b.kode)?.nama ?? b.kode;
  catatPemilik('Ubah kendali fitur (Master Admin)', `${nama}: ${b.aktif ? 'aktif' : 'nonaktif'} untuk semua, ${(b.pengecualian as unknown[]).length} pengecualian`);
  return c.json({ ok: true });
});

/* ---------- Satker ---------- */
apiMaster.get('/master/satker', (c) => {
  const daftar = master.prepare('SELECT id, kode, nama, status, dibuat FROM satker ORDER BY kode').all() as (Satker & { dibuat: string })[];
  return c.json(daftar.map((s) => {
    const n = hitung(s);
    const terakhir = (master.prepare("SELECT MAX(waktu) w FROM log_masuk WHERE satker_id = ? AND hasil LIKE 'berhasil%'").get(s.id) as { w: string | null }).w;
    const sesi = (master.prepare(`SELECT COUNT(*) n FROM sesi s WHERE ${SESI_BERLAKU} AND s.satker_id = ?`).get(...batasSesi(), s.id) as { n: number }).n;
    return { id: s.id, kode: s.kode, kodeBps: s.kode, nama: s.nama, aktif: s.status === 'aktif', dibuatPada: s.dibuat, jumlahPengguna: n.pengguna,
      ringkas: `${n.mitra} mitra · ${n.kegiatan} kegiatan`, aktivitasTerakhir: terakhir,
      angka: [
        { label: 'Admin', nilai: n.admin, peringatan: n.admin === 0 && s.status === 'aktif' },
        { label: 'Menunggu persetujuan', nilai: n.menunggu, peringatan: n.menunggu > 0 },
        { label: 'Undangan aktif', nilai: n.undangan },
        { label: 'Mitra', nilai: n.mitra }, { label: 'Kegiatan', nilai: n.kegiatan }, { label: 'Penugasan', nilai: n.penugasan },
        { label: 'Sedang masuk', nilai: sesi }, { label: 'Ukuran data', nilai: `${ukuranMb(s.kode)} MB` },
      ] };
  }));
});

apiMaster.post('/master/satker', (c) => {
  const b = isi(c);
  // kode BPS 4 angka; bila dikirim bersama kode SAKTI 6 angka (dari Auto POK), pakai kodeBps
  const kode = teks(b.kodeBps, 10) || teks(b.kode, 10), nama = teks(b.nama, 120);
  if (!POLA_KODE_SATKER.test(kode)) throw new GagalError('Kode satker Seemitra harus 4 angka kode BPS (mis. 1220).');
  if (nama.length < 3) throw new GagalError('Nama satker wajib diisi.');
  if (cariSatker(kode)) throw new GagalError(`Satker dengan kode ${kode} sudah ada.`, 409);
  master.prepare('INSERT INTO satker (kode, nama) VALUES (?, ?)').run(kode, nama);
  const st = cariSatker(kode)!;
  diSatker(st, () => catat(`${AKTOR}`, 'Satker dibuat dari Master Admin'));
  catatPemilik('Buat satker (Master Admin)', `${kode} – ${nama}`);
  return c.json({ id: st.id });
});

apiMaster.patch('/master/satker/:id', (c) => {
  const st = satkerParam(c);
  const b = isi(c);
  const nama = b.nama === undefined ? st.nama : teks(b.nama, 120);
  if (nama.length < 3) throw new GagalError('Nama satker wajib diisi.');
  if (b.kode !== undefined && teks(b.kode, 10) !== st.kode) throw new GagalError('Kode satker Seemitra tidak dapat diubah (dipakai sebagai folder data).');
  const status = b.aktif === undefined ? st.status : b.aktif ? 'aktif' : 'nonaktif';
  master.prepare('UPDATE satker SET nama = ?, status = ? WHERE id = ?').run(nama, status, st.id);
  if (status === 'nonaktif' && st.status !== 'nonaktif') cabutSesiSatker(st.id);
  catatPemilik('Ubah satker (Master Admin)', `${st.kode}${nama !== st.nama ? ` nama → ${nama}` : ''}${status !== st.status ? ` (${status})` : ''}`);
  return c.json({ ok: true });
});

/* ---------- Pengguna satker ---------- */
apiMaster.get('/master/satker/:id/pengguna', (c) => {
  const st = satkerParam(c);
  const rows = diSatker(st, () => db.prepare(`SELECT id, username, nama, peran, status, dibuat, totp_aktif FROM pengguna ORDER BY peran = 'admin' DESC, nama`).all() as
    { id: number; username: string; nama: string; peran: string; status: string; dibuat: string; totp_aktif: number }[]);
  const undangan = diSatker(st, () => db.prepare(`SELECT id, peran, untuk, username, kedaluwarsa FROM undangan WHERE dipakai IS NULL AND kedaluwarsa > datetime('now','localtime') ORDER BY id DESC`).all() as
    { id: number; peran: string; untuk: string | null; username: string | null; kedaluwarsa: string }[]);
  return c.json([
    ...rows.map((u) => ({ id: u.id, username: u.username, nama: u.nama, peran: u.peran, aktif: u.status === 'aktif', dibuatPada: u.dibuat, terkunci: false,
      keterangan: u.status === 'menunggu' ? 'Menunggu persetujuan' : u.totp_aktif ? 'Verifikasi 2 langkah aktif' : '' })),
    ...undangan.map((x) => ({ id: -x.id, username: x.username ?? '(dipilih saat daftar)', nama: x.untuk ?? 'Undangan', peran: x.peran, aktif: false, undangan: true,
      keterangan: `Undangan belum dipakai · berlaku s.d. ${x.kedaluwarsa}` })),
  ]);
});

/** Buat undangan pengguna baru (cara resmi Seemitra). */
apiMaster.post('/master/satker/:id/pengguna', (c) => {
  const st = satkerParam(c);
  if (st.status !== 'aktif') throw new GagalError('Aktifkan satker terlebih dahulu.');
  const b = isi(c);
  const peran = PERAN.includes(String(b.peran)) ? String(b.peran) : 'operator';
  const nama = teks(b.nama, 100), username = teks(b.username, 30);
  if (username) {
    if (!POLA_USERNAME.test(username)) throw new GagalError('Username 3–30 karakter: huruf, angka, titik, garis bawah, atau strip.');
    if (usernameTerpakai(username)) throw new GagalError('Username sudah dipakai akun lain (username berlaku untuk semua satker).', 409);
  }
  const token = crypto.randomBytes(32).toString('base64url');
  diSatker(st, () => {
    if (username && db.prepare("SELECT 1 FROM undangan WHERE username = ? COLLATE NOCASE AND dipakai IS NULL AND kedaluwarsa > datetime('now','localtime')").get(username)) {
      throw new GagalError('Username sudah dipesan undangan lain yang masih berlaku.', 409);
    }
    db.prepare(`INSERT INTO undangan (hash_token, peran, untuk, username, dibuat_oleh, kedaluwarsa) VALUES (?, ?, ?, ?, ?, datetime('now','localtime', '+${MASA_UNDANGAN_JAM} hours'))`)
      .run(hashToken(token), peran, nama || null, username || null, AKTOR);
    catat(AKTOR, `Buat undangan ${peran}`, `${nama || '-'}${username ? ` (${username})` : ''}`);
  });
  catatPemilik('Undang pengguna (Master Admin)', `${st.kode} – ${peran}${nama ? ` – ${nama}` : ''}`);
  const asal = process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : `https://${c.req.header('host')}`;
  return c.json({ tautanUndangan: `${asal}/?undangan=${st.kode}.${token}`, berlakuJam: MASA_UNDANGAN_JAM });
});

/* ---------- Kelola undangan yang belum dipakai: hapus / buat tautan baru ---------- */
function undanganSatker(c: Context) {
  const b = isi(c);
  const st = cariSatkerId(Number(b.satkerId));
  if (!st) throw new GagalError('Sertakan satkerId undangan.', 400);
  const id = Math.abs(Number(b.id));
  if (!Number.isInteger(id) || id < 1) throw new GagalError('Undangan tidak valid.');
  return { st, id };
}
apiMaster.post('/master/undangan/hapus', (c) => {
  const { st, id } = undanganSatker(c);
  const x = diSatker(st, () => {
    const u = db.prepare('SELECT peran, untuk FROM undangan WHERE id = ? AND dipakai IS NULL').get(id) as { peran: string; untuk: string | null } | undefined;
    if (!u) throw new GagalError('Undangan tidak ditemukan atau sudah dipakai.', 404);
    db.prepare('DELETE FROM undangan WHERE id = ? AND dipakai IS NULL').run(id);
    catat(AKTOR, 'Hapus undangan', `${u.untuk || '-'} (${u.peran})`);
    return u;
  });
  catatPemilik('Hapus undangan (Master Admin)', `${st.kode} – ${x.peran}${x.untuk ? ` – ${x.untuk}` : ''}`);
  return c.json({ ok: true });
});
/** Tautan undangan hanya disimpan sebagai hash, jadi "salin ulang" = tautan baru (tautan lama tidak berlaku) + masa berlaku diperpanjang. */
apiMaster.post('/master/undangan/tautan', (c) => {
  const { st, id } = undanganSatker(c);
  if (st.status !== 'aktif') throw new GagalError('Aktifkan satker terlebih dahulu.');
  const token = crypto.randomBytes(32).toString('base64url');
  diSatker(st, () => {
    const r = db.prepare(`UPDATE undangan SET hash_token = ?, kedaluwarsa = datetime('now','localtime', '+${MASA_UNDANGAN_JAM} hours') WHERE id = ? AND dipakai IS NULL`).run(hashToken(token), id);
    if (!r.changes) throw new GagalError('Undangan tidak ditemukan atau sudah dipakai.', 404);
    catat(AKTOR, 'Buat ulang tautan undangan', `#${id}`);
  });
  catatPemilik('Tautan undangan baru (Master Admin)', `${st.kode} – undangan #${id}`);
  const asal = process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : `https://${c.req.header('host')}`;
  return c.json({ tautanUndangan: `${asal}/?undangan=${st.kode}.${token}`, berlakuJam: MASA_UNDANGAN_JAM });
});

apiMaster.patch('/master/pengguna/:id', async (c) => {
  const b = isi(c);
  const st = cariSatkerId(Number(b.satkerId));
  if (!st) throw new GagalError('Sertakan satkerId pengguna.', 400);
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) throw new GagalError('ID tidak valid.');
  const sandiBaru = b.resetPassword === true ? sandiSementara() : null;
  const hash = sandiBaru ? await hashSandi(sandiBaru) : null;
  const hasil = diSatker(st, () => {
    const u = db.prepare('SELECT id, username, nama, peran, status FROM pengguna WHERE id = ?').get(id) as { id: number; username: string; nama: string; peran: string; status: string } | undefined;
    if (!u) throw new GagalError('Pengguna tidak ditemukan.', 404);
    const peran = b.peran !== undefined && PERAN.includes(String(b.peran)) ? String(b.peran) : u.peran;
    const status = b.aktif === undefined ? u.status : b.aktif ? 'aktif' : 'menunggu';
    const nama = b.nama === undefined ? u.nama : teks(b.nama, 100) || u.nama;
    if ((peran !== 'admin' || status !== 'aktif') && u.peran === 'admin') {
      const sisa = (db.prepare("SELECT COUNT(*) n FROM pengguna WHERE peran = 'admin' AND status = 'aktif' AND id <> ?").get(id) as { n: number }).n;
      if (!sisa) throw new GagalError('Harus ada minimal satu admin aktif di satker ini.');
    }
    db.prepare('UPDATE pengguna SET nama = ?, peran = ?, status = ? WHERE id = ?').run(nama, peran, status, id);
    if (hash) db.prepare('UPDATE pengguna SET password_hash = ? WHERE id = ?').run(hash, id);
    if (hash || peran !== u.peran || status !== 'aktif') cabutSemuaSesi(id);
    catat(AKTOR, 'Ubah pengguna', `${u.username}${hash ? ' (kata sandi direset)' : ''}${peran !== u.peran ? ` (peran: ${u.peran} → ${peran})` : ''}${status !== u.status ? ` (${status})` : ''}`);
    return u;
  });
  catatPemilik('Ubah pengguna (Master Admin)', `${st.kode} – ${hasil.username}`);
  return c.json({ ok: true, passwordSementara: sandiBaru });
});

/** Hapus akun permanen dari satker. Data kerja (kegiatan, penugasan, riwayat) tetap ada;
 *  username dilepas sehingga bisa dipakai lagi. Master Admin wajib mengirim username sebagai konfirmasi. */
apiMaster.post('/master/pengguna/:id/hapus', (c) => {
  const b = isi(c);
  const st = cariSatkerId(Number(b.satkerId));
  if (!st) throw new GagalError('Sertakan satkerId pengguna.', 400);
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) throw new GagalError('ID tidak valid.');
  const u = diSatker(st, () => {
    const u = db.prepare('SELECT id, username, nama FROM pengguna WHERE id = ?').get(id) as { id: number; username: string; nama: string } | undefined;
    if (!u) throw new GagalError('Pengguna tidak ditemukan.', 404);
    if (String(b.konfirmasi ?? '').trim().toLowerCase() !== u.username.toLowerCase()) throw new GagalError('Konfirmasi username tidak cocok.');
    cabutSemuaSesi(id);
    db.prepare('DELETE FROM pengguna WHERE id = ?').run(id);
    lepasUsername(u.username);
    catat(AKTOR, 'Hapus pengguna', u.username);
    return u;
  });
  catatPemilik('Hapus pengguna (Master Admin)', `${st.kode} – ${u.username}`);
  return c.json({ ok: true });
});

/* ---------- Riwayat ---------- */
apiMaster.get('/master/riwayat', (c) => {
  const satkerId = Number(c.req.query('satker'));
  const batas = Math.min(200, Math.max(1, Number(c.req.query('batas')) || 50));
  const st = Number.isInteger(satkerId) && satkerId > 0 ? cariSatkerId(satkerId) : undefined;
  if (st) {
    const rows = diSatker(st, () => db.prepare('SELECT id, waktu, pengguna, aksi, detail FROM riwayat ORDER BY id DESC LIMIT ?').all(batas) as
      { id: number; waktu: string; pengguna: string | null; aksi: string; detail: string | null }[]);
    return c.json(rows.map((r) => ({ id: r.id, waktu: r.waktu, username: r.pengguna, aksi: r.aksi, objek: r.detail, satkerKode: st.kode, satkerNama: st.nama })));
  }
  const rows = master.prepare(`SELECT l.id, l.waktu, l.username, l.ip, l.hasil, s.kode, s.nama FROM log_masuk l LEFT JOIN satker s ON s.id = l.satker_id ORDER BY l.id DESC LIMIT ?`).all(batas) as
    { id: number; waktu: string; username: string; ip: string; hasil: string; kode: string | null; nama: string | null }[];
  return c.json(rows.map((r) => ({ id: r.id, waktu: r.waktu, username: r.username, aksi: `Masuk: ${r.hasil}`, objek: null, ip: r.ip, satkerKode: r.kode, satkerNama: r.nama })));
});

/* ---------- Catatan masuk (semua satker atau satu satker) ---------- */
apiMaster.get('/master/log-masuk', (c) => {
  const satkerId = Number(c.req.query('satker'));
  const batas = Math.min(300, Math.max(1, Number(c.req.query('batas')) || 150));
  const filter = Number.isInteger(satkerId) && satkerId > 0;
  const rows = master.prepare(`SELECT l.id, l.waktu, l.username, l.ip, l.user_agent, l.hasil, s.kode, s.nama FROM log_masuk l LEFT JOIN satker s ON s.id = l.satker_id
    ${filter ? 'WHERE l.satker_id = ?' : ''} ORDER BY l.id DESC LIMIT ?`).all(...(filter ? [satkerId, batas] : [batas])) as
    { id: number; waktu: string; username: string; ip: string | null; user_agent: string | null; hasil: string; kode: string | null; nama: string | null }[];
  return c.json(rows.map((r) => ({ id: r.id, waktu: r.waktu, username: r.username, ip: r.ip, perangkat: r.user_agent, hasil: r.hasil,
    berhasil: r.hasil.startsWith('berhasil'), satkerKode: r.kode, satkerNama: r.nama })));
});

/* ---------- Sesi aktif semua pengguna ---------- */
apiMaster.get('/master/sesi', (c) => {
  const satkerId = Number(c.req.query('satker'));
  const filter = Number.isInteger(satkerId) && satkerId > 0;
  const rows = master.prepare(`SELECT s.id, s.satker_id, s.pengguna_id, s.dibuat, s.terakhir_aktif, s.ip, s.user_agent, s.lewat, a.username, t.kode, t.nama AS satker_nama
    FROM sesi s LEFT JOIN akun a ON a.satker_id = s.satker_id AND a.pengguna_id = s.pengguna_id LEFT JOIN satker t ON t.id = s.satker_id
    WHERE ${SESI_BERLAKU} ${filter ? 'AND s.satker_id = ?' : ''} ORDER BY s.terakhir_aktif DESC LIMIT 300`).all(...batasSesi(), ...(filter ? [satkerId] : [])) as
    { id: string; satker_id: number; pengguna_id: number; dibuat: number; terakhir_aktif: number; ip: string | null; user_agent: string | null; lewat: string | null; username: string | null; kode: string; satker_nama: string }[];
  return c.json(rows.map((r) => ({
    id: r.id, username: r.username ?? `#${r.pengguna_id}`, satkerKode: r.kode, satkerNama: r.satker_nama, ip: r.ip, perangkat: r.user_agent,
    dibuat: new Date(r.dibuat).toISOString(), terakhirAktif: new Date(r.terakhir_aktif).toISOString(), lewatMasterAdmin: Boolean(r.lewat),
  })));
});
apiMaster.post('/master/sesi/cabut', (c) => {
  const b = isi(c);
  if (b.semuaSatker !== undefined) {
    const st = cariSatkerId(Number(b.semuaSatker));
    if (!st) throw new GagalError('Satker tidak ditemukan.', 404);
    cabutSesiSatker(st.id);
    catatPemilik('Keluarkan semua sesi (Master Admin)', `${st.kode} – ${st.nama}`);
    return c.json({ ok: true });
  }
  const id = teks(b.id, 64);
  const s = master.prepare("SELECT satker_id FROM sesi WHERE id = ? AND jenis = 'satker'").get(id) as { satker_id: number } | undefined;
  if (!s) throw new GagalError('Sesi tidak ditemukan.', 404);
  cabutSesi(id);
  catatPemilik('Akhiri sesi (Master Admin)', `satker #${s.satker_id}`);
  return c.json({ ok: true });
});

/* ---------- Integrasi Auto POK: SATU sambungan untuk semua satker ---------- */
apiMaster.get('/master/integrasi-pok', async (c) => c.json(await statusSemuaSatker()));
apiMaster.post('/master/integrasi-pok', async (c) => {
  const b = isi(c);
  const info = await simpanSambungan({ url: b.url, kunci: b.kunci }, AKTOR);
  catatPemilik('Hubungkan Auto POK (Master Admin)', `${String(b.url ?? '').slice(0, 120)} (izin ${info.izin})`);
  return c.json({ ok: true, izin: info.izin });
});
apiMaster.post('/master/integrasi-pok/putus', (c) => {
  hapusSambungan();
  catatPemilik('Putuskan Auto POK (Master Admin)');
  return c.json({ ok: true });
});

/* ---------- SSO: masuk sebagai satu akun nyata di satker ---------- */
const tokenSso = new Map<string, { nama: string; satkerId: number; penggunaId: number; kedaluwarsa: number }>();
setInterval(() => { const t = Date.now(); for (const [k, v] of tokenSso) if (v.kedaluwarsa < t) tokenSso.delete(k); }, 30e3).unref();

apiMaster.post('/master/sso', (c) => {
  const b = isi(c);
  const st = cariSatkerId(Number(b.satkerId));
  if (!st) throw new GagalError('Pilih satker yang akan dibuka.', 400);
  if (st.status !== 'aktif') throw new GagalError('Satker ini sedang nonaktif. Aktifkan dulu untuk membukanya.', 409);
  const target = diSatker(st, () => {
    const id = Number(b.penggunaId);
    if (Number.isInteger(id) && id > 0) {
      const u = db.prepare("SELECT id, username, nama FROM pengguna WHERE id = ? AND status = 'aktif'").get(id) as { id: number; username: string; nama: string } | undefined;
      if (!u) throw new GagalError('Akun tidak ditemukan atau belum aktif.', 404);
      return u;
    }
    const u = db.prepare("SELECT id, username, nama FROM pengguna WHERE status = 'aktif' ORDER BY peran = 'admin' DESC, id LIMIT 1").get() as { id: number; username: string; nama: string } | undefined;
    if (!u) throw new GagalError('Satker ini belum punya akun aktif. Undang admin satker terlebih dahulu.', 409);
    return u;
  });
  const token = crypto.randomBytes(32).toString('base64url');
  tokenSso.set(sha(token), { nama: teks(b.nama, 80) || 'Master', satkerId: st.id, penggunaId: target.id, kedaluwarsa: Date.now() + 60e3 });
  const asal = process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : `https://${c.req.header('host')}`;
  return c.json({ url: `${asal}/api/sso/${token}`, berlakuDetik: 60, akun: { username: target.username, nama: target.nama } });
});

/** Dibuka browser pengelola. Token sekali pakai → sesi akun yang dipilih (ditandai "lewat Master Admin") → beranda. */
apiMaster.get('/sso/:token', async (c) => {
  const kunci = sha(c.req.param('token') ?? '');
  const t = tokenSso.get(kunci);
  tokenSso.delete(kunci);
  if (!t || t.kedaluwarsa < Date.now()) return c.html('<p style="font-family:sans-serif;padding:2rem">Tautan masuk sudah kedaluwarsa. Buka lagi dari Master Admin.</p>', 410);
  const st = cariSatkerId(t.satkerId);
  if (!st || st.status !== 'aktif') return c.html('<p style="font-family:sans-serif;padding:2rem">Satker tidak tersedia.</p>', 404);
  const ok = diSatker(st, () => {
    const u = db.prepare("SELECT id, username, nama FROM pengguna WHERE id = ? AND status = 'aktif'").get(t.penggunaId) as { id: number; username: string; nama: string } | undefined;
    if (!u) return false;
    buatSesi(c, u.id, t.nama);
    catat(`${u.nama} (via Master Admin)`, 'Masuk lewat Master Admin', `oleh ${t.nama}`);
    master.prepare('INSERT INTO log_masuk (satker_id, username, ip, user_agent, hasil) VALUES (?, ?, ?, ?, ?)')
      .run(st.id, u.username, null, 'Master Admin', `berhasil (via Master Admin: ${t.nama})`);
    return true;
  });
  if (!ok) return c.html('<p style="font-family:sans-serif;padding:2rem">Akun tidak lagi aktif.</p>', 404);
  c.header('Cache-Control', 'no-store');
  return c.redirect('/', 303);
});
