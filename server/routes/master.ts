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
 * Login sekali klik (SSO): POST /api/master/sso → token sekali pakai 60 detik → browser membuka
 * GET /api/sso/<token> → masuk sebagai akun Master (pemilik), opsional langsung ke satker tertentu.
 *
 * Pengguna baru dibuat lewat UNDANGAN (cara resmi Seemitra): Master Admin menerima tautan undangan
 * untuk diberikan ke orangnya, yang lalu membuat kata sandinya sendiri.
 */
import { Hono, type Context } from 'hono';
import crypto from 'node:crypto';
import { db, master, catat, diSatker, cariSatker, cariSatkerId, usernameTerpakai, POLA_KODE_SATKER, type Satker } from '../db.ts';
import { buatSesi, cabutSemuaSesi, cabutSesiSatker, hashSandi } from '../auth.ts';
import { hashToken, MASA_UNDANGAN_JAM } from './sistem.ts';
import { GagalError } from '../util.ts';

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
  return { pengguna: n("SELECT COUNT(*) n FROM pengguna WHERE status = 'aktif'"), mitra: n('SELECT COUNT(*) n FROM mitra'), kegiatan: n('SELECT COUNT(*) n FROM kegiatan') };
});

/* ---------- Info aplikasi ---------- */
apiMaster.get('/master/info', (c) => {
  const satker = master.prepare('SELECT id, kode, nama, status FROM satker').all() as Satker[];
  const pengguna = satker.reduce((p, s) => p + hitung(s).pengguna, 0);
  const terakhir = (master.prepare("SELECT MAX(waktu) w FROM log_masuk WHERE hasil LIKE 'berhasil%'").get() as { w: string | null }).w;
  return c.json({
    aplikasi: 'seemitra-lite', nama: 'Seemitra Lite', protokol: 1,
    keterangan: 'Administrasi kegiatan mitra statistik: penugasan, honor, SBML, SPK & BAST',
    peran: [
      { kode: 'admin', nama: 'Admin satker', keterangan: 'Semua akses di satkernya + kelola pengguna' },
      { kode: 'operator', nama: 'Operator', keterangan: 'Mengelola mitra, kegiatan, dan penugasan' },
      { kode: 'pengamat', nama: 'Pengamat', keterangan: 'Hanya melihat' },
    ],
    jumlahSatker: satker.length, jumlahSatkerAktif: satker.filter((s) => s.status === 'aktif').length, jumlahPengguna: pengguna, aktivitasTerakhir: terakhir,
    kolomSatker: { kode: 'Kode satker (4 angka BPS, mis. 1220)' },
    caraBuatPengguna: 'undangan',
  });
});

/* ---------- Satker ---------- */
apiMaster.get('/master/satker', (c) => {
  const daftar = master.prepare('SELECT id, kode, nama, status, dibuat FROM satker ORDER BY kode').all() as (Satker & { dibuat: string })[];
  return c.json(daftar.map((s) => {
    const n = hitung(s);
    const terakhir = (master.prepare("SELECT MAX(waktu) w FROM log_masuk WHERE satker_id = ? AND hasil LIKE 'berhasil%'").get(s.id) as { w: string | null }).w;
    return { id: s.id, kode: s.kode, kodeBps: s.kode, nama: s.nama, aktif: s.status === 'aktif', dibuatPada: s.dibuat, jumlahPengguna: n.pengguna,
      ringkas: `${n.mitra} mitra · ${n.kegiatan} kegiatan`, aktivitasTerakhir: terakhir };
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

/* ---------- SSO ---------- */
const tokenSso = new Map<string, { nama: string; satkerId: number | null; kedaluwarsa: number }>();
setInterval(() => { const t = Date.now(); for (const [k, v] of tokenSso) if (v.kedaluwarsa < t) tokenSso.delete(k); }, 30e3).unref();

apiMaster.post('/master/sso', (c) => {
  const b = isi(c);
  const satkerId = b.satkerId === null || b.satkerId === undefined ? null : Number(b.satkerId);
  if (satkerId !== null && !cariSatkerId(satkerId)) throw new GagalError('Satker tidak ditemukan.', 404);
  const token = crypto.randomBytes(32).toString('base64url');
  tokenSso.set(sha(token), { nama: teks(b.nama, 80) || 'Master', satkerId, kedaluwarsa: Date.now() + 60e3 });
  const asal = process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : `https://${c.req.header('host')}`;
  return c.json({ url: `${asal}/api/sso/${token}`, berlakuDetik: 60 });
});

/** Dibuka browser master. Token sekali pakai → sesi Master (pemilik) → beranda. */
apiMaster.get('/sso/:token', async (c) => {
  const kunci = sha(c.req.param('token') ?? '');
  const t = tokenSso.get(kunci);
  tokenSso.delete(kunci);
  if (!t || t.kedaluwarsa < Date.now()) return c.html('<p style="font-family:sans-serif;padding:2rem">Tautan masuk sudah kedaluwarsa. Buka lagi dari Master Admin.</p>', 410);
  let p = master.prepare('SELECT id, nama FROM pemilik ORDER BY id LIMIT 1').get() as { id: number; nama: string } | undefined;
  if (!p) {
    // belum ada akun Master: dibuat otomatis (kata sandi acak — masuk selalu lewat Master Admin)
    master.prepare('INSERT INTO pemilik (username, nama, password_hash) VALUES (?, ?, ?)').run('master', t.nama, await hashSandi(crypto.randomBytes(24).toString('base64url')));
    p = master.prepare('SELECT id, nama FROM pemilik ORDER BY id LIMIT 1').get() as { id: number; nama: string };
  }
  buatSesi(c, p.id, 'pemilik');
  const st = t.satkerId ? cariSatkerId(t.satkerId) : undefined;
  if (st) {
    const sesi = master.prepare("SELECT id FROM sesi WHERE jenis = 'pemilik' AND pengguna_id = ? ORDER BY dibuat DESC LIMIT 1").get(p.id) as { id: string } | undefined;
    if (sesi) master.prepare('UPDATE sesi SET satker_id = ? WHERE id = ?').run(st.id, sesi.id);
    diSatker(st, () => catat(`${p!.nama} (Master)`, 'Master masuk ke satker ini (dari Master Admin)'));
  }
  master.prepare('INSERT INTO riwayat_pemilik (pemilik, aksi, detail) VALUES (?, ?, ?)').run(p.nama, 'Masuk lewat Master Admin', st ? `${st.kode} – ${st.nama}` : null);
  c.header('Cache-Control', 'no-store');
  return c.redirect('/', 303);
});
