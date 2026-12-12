/**
 * DATA UTAMA: Mitra, Kegiatan, dan Penugasan (alokasi mitra ke kegiatan).
 */
import { Hono, type Context } from 'hono';
import crypto from 'node:crypto';
import { db, catat, transaksi, ambilPengaturan, simpanCadanganKeFile, satkerAktif } from '../db.ts';
import { wajibAdmin, type Env } from '../auth.ts';
import { akhirBulan, GagalError, geserBulan, isiNomor, labelBulan, samarkan, tersamar } from '../util.ts';
import { bacaExcel, buatExcel } from '../excel.ts';
import { jadwalkanSinkron } from './pok.ts';

export const data = new Hono<Env>();
// setiap perubahan kegiatan/penugasan → pemakaian honor dilaporkan ke Auto POK (bila terhubung), digabung 20 detik
data.use('*', async (c, next) => {
  await next();
  if (c.req.method !== 'GET' && c.res.status < 400) jadwalkanSinkron();
});

const kosong = (v: unknown) => (v === undefined || v === '' ? null : v);
const teks = (v: unknown) => (v === undefined || v === null ? null : String(v).trim() || null);

/**
 * SBML (batas honor mitra per bulan) — berbeda untuk setiap PERAN dan dicek PER BULAN KEGIATAN
 * (bulan honor). Contoh: honor PPL seorang mitra di bulan Maret dibandingkan dengan SBML PPL tahun itu.
 */
export function sbmlTahun(tahun: number): Record<string, number> {
  const rows = db.prepare('SELECT peran, nominal FROM sbml WHERE tahun = ?').all(tahun) as { peran: string; nominal: number }[];
  return Object.fromEntries(rows.map((r) => [r.peran, r.nominal]));
}
export const sbmlBulan = (bulan: string) => sbmlTahun(Number(bulan.slice(0, 4)));

/** Honor setiap mitra pada satu bulan, dirinci per peran: Map<mitra_id, { PPL: 1200000, PML: … }> */
export function honorPeranBulan(bulan: string): Map<number, Record<string, number>> {
  const rows = db
    .prepare(
      `SELECT p.mitra_id, p.peran, SUM(p.volume * p.tarif) AS total
       FROM penugasan p JOIN kegiatan k ON k.id = p.kegiatan_id
       WHERE k.dihapus IS NULL AND k.bulan_kegiatan = ? GROUP BY p.mitra_id, p.peran`,
    )
    .all(bulan) as { mitra_id: number; peran: string; total: number }[];
  const peta = new Map<number, Record<string, number>>();
  for (const r of rows) peta.set(r.mitra_id, { ...(peta.get(r.mitra_id) ?? {}), [r.peran]: r.total });
  return peta;
}

/** Daftar mitra yang melebihi SBML pada bulan tsb (minimal satu peran). */
export function mitraLewatSbml(bulan: string) {
  const batas = sbmlBulan(bulan);
  const hasil: { mitra_id: number; peran: string; honor: number; batas: number }[] = [];
  for (const [id, per] of honorPeranBulan(bulan)) {
    for (const [peran, honor] of Object.entries(per)) if (batas[peran] && honor > batas[peran]) hasil.push({ mitra_id: id, peran, honor, batas: batas[peran] });
  }
  return hasil;
}

/* =============================== MITRA =============================== */
const KOLOM_MITRA = [
  'sobat_id', 'nama', 'nik', 'jenis_kelamin', 'pekerjaan', 'alamat', 'kecamatan', 'desa',
  'no_hp', 'email', 'bank', 'no_rekening', 'status', 'catatan',
] as const;

function nilaiMitra(b: Record<string, unknown>) {
  const nama = teks(b.nama);
  if (!nama) throw new GagalError('Nama mitra wajib diisi.');
  const v: Record<string, unknown> = {};
  for (const k of KOLOM_MITRA) v[k] = teks(b[k]);
  v.nama = nama;
  v.status = v.status === 'nonaktif' ? 'nonaktif' : 'aktif';
  return v;
}

data.get('/mitra', (c) => {
  const terhapus = c.req.query('terhapus') === '1';
  const bulan = new Date().toISOString().slice(0, 7);
  const rows = db
    .prepare(
      `SELECT m.*,
        (SELECT COUNT(DISTINCT p.kegiatan_id) FROM penugasan p JOIN kegiatan k ON k.id=p.kegiatan_id
           WHERE p.mitra_id = m.id AND k.dihapus IS NULL) AS jumlah_kegiatan,
        (SELECT MAX(k.bulan_kegiatan) FROM penugasan p JOIN kegiatan k ON k.id=p.kegiatan_id
           WHERE p.mitra_id = m.id AND k.dihapus IS NULL) AS terakhir_bertugas,
        (SELECT COALESCE(SUM(p.volume*p.tarif),0) FROM penugasan p JOIN kegiatan k ON k.id=p.kegiatan_id
           WHERE p.mitra_id = m.id AND k.dihapus IS NULL AND k.bulan_kegiatan = ?) AS honor_bulan_ini
       FROM mitra m WHERE ${terhapus ? 'm.dihapus IS NOT NULL' : 'm.dihapus IS NULL'}
       ORDER BY m.nama COLLATE NOCASE`,
    )
    .all(bulan) as Record<string, unknown>[];
  const batas = sbmlBulan(bulan);
  const per = honorPeranBulan(bulan);
  return c.json(rows.map((m) => {
    const h = per.get(Number(m.id)) ?? {};
    const rasio = Math.max(0, ...Object.entries(h).map(([p, v]) => (batas[p] ? v / batas[p] : 0)));
    return { ...samarkanMitra(m), rasio_sbml: Object.keys(batas).length ? rasio : null };
  }));
});

/** Data sensitif (NIK & rekening) selalu ditampilkan tersamar; nilai penuh lewat /mitra/:id/sensitif */
const KOLOM_SENSITIF = ['nik', 'no_rekening'] as const;
export function samarkanMitra<T extends Record<string, unknown>>(m: T): T {
  const hasil: Record<string, unknown> = { ...m };
  for (const k of KOLOM_SENSITIF) if (k in hasil) hasil[k] = samarkan(hasil[k]);
  return hasil as T;
}

/** Melihat NIK & nomor rekening lengkap — setiap akses dicatat di riwayat. */
data.get('/mitra/:id/sensitif', (c) => {
  const id = Number(c.req.param('id'));
  const m = db.prepare('SELECT nama, nik, no_rekening FROM mitra WHERE id = ?').get(id) as { nama: string; nik: string | null; no_rekening: string | null } | undefined;
  if (!m) throw new GagalError('Mitra tidak ditemukan.', 404);
  catat(c.get('pengguna').nama, 'Lihat data sensitif', m.nama);
  return c.json({ nik: m.nik, no_rekening: m.no_rekening });
});

data.get('/mitra/:id', (c) => {
  const id = Number(c.req.param('id'));
  const asli = db.prepare('SELECT * FROM mitra WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!asli) throw new GagalError('Mitra tidak ditemukan.', 404);
  const mitra = samarkanMitra(asli);
  const tugas = db
    .prepare(
      `SELECT p.*, k.nama AS kegiatan, k.bulan_honor, k.bulan_kegiatan, k.satuan, k.tanggal_mulai, k.tanggal_selesai, (p.volume*p.tarif) AS honor
       FROM penugasan p JOIN kegiatan k ON k.id = p.kegiatan_id
       WHERE p.mitra_id = ? AND k.dihapus IS NULL ORDER BY k.bulan_kegiatan DESC, k.tanggal_mulai DESC`,
    )
    .all(id);
  const tahun = [...new Set((tugas as { bulan_kegiatan: string }[]).map((t) => Number(t.bulan_kegiatan.slice(0, 4))))];
  return c.json({ mitra, tugas, sbml: Object.fromEntries(tahun.map((t) => [t, sbmlTahun(t)])), ambang: ambilPengaturan().ambang_sbml });
});

data.post('/mitra', async (c) => {
  const v = nilaiMitra(await c.req.json());
  for (const k of KOLOM_SENSITIF) if (tersamar(v[k])) v[k] = null;
  const r = db
    .prepare(`INSERT INTO mitra (${KOLOM_MITRA.join(',')}) VALUES (${KOLOM_MITRA.map(() => '?').join(',')})`)
    .run(...KOLOM_MITRA.map((k) => v[k] as string | null));
  catat(c.get('pengguna').nama, 'Tambah mitra', String(v.nama));
  return c.json({ id: Number(r.lastInsertRowid) });
});

data.put('/mitra/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const v = nilaiMitra(await c.req.json());
  // isian yang masih tersamar (tidak diubah pengguna) → pertahankan nilai lama
  const lama = db.prepare('SELECT nik, no_rekening FROM mitra WHERE id = ?').get(id) as Record<string, string | null> | undefined;
  if (!lama) throw new GagalError('Mitra tidak ditemukan.', 404);
  for (const k of KOLOM_SENSITIF) if (tersamar(v[k])) v[k] = lama[k];
  db.prepare(`UPDATE mitra SET ${KOLOM_MITRA.map((k) => `${k} = ?`).join(', ')}, diubah = datetime('now','localtime') WHERE id = ?`).run(
    ...KOLOM_MITRA.map((k) => v[k] as string | null),
    id,
  );
  catat(c.get('pengguna').nama, 'Ubah mitra', String(v.nama));
  return c.json({ ok: true });
});

data.delete('/mitra/:id', (c) => {
  const id = Number(c.req.param('id'));
  db.prepare("UPDATE mitra SET dihapus = datetime('now','localtime') WHERE id = ?").run(id);
  const m = db.prepare('SELECT nama FROM mitra WHERE id = ?').get(id) as { nama: string } | undefined;
  catat(c.get('pengguna').nama, 'Hapus mitra', m?.nama);
  return c.json({ ok: true });
});
data.post('/mitra/:id/pulihkan', (c) => {
  const id = Number(c.req.param('id'));
  db.prepare('UPDATE mitra SET dihapus = NULL WHERE id = ?').run(id);
  catat(c.get('pengguna').nama, 'Pulihkan mitra', String(id));
  return c.json({ ok: true });
});

const PETA_IMPOR_MITRA: Record<string, string[]> = {
  nama: ['nama', 'nama mitra', 'nama lengkap'],
  sobat_id: ['sobat id', 'id sobat', 'sobat', 'id mitra'],
  nik: ['nik', 'no ktp', 'nomor induk kependudukan'],
  jenis_kelamin: ['jenis kelamin', 'jk', 'l/p'],
  pekerjaan: ['pekerjaan'],
  alamat: ['alamat', 'alamat lengkap', 'alamat detail'],
  kecamatan: ['kecamatan', 'kec', 'alamat kecamatan'],
  desa: ['desa', 'desa/kelurahan', 'kelurahan', 'alamat desa/kel', 'alamat desa'],
  no_hp: ['no hp', 'nomor hp', 'hp', 'no telp', 'telepon', 'no whatsapp'],
  email: ['email', 'e-mail'],
  bank: ['bank', 'nama bank'],
  no_rekening: ['no rekening', 'nomor rekening', 'rekening'],
  status: ['status'],
  catatan: ['catatan', 'keterangan'],
};
const JUDUL_IMPOR_MITRA = [
  'Nama', 'SOBAT ID', 'NIK', 'Jenis Kelamin', 'Pekerjaan', 'Alamat', 'Kecamatan', 'Desa',
  'No HP', 'Email', 'Bank', 'No Rekening', 'Status', 'Catatan',
];

data.get('/mitra-impor/contoh', async (c) => {
  const kunci = ['nama', 'sobat_id', 'nik', 'jenis_kelamin', 'pekerjaan', 'alamat', 'kecamatan', 'desa', 'no_hp', 'email', 'bank', 'no_rekening', 'status', 'catatan'];
  const buf = await buatExcel(
    'Mitra',
    JUDUL_IMPOR_MITRA.map((j, i) => ({ judul: j, kunci: kunci[i], lebar: i === 0 || i === 5 ? 28 : 16 })),
    [{ nama: 'Contoh Nama Mitra', sobat_id: '127800001', jenis_kelamin: 'Perempuan', pekerjaan: 'Wiraswasta', alamat: 'Jl. Contoh No. 1', kecamatan: 'Padang Bolak', desa: 'Sigama', no_hp: '081234567890', status: 'aktif' }],
  );
  return unduh(c, buf, 'Contoh Impor Mitra.xlsx');
});

data.post('/mitra-impor', async (c) => {
  const body = await c.req.parseBody();
  const file = body.file as File | undefined;
  if (!file || typeof file === 'string') throw new GagalError('Pilih file Excel (.xlsx) atau CSV terlebih dahulu.');
  const rows = await bacaExcel(await file.arrayBuffer(), PETA_IMPOR_MITRA, file.name);
  if (!rows.length) throw new GagalError('Tidak ada data yang terbaca. Pastikan salah satu dari 10 baris pertama berisi judul kolom, minimal kolom "Nama".');
  if (!('nama' in rows[0])) throw new GagalError('Kolom "Nama" tidak ditemukan di file Excel.');
  // pratinjau: jalankan impor di dalam transaksi lalu dibatalkan (ROLLBACK) → hasilnya persis sama dengan impor sungguhan
  const pratinjau = String(body.pratinjau ?? '') === '1';
  let baru = 0, diperbarui = 0, tetap = 0, dilewati = 0;
  const rincian: { baris: number; aksi: 'baru' | 'ubah' | 'lewati'; nama: string; sobat_id: string | null; perubahan?: { kolom: string; lama: string | null; baru: string | null }[]; kecamatan?: string | null; no_hp?: string | null; catatan?: string }[] = [];
  const sobatDiFile = new Map<string, number>();
  const BATAL = Symbol('pratinjau');
  const tampil = (k: string, v: unknown) => ((KOLOM_SENSITIF as readonly string[]).includes(k) ? samarkan(v) : (v == null || v === '' ? null : String(v)));
  try {
    transaksi(() => {
      rows.forEach((r, i) => {
        const baris = i + 2;
        if (!r.nama) { dilewati++; rincian.push({ baris, aksi: 'lewati', nama: '', sobat_id: r.sobat_id || null, catatan: 'Nama kosong' }); return; }
        // file ekspor operator berisi NIK/rekening tersamar → jangan timpa nilai asli
        for (const k of KOLOM_SENSITIF) if (tersamar(r[k])) delete r[k];
        // ekspor SOBAT: "(070) STABAT" → "STABAT"; desa yang hanya berisi kode "(004)" diabaikan
        for (const k of ['kecamatan', 'desa'] as const) if (r[k]) r[k] = r[k].replace(/^\(\d+\)\s*/, '').trim();
        const jk = (r.jenis_kelamin || '').toLowerCase();
        r.jenis_kelamin = jk.startsWith('l') ? 'Laki-laki' : jk.startsWith('p') ? 'Perempuan' : r.jenis_kelamin;
        r.status = (r.status || '').toLowerCase().includes('non') ? 'nonaktif' : 'aktif';
        const v = nilaiMitra(r);
        const ganda = r.sobat_id ? sobatDiFile.get(r.sobat_id) : undefined;
        if (r.sobat_id) sobatDiFile.set(r.sobat_id, baris);
        const catatan = ganda ? `SOBAT ID sama dengan baris ${ganda} di file ini — baris ini yang dipakai` : undefined;
        // Cocokkan dengan SOBAT ID, lalu NIK. Nama hanya dipakai bila baris TIDAK punya SOBAT ID/NIK dan mitra
        // yang ada juga belum punya SOBAT ID — nama sama (mis. "Sri Wahyuni") sering milik orang yang berbeda.
        const ada = ((r.sobat_id && db.prepare('SELECT id FROM mitra WHERE sobat_id = ? AND dihapus IS NULL').get(r.sobat_id)) ||
          (r.nik && db.prepare('SELECT id FROM mitra WHERE nik = ? AND dihapus IS NULL').get(r.nik)) ||
          (!r.sobat_id && !r.nik && db.prepare("SELECT id FROM mitra WHERE nama = ? COLLATE NOCASE AND dihapus IS NULL AND COALESCE(sobat_id, '') = '' ORDER BY id LIMIT 1").get(r.nama))) as { id: number } | undefined;
        if (ada) {
          const lama = db.prepare('SELECT * FROM mitra WHERE id = ?').get(ada.id) as Record<string, unknown>;
          const kolomIsi = KOLOM_MITRA.filter((k) => r[k] !== undefined && r[k] !== '');
          const berubah = kolomIsi.filter((k) => String(lama[k] ?? '') !== String(v[k] ?? ''));
          if (!berubah.length) { tetap++; return; }
          db.prepare(`UPDATE mitra SET ${berubah.map((k) => `${k} = ?`).join(', ')}, diubah = datetime('now','localtime') WHERE id = ?`).run(
            ...berubah.map((k) => v[k] as string | null), ada.id);
          diperbarui++;
          rincian.push({ baris, aksi: 'ubah', nama: String(v.nama), sobat_id: (v.sobat_id as string) ?? null, catatan,
            perubahan: berubah.map((k) => ({ kolom: k, lama: tampil(k, lama[k]), baru: tampil(k, v[k]) })) });
        } else {
          db.prepare(`INSERT INTO mitra (${KOLOM_MITRA.join(',')}) VALUES (${KOLOM_MITRA.map(() => '?').join(',')})`).run(
            ...KOLOM_MITRA.map((k) => v[k] as string | null));
          baru++;
          rincian.push({ baris, aksi: 'baru', nama: String(v.nama), sobat_id: (v.sobat_id as string) ?? null, kecamatan: (v.kecamatan as string) ?? null, no_hp: (v.no_hp as string) ?? null, catatan });
        }
      });
      if (pratinjau) throw BATAL;
    });
  } catch (e) {
    if (e !== BATAL) throw e;
  }
  if (pratinjau) {
    catat(c.get('pengguna').nama, 'Pratinjau impor mitra', `${rows.length} baris: ${baru} baru, ${diperbarui} berubah, ${tetap} sama`);
    return c.json({ pratinjau: true, total: rows.length, baru, diperbarui, tetap, dilewati, rincian });
  }
  catat(c.get('pengguna').nama, 'Impor mitra', `${baru} baru, ${diperbarui} diperbarui, ${tetap} tidak berubah`);
  return c.json({ baru, diperbarui, tetap, dilewati });
});

data.get('/mitra-ekspor', async (c) => {
  const admin = c.get('pengguna').peran === 'admin';
  const semua = db.prepare('SELECT * FROM mitra WHERE dihapus IS NULL ORDER BY nama COLLATE NOCASE').all() as Record<string, unknown>[];
  // operator menerima NIK & rekening tersamar; admin menerima nilai penuh (untuk impor ulang)
  const rows = admin ? semua : semua.map(samarkanMitra);
  catat(c.get('pengguna').nama, 'Ekspor data mitra', `${rows.length} baris${admin ? '' : ' (NIK & rekening tersamar)'}`);
  const kunci = ['nama', 'sobat_id', 'nik', 'jenis_kelamin', 'pekerjaan', 'alamat', 'kecamatan', 'desa', 'no_hp', 'email', 'bank', 'no_rekening', 'status', 'catatan'];
  const buf = await buatExcel('Mitra', JUDUL_IMPOR_MITRA.map((j, i) => ({ judul: j, kunci: kunci[i], lebar: i === 0 || i === 5 ? 28 : 16 })), rows);
  return unduh(c, buf, `Daftar Mitra ${new Date().toISOString().slice(0, 10)}.xlsx`);
});

/* =============================== KEGIATAN =============================== */
const KOLOM_KEGIATAN = ['nama', 'singkatan', 'jenis', 'tanggal_mulai', 'tanggal_selesai', 'bulan_kegiatan', 'bulan_honor', 'satuan', 'mak', 'target_petugas', 'tarif', 'keterangan', 'pok_item', 'pok_info'] as const;

/** Rincian POK yang dipilih dari Auto POK: kunci tetap + salinan angka saat dipilih (hanya kolom yang dikenal) */
function nilaiPok(b: Record<string, unknown>) {
  const item = typeof b.pok_item === 'string' && b.pok_item.trim() ? b.pok_item.trim().slice(0, 400) : null;
  if (!item) return { pok_item: null, pok_info: null };
  const i = (b.pok_info ?? {}) as Record<string, unknown>;
  const angka = (v: unknown) => { const n = Number(v); return v === null || v === undefined || v === '' || !Number.isFinite(n) || n < 0 ? null : n; };
  const t = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : null);
  return {
    pok_item: item,
    pok_info: JSON.stringify({ mak: t(i.mak, 60), uraian: t(i.uraian, 300), volume: angka(i.volume), satuan: t(i.satuan, 40), harga: angka(i.harga), jumlah: angka(i.jumlah), versi: t(i.versi, 120), tahun: angka(i.tahun) }),
  };
}

/**
 * Aturan bulan:
 * - bulan_kegiatan = bulan dari TANGGAL SELESAI → dasar pengecekan SBML, SPK & BAST.
 * - bulan_honor    = BULAN PEMBAYARAN. Jika tidak diisi: bulan kegiatan + jeda (Pengaturan, bawaan n+1).
 */
function nilaiKegiatan(b: Record<string, unknown>) {
  const nama = teks(b.nama);
  if (!nama) throw new GagalError('Nama kegiatan wajib diisi.');
  const mulai = teks(b.tanggal_mulai), selesai = teks(b.tanggal_selesai);
  if (!mulai || !selesai) throw new GagalError('Tanggal mulai dan selesai wajib diisi.');
  if (selesai < mulai) throw new GagalError('Tanggal selesai tidak boleh sebelum tanggal mulai.');
  const bulanKegiatan = selesai.slice(0, 7);
  const bulan = teks(b.bulan_honor) ?? geserBulan(bulanKegiatan, ambilPengaturan().jeda_pembayaran);
  if (!/^\d{4}-\d{2}$/.test(bulan)) throw new GagalError('Bulan pembayaran tidak valid.');
  const tarif: Record<string, number> = {};
  for (const [k, v] of Object.entries((b.tarif as Record<string, unknown>) ?? {})) {
    const n = Number(v);
    if (k && n > 0) tarif[k] = n;
  }
  return {
    nama, singkatan: teks(b.singkatan), jenis: teks(b.jenis) ?? 'Survei', tanggal_mulai: mulai, tanggal_selesai: selesai,
    bulan_kegiatan: bulanKegiatan, bulan_honor: bulan, satuan: teks(b.satuan) ?? 'Dokumen', mak: teks(b.mak),
    target_petugas: kosong(b.target_petugas) === null ? null : Number(b.target_petugas),
    tarif: JSON.stringify(tarif), keterangan: teks(b.keterangan),
    ...nilaiPok(b),
  };
}

/** Membuat daftar kegiatan bulanan (satu baris per bulan) untuk kegiatan yang berulang sepanjang tahun. */
function jadwalBulanan(b: Record<string, unknown>) {
  const tahun = Number(b.tahun);
  const dari = Number(b.bulan_dari ?? 1), sampai = Number(b.bulan_sampai ?? 12);
  const hariMulai = Math.min(28, Math.max(1, Number(b.hari_mulai ?? 1)));
  const hariSelesai = Math.max(1, Number(b.hari_selesai ?? 31));
  const jeda = b.jeda_bayar === undefined || b.jeda_bayar === null || b.jeda_bayar === '' ? ambilPengaturan().jeda_pembayaran : Number(b.jeda_bayar);
  if (!(tahun >= 2000 && tahun <= 2100)) throw new GagalError('Tahun kegiatan bulanan tidak valid.');
  if (!(dari >= 1 && sampai <= 12 && dari <= sampai)) throw new GagalError('Rentang bulan tidak valid.');
  // selang: 1 = tiap bulan, 2 = dua bulanan, 3 = triwulanan, 6 = semesteran
  const selang = Number(b.selang ?? 1);
  if (![1, 2, 3, 6].includes(selang)) throw new GagalError('Selang kegiatan berulang tidak valid.');
  const hasil: { tanggal_mulai: string; tanggal_selesai: string; bulan_honor: string }[] = [];
  for (let m = dari; m <= sampai; m += selang) {
    const akhir = new Date(Date.UTC(tahun, m, 0)).getUTCDate();
    const bln = `${tahun}-${String(m).padStart(2, '0')}`;
    const mulai = `${bln}-${String(Math.min(hariMulai, akhir)).padStart(2, '0')}`;
    const selesai = `${bln}-${String(Math.min(Math.max(hariSelesai, hariMulai), akhir)).padStart(2, '0')}`;
    hasil.push({ tanggal_mulai: mulai, tanggal_selesai: selesai, bulan_honor: geserBulan(bln, jeda) });
  }
  return hasil;
}

const SQL_KEGIATAN = `
  SELECT k.*,
    (SELECT COUNT(DISTINCT p.mitra_id) FROM penugasan p WHERE p.kegiatan_id = k.id) AS jumlah_petugas,
    (SELECT COALESCE(SUM(p.volume*p.tarif),0) FROM penugasan p WHERE p.kegiatan_id = k.id) AS total_honor,
    (SELECT COALESCE(SUM(p.volume),0) FROM penugasan p WHERE p.kegiatan_id = k.id) AS total_volume
  FROM kegiatan k`;
const parsKegiatan = (k: Record<string, unknown>) => ({ ...k, tarif: JSON.parse(String(k.tarif || '{}')), pok_info: k.pok_info ? JSON.parse(String(k.pok_info)) : null });

data.get('/kegiatan', (c) => {
  const terhapus = c.req.query('terhapus') === '1';
  const rows = db
    .prepare(`${SQL_KEGIATAN} WHERE ${terhapus ? 'k.dihapus IS NOT NULL' : 'k.dihapus IS NULL'} ORDER BY k.tanggal_mulai DESC, k.id DESC`)
    .all() as Record<string, unknown>[];
  return c.json(rows.map(parsKegiatan));
});

data.get('/kegiatan/:id', (c) => {
  const id = Number(c.req.param('id'));
  const k = db.prepare(`${SQL_KEGIATAN} WHERE k.id = ?`).get(id) as Record<string, unknown> | undefined;
  if (!k) throw new GagalError('Kegiatan tidak ditemukan.', 404);
  const petugas = db
    .prepare(
      `SELECT p.*, (p.volume*p.tarif) AS honor, m.nama, m.sobat_id, m.kecamatan, m.desa, m.no_hp, m.dihapus AS mitra_dihapus
       FROM penugasan p JOIN mitra m ON m.id = p.mitra_id WHERE p.kegiatan_id = ? ORDER BY p.peran, m.nama COLLATE NOCASE`,
    )
    .all(id) as Record<string, unknown>[];
  const per = honorPeranBulan(String(k.bulan_kegiatan));
  const seri = k.seri_id
    ? db.prepare(
        `SELECT k.id, k.tanggal_mulai, k.tanggal_selesai, k.bulan_kegiatan, k.bulan_honor,
           (SELECT COUNT(DISTINCT mitra_id) FROM penugasan WHERE kegiatan_id = k.id) AS jumlah_petugas
         FROM kegiatan k WHERE k.seri_id = ? AND k.dihapus IS NULL ORDER BY k.tanggal_mulai`,
      ).all(Number(k.seri_id))
    : null;
  const terbit = db.prepare(`SELECT jenis, COUNT(DISTINCT mitra_id) n FROM dokumen_terbit WHERE kegiatan_id = ? GROUP BY jenis`).all(id) as { jenis: string; n: number }[];
  return c.json({
    kegiatan: { ...parsKegiatan(k), dokumen_terbit: Object.fromEntries(terbit.map((t) => [t.jenis, t.n])) },
    seri,
    petugas: petugas.map((p) => ({ ...p, honor_peran: per.get(Number(p.mitra_id)) ?? {} })),
    sbml: sbmlBulan(String(k.bulan_kegiatan)),
    ambang: ambilPengaturan().ambang_sbml,
  });
});

/** Daftar mitra aktif + total honor bulan tsb + jumlah kegiatan yang tanggalnya bentrok. */
data.get('/kegiatan/:id/kandidat', (c) => {
  const id = Number(c.req.param('id'));
  const k = db.prepare('SELECT * FROM kegiatan WHERE id = ?').get(id) as Record<string, string> | undefined;
  if (!k) throw new GagalError('Kegiatan tidak ditemukan.', 404);
  const per = honorPeranBulan(k.bulan_kegiatan);
  const rows = db
    .prepare(
      `SELECT m.id, m.nama, m.sobat_id, m.kecamatan, m.desa, m.pekerjaan,
         (SELECT GROUP_CONCAT(p.peran) FROM penugasan p WHERE p.mitra_id = m.id AND p.kegiatan_id = ?) AS peran_di_sini,
         (SELECT ROUND(AVG(n.skor), 1) FROM nilai_gabungan n JOIN kegiatan kn ON kn.id = n.kegiatan_id WHERE n.mitra_id = m.id AND kn.dihapus IS NULL) AS skor_nilai,
         (SELECT COUNT(*) FROM nilai_gabungan n JOIN kegiatan kn ON kn.id = n.kegiatan_id WHERE n.mitra_id = m.id AND kn.dihapus IS NULL) AS jumlah_nilai,
         (SELECT COUNT(*) FROM penugasan p JOIN kegiatan k2 ON k2.id = p.kegiatan_id
            WHERE p.mitra_id = m.id AND k2.id <> ? AND k2.dihapus IS NULL
              AND k2.tanggal_mulai <= ? AND k2.tanggal_selesai >= ?) AS bentrok
       FROM mitra m WHERE m.dihapus IS NULL AND m.status = 'aktif' ORDER BY m.nama COLLATE NOCASE`,
    )
    .all(id, id, k.tanggal_selesai, k.tanggal_mulai) as Record<string, unknown>[];
  return c.json({
    mitra: rows.map((r) => ({ ...r, honor_peran: per.get(Number(r.id)) ?? {} })),
    sbml: sbmlBulan(k.bulan_kegiatan),
    ambang: ambilPengaturan().ambang_sbml,
  });
});

data.post('/kegiatan', async (c) => {
  const b = await c.req.json();
  const sisip = db.prepare(`INSERT INTO kegiatan (${KOLOM_KEGIATAN.join(',')}) VALUES (${KOLOM_KEGIATAN.map(() => '?').join(',')})`);
  if (b.pola === 'bulanan') {
    // Kegiatan berulang setiap bulan: dibuat satu kegiatan per bulan dalam satu "seri"
    const jadwal = jadwalBulanan(b);
    const ids = transaksi(() => {
      const hasil: number[] = [];
      for (const j of jadwal) {
        const v = nilaiKegiatan({ ...b, ...j });
        hasil.push(Number(sisip.run(...KOLOM_KEGIATAN.map((k) => v[k])).lastInsertRowid));
      }
      db.prepare(`UPDATE kegiatan SET seri_id = ? WHERE id IN (${hasil.map(() => '?').join(',')})`).run(hasil[0], ...hasil);
      return hasil;
    });
    catat(c.get('pengguna').nama, 'Tambah kegiatan berulang', `${b.nama} (${ids.length} periode, ${b.tahun})`);
    // arahkan ke bulan yang sedang berjalan bila ada, jika tidak ke bulan pertama
    const bulanIni = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 7);
    const idx = jadwal.findIndex((j) => j.tanggal_selesai.startsWith(bulanIni));
    return c.json({ id: ids[idx >= 0 ? idx : 0], jumlah: ids.length });
  }
  const v = nilaiKegiatan(b);
  const r = sisip.run(...KOLOM_KEGIATAN.map((k) => v[k]));
  catat(c.get('pengguna').nama, 'Tambah kegiatan', v.nama);
  return c.json({ id: Number(r.lastInsertRowid) });
});

data.put('/kegiatan/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const body = await c.req.json();
  const v = nilaiKegiatan(body);
  const lama = db.prepare('SELECT tarif, mak FROM kegiatan WHERE id = ?').get(id) as { tarif: string; mak: string | null } | undefined;
  // Kegiatan yang SPK/BAST-nya sudah terbit: MAK & tarif petugas dikunci agar dokumen tidak berubah diam-diam
  // (mis. setelah POK direvisi lalu rincian dipilih ulang). Perubahan hanya bila pengguna menyetujui secara sadar.
  const terbit = (db.prepare('SELECT COUNT(DISTINCT mitra_id) n FROM dokumen_terbit WHERE kegiatan_id = ?').get(id) as { n: number }).n;
  if (terbit && lama && !body.izinkan_ubah_terbit) {
    const makBerubah = (lama.mak ?? '') !== (v.mak ?? '');
    if (makBerubah || body.terapkan_tarif) throw new GagalError(
      `SPK/BAST kegiatan ini sudah dibuat untuk ${terbit} mitra. ${makBerubah ? `Kode MAK akan berubah (${lama.mak ?? '—'} → ${v.mak ?? '—'})` : 'Tarif petugas akan ikut berubah'}, sehingga SPK/BAST yang dicetak ulang tidak sama lagi dengan yang sudah ditandatangani.`,
      409, 'DOKUMEN_TERBIT');
  }
  transaksi(() => {
    db.prepare(`UPDATE kegiatan SET ${KOLOM_KEGIATAN.map((k) => `${k} = ?`).join(', ')}, diubah = datetime('now','localtime') WHERE id = ?`).run(
      ...KOLOM_KEGIATAN.map((k) => v[k]), id);
    // Jika tarif berubah dan pengguna memilih "terapkan ke petugas", perbarui tarif petugas yang tarifnya masih sama dengan tarif lama
    if (body.terapkan_tarif && lama) {
      const tl = JSON.parse(lama.tarif || '{}') as Record<string, number>;
      const tb = JSON.parse(v.tarif) as Record<string, number>;
      for (const [peran, nilai] of Object.entries(tb)) {
        db.prepare('UPDATE penugasan SET tarif = ? WHERE kegiatan_id = ? AND peran = ? AND (tarif = ? OR tarif = 0)').run(nilai, id, peran, tl[peran] ?? 0);
      }
    }
  });
  // Terapkan perubahan umum (bukan tanggal) ke bulan-bulan berikutnya dalam seri
  let ikutDiubah = 0;
  if (body.terapkan_seri) {
    const ini = db.prepare('SELECT seri_id, tanggal_mulai FROM kegiatan WHERE id = ?').get(id) as { seri_id: number | null; tanggal_mulai: string };
    if (ini?.seri_id) {
      const r = db.prepare(
        `UPDATE kegiatan SET nama = ?, singkatan = ?, jenis = ?, satuan = ?, mak = ?, target_petugas = ?, tarif = ?, keterangan = ?, pok_item = ?, pok_info = ?, diubah = datetime('now','localtime')
         WHERE seri_id = ? AND id <> ? AND tanggal_mulai > ? AND dihapus IS NULL
           AND id NOT IN (SELECT kegiatan_id FROM dokumen_terbit)`,
      ).run(v.nama, v.singkatan, v.jenis, v.satuan, v.mak, v.target_petugas, v.tarif, v.keterangan, v.pok_item, v.pok_info, ini.seri_id, id, ini.tanggal_mulai);
      ikutDiubah = Number(r.changes);
      // tarif petugas di bulan-bulan berikutnya ikut diperbarui (hanya yang masih memakai tarif lama)
      if (body.terapkan_tarif && lama) {
        const tl = JSON.parse(lama.tarif || '{}') as Record<string, number>;
        for (const [peran, nilai] of Object.entries(JSON.parse(v.tarif) as Record<string, number>)) {
          db.prepare(
            `UPDATE penugasan SET tarif = ? WHERE peran = ? AND (tarif = ? OR tarif = 0)
             AND kegiatan_id IN (SELECT id FROM kegiatan WHERE seri_id = ? AND tanggal_mulai > ? AND dihapus IS NULL)
             AND kegiatan_id NOT IN (SELECT kegiatan_id FROM dokumen_terbit)`,
          ).run(nilai, peran, tl[peran] ?? 0, ini.seri_id, ini.tanggal_mulai);
        }
      }
    }
  }
  catat(c.get('pengguna').nama, 'Ubah kegiatan', v.nama + (ikutDiubah ? ` (+${ikutDiubah} bulan berikutnya)` : '') + (terbit && body.izinkan_ubah_terbit ? ' — disetujui walau SPK/BAST sudah terbit' : ''));
  return c.json({ ok: true, ikutDiubah });
});

data.delete('/kegiatan/:id', (c) => {
  const id = Number(c.req.param('id'));
  const seri = c.req.query('seri') === '1' ? (db.prepare('SELECT seri_id FROM kegiatan WHERE id = ?').get(id) as { seri_id: number | null })?.seri_id : null;
  if (seri) {
    const r = db.prepare("UPDATE kegiatan SET dihapus = datetime('now','localtime') WHERE seri_id = ? AND dihapus IS NULL").run(seri);
    catat(c.get('pengguna').nama, 'Hapus seri kegiatan bulanan', `${r.changes} bulan`);
    return c.json({ ok: true, seri });
  }
  db.prepare("UPDATE kegiatan SET dihapus = datetime('now','localtime') WHERE id = ?").run(id);
  const k = db.prepare('SELECT nama FROM kegiatan WHERE id = ?').get(id) as { nama: string } | undefined;
  catat(c.get('pengguna').nama, 'Hapus kegiatan', k?.nama);
  return c.json({ ok: true });
});
data.post('/kegiatan/:id/pulihkan', (c) => {
  const id = Number(c.req.param('id'));
  if (c.req.query('seri') === '1') {
    const k = db.prepare('SELECT seri_id, dihapus FROM kegiatan WHERE id = ?').get(id) as { seri_id: number | null; dihapus: string };
    if (k?.seri_id) db.prepare('UPDATE kegiatan SET dihapus = NULL WHERE seri_id = ? AND dihapus = ?').run(k.seri_id, k.dihapus);
  }
  db.prepare('UPDATE kegiatan SET dihapus = NULL WHERE id = ?').run(id);
  catat(c.get('pengguna').nama, 'Pulihkan kegiatan', c.req.param('id'));
  return c.json({ ok: true });
});

/** Salin kegiatan (mis. survei rutin bulanan) beserta petugasnya bila diminta. */
data.post('/kegiatan/:id/salin', async (c) => {
  const id = Number(c.req.param('id'));
  const b = await c.req.json();
  const asal = db.prepare('SELECT * FROM kegiatan WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!asal) throw new GagalError('Kegiatan asal tidak ditemukan.', 404);
  const v = nilaiKegiatan({ ...asal, bulan_honor: undefined, tarif: JSON.parse(String(asal.tarif)), pok_info: asal.pok_info ? JSON.parse(String(asal.pok_info)) : null, ...b });
  const baruId = transaksi(() => {
    const r = db
      .prepare(`INSERT INTO kegiatan (${KOLOM_KEGIATAN.join(',')}) VALUES (${KOLOM_KEGIATAN.map(() => '?').join(',')})`)
      .run(...KOLOM_KEGIATAN.map((k) => v[k]));
    const nid = Number(r.lastInsertRowid);
    if (b.salin_petugas) {
      db.prepare(
        `INSERT INTO penugasan (kegiatan_id, mitra_id, peran, volume, tarif, dibuat_oleh)
         SELECT ?, p.mitra_id, p.peran, ${b.salin_volume ? 'p.volume' : '0'}, p.tarif, ? FROM penugasan p
         JOIN mitra m ON m.id = p.mitra_id WHERE p.kegiatan_id = ? AND m.dihapus IS NULL`,
      ).run(nid, c.get('pengguna').nama, id);
    }
    return nid;
  });
  catat(c.get('pengguna').nama, 'Salin kegiatan', `${asal.nama} → ${v.nama}`);
  return c.json({ id: baruId });
});

/** Salin petugas kegiatan ini ke bulan-bulan berikutnya dalam seri yang sama (yang sudah ada tidak ditimpa). */
data.post('/kegiatan/:id/salin-petugas-seri', async (c) => {
  const id = Number(c.req.param('id'));
  const { salin_volume } = await c.req.json();
  const k = db.prepare('SELECT seri_id, tanggal_mulai, nama FROM kegiatan WHERE id = ?').get(id) as { seri_id: number | null; tanggal_mulai: string; nama: string } | undefined;
  if (!k?.seri_id) throw new GagalError('Kegiatan ini bukan kegiatan bulanan.');
  const tujuan = db.prepare('SELECT id FROM kegiatan WHERE seri_id = ? AND tanggal_mulai > ? AND dihapus IS NULL').all(k.seri_id, k.tanggal_mulai) as { id: number }[];
  if (!tujuan.length) throw new GagalError('Tidak ada bulan berikutnya dalam seri ini.');
  let jumlah = 0;
  transaksi(() => {
    for (const t of tujuan) {
      const r = db.prepare(
        `INSERT OR IGNORE INTO penugasan (kegiatan_id, mitra_id, peran, volume, tarif, dibuat_oleh)
         SELECT ?, p.mitra_id, p.peran, ${salin_volume ? 'p.volume' : '0'}, p.tarif, ? FROM penugasan p
         JOIN mitra m ON m.id = p.mitra_id WHERE p.kegiatan_id = ? AND m.dihapus IS NULL`,
      ).run(t.id, c.get('pengguna').nama, id);
      jumlah += Number(r.changes);
    }
  });
  catat(c.get('pengguna').nama, 'Salin petugas ke bulan berikutnya', `${k.nama}: ${jumlah} penugasan ke ${tujuan.length} bulan`);
  return c.json({ jumlah, bulan: tujuan.length });
});

/**
 * Hapus petugas di bulan-bulan lain dalam seri kegiatan bulanan (mis. salah saat menyalin).
 * cakupan: 'berikutnya' = bulan setelah bulan ini · 'semua' = semua bulan termasuk bulan ini.
 * hanya_sama: hanya mitra+peran yang juga ada di bulan ini (membatalkan hasil salin).
 * pratinjau: hanya menghitung, tidak menghapus.
 */
data.post('/kegiatan/:id/hapus-petugas-seri', async (c) => {
  const id = Number(c.req.param('id'));
  const b = (await c.req.json()) as { cakupan?: string; hanya_sama?: boolean; pratinjau?: boolean };
  const k = db.prepare('SELECT seri_id, tanggal_mulai, nama FROM kegiatan WHERE id = ?').get(id) as { seri_id: number | null; tanggal_mulai: string; nama: string } | undefined;
  if (!k?.seri_id) throw new GagalError('Kegiatan ini bukan kegiatan bulanan.');
  const semua = b.cakupan === 'semua';
  const tujuan = (db.prepare(`SELECT id FROM kegiatan WHERE seri_id = ? AND dihapus IS NULL ${semua ? '' : 'AND tanggal_mulai > ?'}`)
    .all(...(semua ? [k.seri_id] : [k.seri_id, k.tanggal_mulai])) as { id: number }[]).map((r) => r.id);
  if (!tujuan.length) return c.json({ jumlah: 0, bulan: 0, rows: [] });
  const syarat = `kegiatan_id IN (${tujuan.map(() => '?').join(',')})` +
    (b.hanya_sama ? ' AND EXISTS (SELECT 1 FROM penugasan s WHERE s.kegiatan_id = ? AND s.mitra_id = penugasan.mitra_id AND s.peran = penugasan.peran)' : '');
  const param = b.hanya_sama ? [...tujuan, id] : tujuan;
  const rows = db.prepare(`SELECT kegiatan_id, mitra_id, peran, volume, tarif, catatan, dibuat_oleh FROM penugasan WHERE ${syarat}`).all(...param) as Record<string, unknown>[];
  const bulan = new Set(rows.map((r) => r.kegiatan_id)).size;
  if (b.pratinjau) return c.json({ jumlah: rows.length, bulan });
  db.prepare(`DELETE FROM penugasan WHERE ${syarat}`).run(...param);
  catat(c.get('pengguna').nama, 'Hapus petugas di bulan-bulan', `${k.nama}: ${rows.length} penugasan di ${bulan} bulan`);
  return c.json({ jumlah: rows.length, bulan, rows });
});

/** Hapus beberapa penugasan sekaligus; baris yang dihapus dikirim balik agar bisa diurungkan. */
data.post('/petugas/hapus-banyak', async (c) => {
  const ids = daftarIdPenugasan((await c.req.json()).ids);
  const tanda = ids.map(() => '?').join(',');
  const rows = db.prepare(`SELECT kegiatan_id, mitra_id, peran, volume, tarif, catatan, dibuat_oleh FROM penugasan WHERE id IN (${tanda})`).all(...ids);
  db.prepare(`DELETE FROM penugasan WHERE id IN (${tanda})`).run(...ids);
  catat(c.get('pengguna').nama, 'Hapus beberapa petugas', `${rows.length} penugasan`);
  return c.json({ jumlah: rows.length, rows });
});

/** Mengembalikan penugasan yang terhapus (tombol Urungkan). */
data.post('/penugasan/pulihkan', async (c) => {
  const { rows } = (await c.req.json()) as { rows: Record<string, unknown>[] };
  if (!Array.isArray(rows) || !rows.length) throw new GagalError('Tidak ada data untuk dipulihkan.');
  const oleh = c.get('pengguna').nama; // pencatat diambil dari sesi, bukan dari data kiriman
  let n = 0;
  transaksi(() => {
    const st = db.prepare('INSERT OR IGNORE INTO penugasan (kegiatan_id, mitra_id, peran, volume, tarif, catatan, dibuat_oleh) VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const r of rows) {
      if (!r || typeof r !== 'object') continue;
      n += Number(st.run(Number(r.kegiatan_id), Number(r.mitra_id), String(r.peran), angkaSah(r.volume ?? 0, 'Volume'), angkaSah(r.tarif ?? 0, 'Tarif'),
        typeof r.catatan === 'string' ? r.catatan : null, oleh).changes);
    }
  });
  catat(oleh, 'Pulihkan penugasan', `${n} penugasan`);
  return c.json({ jumlah: n });
});

/** Volume/tarif harus angka terhingga dan tidak negatif */
function angkaSah(v: unknown, label: string) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new GagalError(`${label} harus berupa angka 0 atau lebih.`);
  return n;
}

const daftarIdPenugasan = (v: unknown) => {
  const ids = Array.isArray(v) ? [...new Set(v.map(Number).filter((x) => Number.isInteger(x) && x > 0))] : [];
  if (!ids.length) throw new GagalError('Belum ada petugas yang dipilih.');
  return ids;
};

/* =============================== PENUGASAN =============================== */
type ItemTugas = { mitra_id: number; peran: string; volume?: number; tarif?: number; catatan?: string };

data.post('/kegiatan/:id/petugas', async (c) => {
  const id = Number(c.req.param('id'));
  const { items } = (await c.req.json()) as { items: ItemTugas[] };
  const k = db.prepare('SELECT nama, tarif FROM kegiatan WHERE id = ?').get(id) as { nama: string; tarif: string } | undefined;
  if (!k) throw new GagalError('Kegiatan tidak ditemukan.', 404);
  if (!items?.length) throw new GagalError('Belum ada mitra yang dipilih.');
  const tarif = JSON.parse(k.tarif || '{}') as Record<string, number>;
  transaksi(() => {
    const st = db.prepare(
      `INSERT INTO penugasan (kegiatan_id, mitra_id, peran, volume, tarif, catatan, dibuat_oleh) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(kegiatan_id, mitra_id, peran) DO UPDATE SET volume = excluded.volume, tarif = excluded.tarif, catatan = excluded.catatan`,
    );
    const oleh = c.get('pengguna').nama;
    for (const it of items) {
      if (!it.peran) throw new GagalError('Peran petugas wajib dipilih.');
      st.run(id, it.mitra_id, it.peran, angkaSah(it.volume ?? 0, 'Volume'), angkaSah(it.tarif ?? tarif[it.peran] ?? 0, 'Tarif'), teks(it.catatan), oleh);
    }
  });
  catat(c.get('pengguna').nama, 'Tambah petugas', `${items.length} mitra → ${k.nama}`);
  return c.json({ ok: true, jumlah: items.length });
});

data.put('/petugas/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const b = await c.req.json();
  const lama = db.prepare('SELECT * FROM penugasan WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!lama) throw new GagalError('Data penugasan tidak ditemukan.', 404);
  const peran = String(b.peran ?? lama.peran), volume = angkaSah(b.volume ?? lama.volume, 'Volume');
  // ganti peran (PPL ↔ PML ↔ Pengolahan …) → tarif/pengali ikut tarif kegiatan untuk peran baru, kecuali tarif dikirim eksplisit
  let tarifPeran: number | undefined;
  if (b.tarif === undefined && peran !== lama.peran) {
    const kt = db.prepare('SELECT tarif FROM kegiatan WHERE id = ?').get(Number(lama.kegiatan_id)) as { tarif: string } | undefined;
    tarifPeran = (JSON.parse(kt?.tarif || '{}') as Record<string, number>)[peran];
  }
  const tarif = angkaSah(b.tarif ?? tarifPeran ?? lama.tarif, 'Tarif');
  try {
    db.prepare('UPDATE penugasan SET peran = ?, volume = ?, tarif = ?, catatan = ? WHERE id = ?').run(
      peran, volume, tarif, b.catatan === undefined ? (lama.catatan as string | null) : teks(b.catatan), id);
  } catch {
    throw new GagalError('Mitra ini sudah memiliki peran tersebut di kegiatan ini.');
  }
  // riwayat perubahan honor (volume/tarif/peran) agar bisa ditelusuri
  const ubah: string[] = [];
  if (peran !== lama.peran) ubah.push(`peran ${lama.peran} → ${peran}`);
  if (volume !== Number(lama.volume)) ubah.push(`volume ${lama.volume} → ${volume}`);
  if (tarif !== Number(lama.tarif)) ubah.push(`tarif ${lama.tarif} → ${tarif}`);
  if (ubah.length) {
    const info = db.prepare('SELECT m.nama mitra, k.nama kegiatan FROM penugasan p JOIN mitra m ON m.id = p.mitra_id JOIN kegiatan k ON k.id = p.kegiatan_id WHERE p.id = ?').get(id) as { mitra: string; kegiatan: string } | undefined;
    catat(c.get('pengguna').nama, 'Ubah honor petugas', `${info?.mitra ?? '#' + id} · ${info?.kegiatan ?? ''}: ${ubah.join(', ')}`);
  }
  return c.json({ ok: true });
});

data.delete('/petugas/:id', (c) => {
  const id = Number(c.req.param('id'));
  const lama = db.prepare('SELECT * FROM penugasan WHERE id = ?').get(id);
  db.prepare('DELETE FROM penugasan WHERE id = ?').run(id);
  catat(c.get('pengguna').nama, 'Hapus petugas', `penugasan #${id}`);
  return c.json({ ok: true, lama });
});

/* ================= Impor alokasi petugas (mis. hasil alokasi aplikasi Manajemen Mitra BPS) =================
   Dua langkah seperti impor mitra: pratinjau (dijalankan lalu dibatalkan) → terapkan.
   - Kolom dikenali luas: Sobat ID, Email, NIK, Nama, Posisi/Peran, Volume/Beban, Honor/Tarif, Kegiatan/Survei, wilayah.
   - Posisi file ("MITRA PENDATAAN", "Pencacah", "Pengawas", …) dipetakan otomatis ke peran Seemitra; yang tidak
     dikenali bisa dipetakan sendiri di pratinjau.
   - Satu mitra bisa muncul di banyak baris (mis. per wilayah tugas) → digabung; bila tidak ada kolom volume,
     volume = jumlah baris (jumlah wilayah/assignment).
   - File berisi banyak kegiatan → pilih kegiatan mana yang diimpor.
   - Opsi: tambahkan mitra yang belum terdaftar; ganti seluruh alokasi (yang tidak ada di file dihapus, kecuali
     mitra yang SPK/BAST-nya sudah terbit). */
const PETA_IMPOR_TUGAS: Record<string, string[]> = {
  nama: ['nama', 'nama mitra', 'nama petugas', 'nama lengkap', 'nama pencacah', 'nama mitra statistik'],
  sobat_id: ['sobat id', 'id sobat', 'sobat', 'id mitra', 'sobatid', 'kode mitra', 'id sobat mitra'],
  email: ['email', 'e-mail', 'alamat email', 'email mitra'],
  nik: ['nik', 'no nik', 'nomor induk kependudukan'],
  peran: ['peran', 'jabatan', 'posisi', 'tugas', 'role', 'posisi mitra', 'jabatan mitra', 'posisi petugas', 'status petugas', 'jenis petugas'],
  volume: ['volume', 'jumlah', 'beban kerja', 'target', 'jumlah satuan', 'beban', 'jumlah beban', 'volume pekerjaan', 'target beban kerja', 'jumlah dokumen', 'jumlah ruta', 'jumlah sls', 'jumlah assignment'],
  tarif: ['tarif', 'honor satuan', 'honor per satuan', 'harga satuan', 'satuan honor', 'tarif satuan', 'honor/satuan', 'rate'],
  kegiatan: ['kegiatan', 'nama kegiatan', 'survei', 'nama survei', 'survei/sensus', 'kegiatan statistik'],
  kecamatan: ['kecamatan', 'kec', 'alamat kecamatan'],
  desa: ['desa', 'desa/kelurahan', 'kelurahan', 'alamat desa/kel'],
  no_hp: ['no hp', 'nomor hp', 'hp', 'no telp', 'telepon', 'no whatsapp'],
  catatan: ['catatan', 'keterangan', 'wilayah tugas', 'wilayah kerja'],
};
const normalPosisi = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** Posisi dari file → peran Seemitra (null = tidak dikenali). */
function petaPeranOtomatis(posisi: string, daftar: string[]): string | null {
  const t = normalPosisi(posisi);
  if (!t) return null;
  const sama = daftar.find((d) => normalPosisi(d) === t);
  if (sama) return sama;
  const cari = (pola: RegExp, cadangan: string) => daftar.find((d) => pola.test(normalPosisi(d))) ?? (daftar.includes(cadangan) ? cadangan : null);
  if (/\b(pml|pengawas|pemeriksa|supervisor|koseka|korlap|koordinator)\b/.test(t)) return cari(/\bpml\b|pengawas/, 'PML');
  if (/\b(olah|pengolahan|entri|entry|editing|edit|coding|koding|validasi|validator|operator|penginput|input)\b/.test(t)) return cari(/olah/, 'Pengolahan');
  if (/\b(ppl|pcl|pencacah|pendataan|lapangan|enumerator|listing|pendata|petugas|cacah|mitra)\b/.test(t)) return cari(/\bppl\b|\bpcl\b|pencacah/, 'PPL');
  return null;
}
const angkaFile = (v: string | undefined) => {
  if (!v) return null;
  const t = v.replace(/[^\d,.\-]/g, '');
  // 1.234.567 / 1,234,567 / 12,5
  const n = /^\d{1,3}([.,]\d{3})+$/.test(t) ? Number(t.replace(/[.,]/g, '')) : Number(t.replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : null;
};

data.post('/kegiatan/:id/petugas-impor', async (c) => {
  const id = Number(c.req.param('id'));
  const k = db.prepare('SELECT nama, tarif, bulan_kegiatan FROM kegiatan WHERE id = ? AND dihapus IS NULL').get(id) as { nama: string; tarif: string; bulan_kegiatan: string } | undefined;
  if (!k) throw new GagalError('Kegiatan tidak ditemukan.', 404);
  const body = await c.req.parseBody();
  const file = body.file as File | undefined;
  if (!file || typeof file === 'string') throw new GagalError('Pilih file Excel (.xlsx) atau CSV terlebih dahulu.');
  const rows = await bacaExcel(await file.arrayBuffer(), PETA_IMPOR_TUGAS, file.name);
  if (!rows.length) throw new GagalError('Tidak ada baris yang terbaca. Pastikan ada baris judul kolom (mis. Nama / Sobat ID, Posisi, Volume).');
  if (rows.length > 20000) throw new GagalError('File terlalu besar (maks. 20.000 baris).');
  const ada = (kol: string) => rows.some((r) => r[kol]);
  if (!ada('nama') && !ada('sobat_id') && !ada('email')) throw new GagalError('File harus punya kolom Nama, Sobat ID, atau Email.');

  const pratinjau = String(body.pratinjau ?? '') === '1';
  const tambahMitra = String(body.tambah_mitra ?? '') === '1';
  const gantiSemua = String(body.ganti_semua ?? '') === '1';
  let petaManual: Record<string, string> = {};
  try { petaManual = JSON.parse(String(body.peta_peran || '{}')); } catch { /* abaikan */ }
  let saring = String(body.kegiatan_file ?? '');

  const pengaturan = ambilPengaturan();
  const tarifKeg = JSON.parse(k.tarif || '{}') as Record<string, number>;
  const daftarPeran = [...new Set([...Object.keys(tarifKeg), ...pengaturan.daftar_peran])];
  const peranAwal = Object.keys(tarifKeg)[0] ?? pengaturan.daftar_peran[0];

  // kegiatan di dalam file (bila ada kolom kegiatan/survei)
  const kegFile = new Map<string, number>();
  for (const r of rows) if (r.kegiatan) kegFile.set(r.kegiatan, (kegFile.get(r.kegiatan) ?? 0) + 1);
  if (kegFile.size > 1 && !kegFile.has(saring)) {
    // belum dipilih → tebak dari kemiripan nama dengan kegiatan ini, bila tidak ada pakai yang barisnya terbanyak
    const kata = (t: string) => new Set(t.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2));
    const kk = kata(k.nama);
    const skor = (t: string) => [...kata(t)].filter((w) => kk.has(w)).length;
    saring = [...kegFile.entries()].sort((a, b) => skor(b[0]) - skor(a[0]) || b[1] - a[1])[0][0];
  }
  const dipakai = kegFile.size > 1 ? rows.filter((r) => r.kegiatan === saring) : rows;

  // pemetaan posisi → peran
  const posisi = new Map<string, number>();
  for (const r of dipakai) posisi.set(r.peran || '', (posisi.get(r.peran || '') ?? 0) + 1);
  const petaPeran = new Map<string, string | null>();
  for (const p of posisi.keys()) {
    const manual = petaManual[p];
    petaPeran.set(p, manual === '-' ? null : manual && daftarPeran.includes(manual) ? manual : p === '' ? peranAwal : petaPeranOtomatis(p, daftarPeran));
  }

  type Rinci = { aksi: 'baru' | 'ubah' | 'sama' | 'hapus' | 'tetap' | 'tidak_ketemu' | 'lewati'; baris: number[]; nama: string; sobat_id: string | null; peran: string | null;
    volume?: number; tarif?: number; volumeLama?: number; tarifLama?: number; catatan?: string; lewatSbml?: { honor: number; batas: number }; mitraBaru?: boolean; mitra_id?: number };
  const rincian: Rinci[] = [];
  const volumeDariBaris = !ada('volume');
  let mitraBaru = 0;
  const BATAL = Symbol('pratinjau');
  const oleh = c.get('pengguna').nama;
  const cariMitra = (r: Record<string, string>) => {
    const q = (sql: string, v: string) => db.prepare(sql).get(v) as { id: number; nama: string; sobat_id: string | null } | undefined;
    const kolom = 'SELECT id, nama, sobat_id FROM mitra WHERE dihapus IS NULL AND';
    if (r.sobat_id) { const m = q(`${kolom} sobat_id = ?`, r.sobat_id); if (m) return { m }; }
    if (r.email) { const m = q(`${kolom} lower(email) = lower(?)`, r.email); if (m) return { m }; }
    if (r.nik && /^\d{16}$/.test(r.nik)) { const m = q(`${kolom} nik = ?`, r.nik); if (m) return { m }; }
    if (!r.sobat_id && r.nama) {
      const senama = db.prepare(`${kolom} nama = ? COLLATE NOCASE LIMIT 2`).all(r.nama) as { id: number; nama: string; sobat_id: string | null }[];
      if (senama.length === 1) return { m: senama[0] };
      if (senama.length > 1) return { ganda: true };
    }
    return {};
  };

  try {
    transaksi(() => {
      // 1) kelompokkan baris per (mitra, peran)
      const grup = new Map<string, { mitra_id: number; nama: string; sobat_id: string | null; peran: string; baris: number[]; volume: number | null; tarif: number | null; catatan: string[]; mitraBaru: boolean }>();
      dipakai.forEach((r, i) => {
        const baris = rows.indexOf(r) + 2;
        const peran = petaPeran.get(r.peran || '') ?? null;
        if (!peran) { rincian.push({ aksi: 'lewati', baris: [baris], nama: r.nama || r.sobat_id || '', sobat_id: r.sobat_id || null, peran: null, catatan: `Posisi "${r.peran}" belum dipetakan ke peran` }); return; }
        let { m, ganda } = cariMitra(r) as { m?: { id: number; nama: string; sobat_id: string | null }; ganda?: boolean };
        let baru = false;
        if (!m && tambahMitra && r.nama && !ganda) {
          const ins = db.prepare(`INSERT INTO mitra (nama, sobat_id, email, no_hp, kecamatan, desa, status) VALUES (?, ?, ?, ?, ?, ?, 'aktif')`)
            .run(r.nama, r.sobat_id || null, r.email || null, r.no_hp || null, r.kecamatan?.replace(/^\(\d+\)\s*/, '') || null, r.desa?.replace(/^\(\d+\)\s*/, '') || null);
          m = { id: Number(ins.lastInsertRowid), nama: r.nama, sobat_id: r.sobat_id || null };
          baru = true; mitraBaru++;
        }
        if (!m) {
          rincian.push({ aksi: 'tidak_ketemu', baris: [baris], nama: r.nama || '', sobat_id: r.sobat_id || null, peran,
            catatan: ganda ? 'Nama ganda di daftar mitra — isi Sobat ID' : 'Belum terdaftar di daftar mitra' });
          return;
        }
        const kunci = `${m.id}\u0000${peran}`;
        const g = grup.get(kunci) ?? { mitra_id: m.id, nama: m.nama, sobat_id: m.sobat_id, peran, baris: [], volume: null, tarif: null, catatan: [], mitraBaru: baru };
        g.baris.push(baris);
        const vol = angkaFile(r.volume);
        if (vol !== null) g.volume = (g.volume ?? 0) + vol;
        const tf = angkaFile(r.tarif);
        if (tf !== null) g.tarif = tf;
        if (r.catatan && g.catatan.length < 20 && !g.catatan.includes(r.catatan)) g.catatan.push(r.catatan);
        grup.set(kunci, g);
        void i;
      });

      // 2) tulis penugasan
      const lamaSt = db.prepare('SELECT id, volume, tarif, catatan FROM penugasan WHERE kegiatan_id = ? AND mitra_id = ? AND peran = ?');
      for (const g of grup.values()) {
        const lama = lamaSt.get(id, g.mitra_id, g.peran) as { id: number; volume: number; tarif: number; catatan: string | null } | undefined;
        const volume = g.volume ?? (volumeDariBaris ? g.baris.length : lama?.volume ?? 0);
        const tarif = g.tarif ?? lama?.tarif ?? tarifKeg[g.peran] ?? 0;
        const catatan = g.catatan.length ? g.catatan.join('; ').slice(0, 500) : lama?.catatan ?? null;
        const dasar = { baris: g.baris, nama: g.nama, sobat_id: g.sobat_id, peran: g.peran, volume, tarif, mitraBaru: g.mitraBaru || undefined, mitra_id: g.mitra_id };
        if (!lama) {
          db.prepare('INSERT INTO penugasan (kegiatan_id, mitra_id, peran, volume, tarif, catatan, dibuat_oleh) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, g.mitra_id, g.peran, volume, tarif, catatan, oleh);
          rincian.push({ aksi: 'baru', ...dasar });
        } else if (lama.volume !== volume || lama.tarif !== tarif) {
          db.prepare('UPDATE penugasan SET volume = ?, tarif = ?, catatan = ? WHERE id = ?').run(volume, tarif, catatan, lama.id);
          rincian.push({ aksi: 'ubah', ...dasar, volumeLama: lama.volume, tarifLama: lama.tarif });
        } else {
          rincian.push({ aksi: 'sama', ...dasar });
        }
      }

      // 3) ganti seluruh alokasi: hapus yang tidak ada di file (kecuali SPK/BAST sudah terbit)
      if (gantiSemua) {
        const diFile = new Set([...grup.keys()]);
        const semua = db.prepare(`SELECT p.id, p.mitra_id, p.peran, p.volume, p.tarif, m.nama, m.sobat_id,
            EXISTS (SELECT 1 FROM dokumen_terbit d WHERE d.kegiatan_id = p.kegiatan_id AND d.mitra_id = p.mitra_id) AS terbit
          FROM penugasan p JOIN mitra m ON m.id = p.mitra_id WHERE p.kegiatan_id = ?`).all(id) as { id: number; mitra_id: number; peran: string; volume: number; tarif: number; nama: string; sobat_id: string | null; terbit: number }[];
        for (const p of semua) {
          if (diFile.has(`${p.mitra_id}\u0000${p.peran}`)) continue;
          const d = { baris: [], nama: p.nama, sobat_id: p.sobat_id, peran: p.peran, volume: p.volume, tarif: p.tarif };
          if (p.terbit) { rincian.push({ aksi: 'tetap', ...d, catatan: 'SPK/BAST sudah terbit — tidak dihapus' }); continue; }
          db.prepare('DELETE FROM penugasan WHERE id = ?').run(p.id);
          rincian.push({ aksi: 'hapus', ...d });
        }
      }

      // 4) peringatan SBML setelah impor (honor peran mitra di bulan kegiatan)
      const per = honorPeranBulan(k.bulan_kegiatan);
      const batas = sbmlBulan(k.bulan_kegiatan);
      for (const r of rincian) {
        if (!r.peran || !r.mitra_id || !['baru', 'ubah', 'sama'].includes(r.aksi)) continue;
        const honor = per.get(r.mitra_id)?.[r.peran] ?? 0;
        if (batas[r.peran] && honor > batas[r.peran]) r.lewatSbml = { honor, batas: batas[r.peran] };
      }
      if (pratinjau) throw BATAL;
    });
  } catch (e) {
    if (e !== BATAL) throw e;
  }

  const hitung = (a: Rinci['aksi']) => rincian.filter((r) => r.aksi === a).length;
  const ringkas = { baru: hitung('baru'), ubah: hitung('ubah'), sama: hitung('sama'), hapus: hitung('hapus'), tetap: hitung('tetap'), tidak_ketemu: hitung('tidak_ketemu'), lewati: hitung('lewati'), mitraBaru, lewatSbml: rincian.filter((r) => r.lewatSbml).length };
  catat(oleh, pratinjau ? 'Pratinjau impor petugas' : 'Impor petugas',
    `${k.nama}: ${dipakai.length} baris → ${ringkas.baru} baru, ${ringkas.ubah} diperbarui${ringkas.hapus ? `, ${ringkas.hapus} dihapus` : ''}${mitraBaru ? `, ${mitraBaru} mitra baru` : ''}`);
  return c.json({
    pratinjau, total: rows.length, dipakai: dipakai.length, ringkas, volumeDariBaris,
    kolom: Object.keys(PETA_IMPOR_TUGAS).filter(ada),
    kegiatanFile: [...kegFile.entries()].map(([nilai, jumlah]) => ({ nilai, jumlah })), kegiatanDipilih: kegFile.size > 1 ? saring : null,
    posisi: [...posisi.entries()].map(([asli, jumlah]) => ({ asli, jumlah, peran: petaPeran.get(asli) ?? null })),
    daftarPeran, rincian,
    // kompatibel dengan tampilan lama
    masuk: ringkas.baru + ringkas.ubah + ringkas.sama, tidakKetemu: rincian.filter((r) => r.aksi === 'tidak_ketemu').map((r) => r.nama || r.sobat_id || '(tanpa nama)'),
  });
});

data.get('/kegiatan-impor/contoh', async (c) => {
  const isi = await buatExcel('Alokasi petugas', [
    { judul: 'Sobat ID', kunci: 'sobat_id', lebar: 16 }, { judul: 'Nama', kunci: 'nama', lebar: 28 }, { judul: 'Email', kunci: 'email', lebar: 26 },
    { judul: 'Posisi', kunci: 'posisi', lebar: 18 }, { judul: 'Volume', kunci: 'volume' }, { judul: 'Wilayah tugas', kunci: 'wilayah', lebar: 30 },
  ], [
    { sobat_id: '121322010050', nama: 'Contoh Pencacah', email: 'pencacah@contoh.id', posisi: 'Pencacah', volume: 10, wilayah: 'Desa A SLS 001' },
    { sobat_id: '121322010051', nama: 'Contoh Pengawas', email: 'pengawas@contoh.id', posisi: 'Pengawas', volume: 1, wilayah: 'Kecamatan A' },
  ]);
  return unduh(c, isi, 'Contoh Impor Alokasi Petugas.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
});

data.get('/kegiatan/:id/ekspor', async (c) => {
  const id = Number(c.req.param('id'));
  const k = db.prepare('SELECT * FROM kegiatan WHERE id = ?').get(id) as Record<string, string>;
  if (!k) throw new GagalError('Kegiatan tidak ditemukan.', 404);
  const rows = db
    .prepare(
      `SELECT m.nama, m.sobat_id, m.kecamatan, m.desa, m.no_hp, p.peran, p.volume, p.tarif, (p.volume*p.tarif) AS honor
       FROM penugasan p JOIN mitra m ON m.id = p.mitra_id WHERE p.kegiatan_id = ? ORDER BY p.peran, m.nama`,
    )
    .all(id) as Record<string, unknown>[];
  const buf = await buatExcel(
    'Petugas',
    [
      { judul: 'Nama', kunci: 'nama', lebar: 28 }, { judul: 'SOBAT ID', kunci: 'sobat_id' }, { judul: 'Peran', kunci: 'peran', lebar: 12 },
      { judul: 'Kecamatan', kunci: 'kecamatan' }, { judul: 'Desa', kunci: 'desa' }, { judul: 'No HP', kunci: 'no_hp' },
      { judul: `Volume (${k.satuan})`, kunci: 'volume', lebar: 12 }, { judul: 'Tarif', kunci: 'tarif', uang: true },
      { judul: 'Honor', kunci: 'honor', uang: true },
    ],
    rows,
    `${k.nama} — bulan kegiatan ${labelBulan(k.bulan_kegiatan)}, dibayar ${labelBulan(k.bulan_honor)}`,
  );
  return unduh(c, buf, `Petugas ${k.nama}.xlsx`);
});

/**
 * Daftar seluruh penugasan mitra pada satu BULAN KEGIATAN (bulan honor) — untuk tombol "Cek kegiatan mitra".
 * Dipakai agar beberapa pegawai yang mengisi kegiatan berbeda bisa melihat mitra sudah dialokasikan di mana saja.
 */
data.get('/alokasi-bulan', (c) => {
  const bulan = c.req.query('bulan') ?? '';
  if (!/^\d{4}-\d{2}$/.test(bulan)) throw new GagalError('Bulan tidak valid.');
  // Rentang tanggal pelaksanaan yang dicek (bawaan: satu bulan penuh). Kegiatan yang tanggalnya beririsan ikut ditampilkan.
  const dari = /^\d{4}-\d{2}-\d{2}$/.test(c.req.query('dari') ?? '') ? c.req.query('dari')! : `${bulan}-01`;
  const sampai = /^\d{4}-\d{2}-\d{2}$/.test(c.req.query('sampai') ?? '') ? c.req.query('sampai')! : akhirBulan(bulan);
  const rows = db
    .prepare(
      `SELECT p.id, p.mitra_id, m.nama, m.sobat_id, k.id AS kegiatan_id, k.nama AS kegiatan, k.tanggal_mulai, k.tanggal_selesai,
              k.bulan_kegiatan, k.bulan_honor, k.satuan, p.peran, p.volume, p.tarif, (p.volume * p.tarif) AS honor, p.dibuat_oleh, p.dibuat
       FROM penugasan p JOIN kegiatan k ON k.id = p.kegiatan_id JOIN mitra m ON m.id = p.mitra_id
       WHERE k.dihapus IS NULL AND m.dihapus IS NULL AND k.tanggal_mulai <= ? AND k.tanggal_selesai >= ?
       ORDER BY m.nama COLLATE NOCASE, k.tanggal_mulai`,
    )
    .all(sampai, dari);
  const nomor = Object.fromEntries(
    (db.prepare('SELECT mitra_id, urut FROM nomor_dokumen WHERE bulan = ?').all(bulan) as { mitra_id: number; urut: number }[]).map((r) => [r.mitra_id, r.urut]),
  );
  const p = ambilPengaturan();
  return c.json({
    bulan, dari, sampai, rows, sbml: sbmlBulan(bulan), ambang: p.ambang_sbml,
    nomor: Object.fromEntries(Object.entries(nomor).map(([id, u]) => [id, isiNomor(p.format_nomor_spk, u, bulan)])),
  });
});

/* =============================== HAPUS BANYAK & RESET (khusus admin) =============================== */
const daftarId = (v: unknown) => {
  const ids = Array.isArray(v) ? [...new Set(v.map(Number).filter((n) => Number.isInteger(n) && n > 0))] : [];
  if (!ids.length) throw new GagalError('Belum ada data yang dipilih.');
  return ids;
};
const tanda = (ids: number[]) => ids.map(() => '?').join(',');

/** Hapus banyak = dipindah ke tempat sampah (bisa dipulihkan). */
for (const tabel of ['mitra', 'kegiatan'] as const) {
  data.post(`/${tabel}/hapus-banyak`, wajibAdmin, async (c) => {
    const ids = daftarId((await c.req.json()).ids);
    const r = db.prepare(`UPDATE ${tabel} SET dihapus = datetime('now','localtime') WHERE dihapus IS NULL AND id IN (${tanda(ids)})`).run(...ids);
    catat(c.get('pengguna').nama, `Hapus banyak ${tabel}`, `${r.changes} data`);
    return c.json({ jumlah: Number(r.changes) });
  });
  data.post(`/${tabel}/pulihkan-banyak`, wajibAdmin, async (c) => {
    const ids = daftarId((await c.req.json()).ids);
    const r = db.prepare(`UPDATE ${tabel} SET dihapus = NULL WHERE id IN (${tanda(ids)})`).run(...ids);
    catat(c.get('pengguna').nama, `Pulihkan banyak ${tabel}`, `${r.changes} data`);
    return c.json({ jumlah: Number(r.changes) });
  });
}

/**
 * HAPUS PENUGASAN MITRA — mengosongkan riwayat penugasan (data mitra & kegiatan tetap ada).
 * - { ids: [..] }  → hanya mitra yang dipilih
 * - { semua: true, konfirmasi: 'HAPUS SEMUA' } → seluruh mitra; nomor SPK/BAST ikut dikosongkan dan file cadangan dibuat dulu
 * - { pratinjau: true } → hanya menghitung, tidak menghapus
 * Baris yang dihapus dikirim balik agar bisa diurungkan lewat /penugasan/pulihkan.
 */
data.post('/mitra/hapus-penugasan', wajibAdmin, async (c) => {
  const b = (await c.req.json()) as { ids?: unknown; semua?: boolean; pratinjau?: boolean; konfirmasi?: string };
  const ids = b.semua ? [] : daftarId(b.ids);
  const syarat = b.semua ? '1 = 1' : `p.mitra_id IN (${tanda(ids)})`;
  const ringkas = db.prepare(`SELECT COUNT(*) penugasan, COUNT(DISTINCT p.mitra_id) mitra, COUNT(DISTINCT p.kegiatan_id) kegiatan FROM penugasan p WHERE ${syarat}`)
    .get(...ids) as { penugasan: number; mitra: number; kegiatan: number };
  if (b.pratinjau) {
    const per = db.prepare(`SELECT p.mitra_id, COUNT(*) n FROM penugasan p WHERE ${syarat} GROUP BY p.mitra_id`).all(...ids) as { mitra_id: number; n: number }[];
    return c.json({ ...ringkas, per_mitra: Object.fromEntries(per.map((r) => [r.mitra_id, r.n])) });
  }
  if (!ringkas.penugasan) throw new GagalError('Mitra yang dipilih belum punya penugasan.');
  let cadangan: string | null = null;
  if (b.semua) {
    if (String(b.konfirmasi ?? '').trim().toUpperCase() !== 'HAPUS SEMUA') throw new GagalError('Ketik HAPUS SEMUA untuk mengonfirmasi.');
    cadangan = simpanCadanganKeFile('sebelum-reset');
  }
  const rows = transaksi(() => {
    const r = db.prepare(`SELECT p.kegiatan_id, p.mitra_id, p.peran, p.volume, p.tarif, p.catatan, p.dibuat_oleh FROM penugasan p WHERE ${syarat}`).all(...ids);
    db.prepare(`DELETE FROM penugasan AS p WHERE ${syarat}`).run(...ids);
    if (b.semua) db.exec('DELETE FROM nomor_dokumen; DELETE FROM spk_bulan;');
    return r;
  });
  catat(c.get('pengguna').nama, b.semua ? 'Reset penugasan semua mitra' : 'Hapus penugasan mitra terpilih',
    `${rows.length} penugasan dari ${ringkas.mitra} mitra${cadangan ? ` — cadangan: ${cadangan}` : ''}`);
  return c.json({ ...ringkas, jumlah: rows.length, rows, cadangan });
});

data.get('/reset/ringkasan', wajibAdmin, (c) => {
  const n = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
  return c.json({
    mitra: n('SELECT COUNT(*) n FROM mitra'), kegiatan: n('SELECT COUNT(*) n FROM kegiatan'), penugasan: n('SELECT COUNT(*) n FROM penugasan'),
    sbml: n('SELECT COUNT(DISTINCT tahun) n FROM sbml'),
  });
});

/**
 * RESET DATA — menghapus PERMANEN mitra dan/atau kegiatan (termasuk yang di tempat sampah).
 * Sebelum menghapus, server selalu membuat file cadangan sehingga masih bisa dipulihkan dari Pengaturan → Cadangan data.
 */
data.post('/reset', wajibAdmin, async (c) => {
  const b = (await c.req.json()) as { mitra?: boolean; kegiatan?: boolean; sbml?: boolean; konfirmasi?: string };
  if (!b.mitra && !b.kegiatan && !b.sbml) throw new GagalError('Pilih data yang ingin direset.');
  if (String(b.konfirmasi ?? '').trim().toUpperCase() !== 'HAPUS SEMUA') throw new GagalError('Ketik HAPUS SEMUA untuk mengonfirmasi.');
  const cadangan = simpanCadanganKeFile('sebelum-reset');
  const hasil = transaksi(() => {
    const out: Record<string, number> = {};
    if (b.sbml) {
      out.sbml = Number(db.prepare('DELETE FROM sbml').run().changes);
      db.exec('DELETE FROM batas_honor');
    }
    if (!b.mitra && !b.kegiatan) return out; // hanya SBML: data mitra & kegiatan tidak disentuh
    out.penugasan = Number(db.prepare('DELETE FROM penugasan').run().changes);
    db.exec('DELETE FROM nomor_dokumen; DELETE FROM spk_bulan;');
    if (b.kegiatan) out.kegiatan = Number(db.prepare('DELETE FROM kegiatan').run().changes);
    if (b.mitra) out.mitra = Number(db.prepare('DELETE FROM mitra').run().changes);
    return out;
  });
  catat(c.get('pengguna').nama, 'RESET DATA', `${b.mitra ? 'mitra ' : ''}${b.kegiatan ? 'kegiatan ' : ''}${b.sbml ? 'SBML ' : ''}— cadangan: ${cadangan}`);
  return c.json({ ...hasil, cadangan });
});

/* =============================== PENCARIAN CEPAT =============================== */
data.get('/cari', (c) => {
  const q = `%${(c.req.query('q') ?? '').trim()}%`;
  const mitra = db.prepare("SELECT id, nama, sobat_id, kecamatan FROM mitra WHERE dihapus IS NULL AND (nama LIKE ? OR sobat_id LIKE ? OR nik LIKE ?) ORDER BY nama LIMIT 6").all(q, q, q);
  const kegiatan = db.prepare("SELECT id, nama, bulan_honor, bulan_kegiatan FROM kegiatan WHERE dihapus IS NULL AND (nama LIKE ? OR singkatan LIKE ?) ORDER BY tanggal_mulai DESC LIMIT 6").all(q, q);
  return c.json({ mitra, kegiatan });
});

/**
 * UNDUHAN FILE
 * Agar unduhan selalu berhasil di semua browser, file tidak dikirim lewat JavaScript.
 * Aplikasi web meminta file dengan header "X-Siapkan: 1"; server menyimpan file sementara (15 menit)
 * dan membalas alamat unduhan. Browser lalu mengunduh langsung dari alamat itu seperti unduhan biasa
 * (nama file benar, aman walau jendela "Simpan sebagai" dibiarkan terbuka lama).
 * Keamanan: alamat hanya bisa dipakai oleh pengguna yang memintanya, berlaku sekali (ada jeda 60 detik
 * untuk percobaan ulang otomatis browser), dan total file sementara dibatasi 200 MB.
 */
const MASA_SIMPAN_UNDUHAN = 15 * 60e3;
const JEDA_SETELAH_DIPAKAI = 60e3;
const BATAS_TOTAL_UNDUHAN = 200 * 1024 * 1024;
type Unduhan = { buf: Uint8Array; nama: string; tipe: string; sampai: number; pengguna: string; dipakai: boolean };
const unduhanSementara = new Map<string, Unduhan>();
/** Pemilik unduhan = satker + id pengguna (id pengguna bisa sama di satker lain) */
export const pemilikUnduhan = (id: number | undefined, satkerId = satkerAktif()?.id) => (id && satkerId ? `${satkerId}:${id}` : '');
const bersihkanUnduhan = () => {
  const sekarang = Date.now();
  for (const [k, v] of unduhanSementara) if (v.sampai < sekarang) unduhanSementara.delete(k);
};

/** Menyimpan file sementara dan mengembalikan alamat unduhannya (sekali pakai, hanya untuk pengguna ini). */
export function siapkanUnduhan(c: Context, buf: Uint8Array, nama: string, tipe = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
  bersihkanUnduhan();
  const token = crypto.randomBytes(24).toString('hex');
  unduhanSementara.set(token, { buf, nama, tipe, sampai: Date.now() + MASA_SIMPAN_UNDUHAN, pengguna: pemilikUnduhan(c.get('pengguna')?.id), dipakai: false });
  return `/api/unduh/${token}/${encodeURIComponent(nama)}`;
}

export function unduh(c: Context, buf: Uint8Array, nama: string, tipe?: string) {
  const jenis = tipe ?? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (c.req.header('x-siapkan') === '1') {
    bersihkanUnduhan();
    // jaga total memori: buang file sementara paling lama bila melebihi batas
    let total = buf.byteLength;
    for (const v of unduhanSementara.values()) total += v.buf.byteLength;
    for (const [k, v] of unduhanSementara) {
      if (total <= BATAS_TOTAL_UNDUHAN) break;
      total -= v.buf.byteLength;
      unduhanSementara.delete(k);
    }
    const token = crypto.randomBytes(24).toString('hex');
    unduhanSementara.set(token, { buf, nama, tipe: jenis, sampai: Date.now() + MASA_SIMPAN_UNDUHAN, pengguna: pemilikUnduhan(c.get('pengguna')?.id), dipakai: false });
    return c.json({ url: `/api/unduh/${token}/${encodeURIComponent(nama)}`, nama });
  }
  return kirimFile(c, buf, nama, jenis);
}

export function kirimFile(c: Context, buf: Uint8Array, nama: string, tipe: string) {
  const ascii = nama.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '');
  return c.body(buf as Uint8Array<ArrayBuffer>, 200, {
    'Content-Type': tipe,
    'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(nama)}`,
    'Content-Length': String(buf.byteLength),
    'Cache-Control': 'no-store',
  });
}

/** Mengambil file sementara; hanya untuk pengguna yang memintanya. Setelah dipakai, alamat segera kedaluwarsa. */
export function ambilUnduhan(token: string, pemilik: string) {
  const u = unduhanSementara.get(token);
  if (!u || u.sampai < Date.now() || !pemilik || u.pengguna !== pemilik) return null;
  if (!u.dipakai) { u.dipakai = true; u.sampai = Math.min(u.sampai, Date.now() + JEDA_SETELAH_DIPAKAI); }
  return u;
}
