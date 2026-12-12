/**
 * PROGRES KEGIATAN & PETUGAS
 *
 * Sumber data (dua jalur, bentuknya sama):
 *  a. MANUAL — ketua tim/pemangku kepentingan mengimpor file rekap (CSV/Excel), mis. ekspor Fasih SM
 *     "Rekap pencacah ... Berbasis Wilayah". Kolom dikenali otomatis dari judulnya.
 *  b. OTOMATIS — tarikan Fasih SM (server/fasih.ts, prototipe; aktif setelah kodenya dipasang).
 *
 * UNIVERSAL: nama status diambil apa adanya dari file (APPROVED BY PENGAWAS, SUBMITTED BY PENCACAH, …),
 * lalu dikelompokkan ke kategori umum (selesai, terkirim, draf, ditolak, dicabut, lainnya) supaya survei/sensus apa pun
 * bisa dibandingkan. Sisa (total − semua status) dihitung sebagai "belum".
 *
 * Progres administrasi = SPK & BAST yang sudah dibuat untuk mitra kegiatan itu (tabel dokumen_terbit).
 */
import { Hono } from 'hono';
import { db, catat, transaksi, satkerAktif, diSatker, master, type Satker } from '../db.ts';
import { bolehEkspor, PESAN_TANPA_IZIN_EKSPOR, wajibAdmin, type Env } from '../auth.ts';
import { GagalError } from '../util.ts';
import { batasiPengguna } from '../pembatas.ts';
import { bacaTabel, buatExcel } from '../excel.ts';
import { unduh } from './data.ts';
import { fasihAktif, tarikDariFasih } from '../fasih.ts';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { hitungNilaiKegiatan, kedeputianDariRo, KEDEPUTIAN, lengkapiImporLama, simpanPetugasImpor, trenKegiatan, type KomponenNilai } from '../tren.ts';

export const progres = new Hono<Env>();

/* ================= Kategori status (berlaku untuk survei apa pun) ================= */
export const KATEGORI = ['selesai', 'terkirim', 'draf', 'ditolak', 'dicabut', 'lainnya'] as const;
export type Kategori = (typeof KATEGORI)[number];
export function kategoriStatus(nama: string): Kategori {
  const n = nama.toUpperCase();
  if (/REJECT|TOLAK/.test(n)) return 'ditolak';
  if (/REVOK|CABUT|BATAL/.test(n)) return 'dicabut';
  if (/APPROV|COMPLET|EDITED|SETUJU|SELESAI|CLEAN|VALID/.test(n)) return 'selesai';
  if (/SUBMIT|KIRIM|UPLOAD/.test(n)) return 'terkirim';
  if (/DRAFT|DRAF|OPEN|BUKA|PROSES/.test(n)) return 'draf';
  return 'lainnya';
}

/* ================= Membaca file rekap ================= */
const normal = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
/** Kolom yang dikenali (alias judul kolom, sudah dinormalkan) */
const PETA: Record<string, string[]> = {
  kode_wilayah: ['kodewilayahutuh', 'kodewilayah', 'idsls', 'kodesls16', 'idwilayah'],
  kode_prov: ['kodeprov', 'kodeprovinsi', 'prov'],
  nama_prov: ['namaprov', 'namaprovinsi', 'provinsi'],
  kode_kab: ['kodekabkota', 'kodekab', 'kodekabupaten', 'kodekabkot', 'kab'],
  nama_kab: ['namakabkota', 'namakab', 'namakabupaten', 'kabupatenkota', 'kabkota'],
  kode_kec: ['kodekec', 'kodekecamatan', 'kec'],
  nama_kec: ['namakec', 'namakecamatan', 'kecamatan'],
  kode_desa: ['kodedesa', 'kodedesakel', 'kodedesakelurahan', 'desa'],
  nama_desa: ['namadesa', 'namadesakel', 'namadesakelurahan', 'desakelurahan'],
  kode_sls: ['kodesls', 'sls'],
  nama_sls: ['namasls'],
  sub_sls: ['subsls', 'kodesubsls'],
  email: ['email', 'emailpetugas', 'surel'],
  nama: ['nama', 'namapetugas', 'namapencacah', 'petugas', 'namalengkap'],
  peran: ['role', 'peran', 'jabatan', 'perantugas'],
  total: ['totalpenugasan', 'total', 'jumlahpenugasan', 'target', 'jumlahtarget', 'beban'],
};
const KOLOM_TEKS = new Set(Object.keys(PETA));
export const MAKS_BARIS = 60_000;

export type BarisProgres = {
  kode_wilayah: string; kode_kec: string; nama_kec: string; kode_desa: string; nama_desa: string;
  kode_sls: string; nama_sls: string; sub_sls: string; email: string; nama: string; peran: string;
  total: number; status: number[];
};
const angkaSel = (v: string) => {
  const t = v.trim().replace(/\s/g, '');
  if (t === '' || t === '-') return 0;
  const n = Number(t.replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : NaN;
};

/** Ubah tabel teks (judul + isi) menjadi baris progres. Melempar GagalError dengan pesan yang ramah. */
export function uraiTabel(tabel: string[][], kodeSatker: string) {
  // baris judul: baris pertama (dari 10 teratas) yang memuat kolom nama/email
  let r0 = -1;
  for (let r = 0; r < Math.min(10, tabel.length); r++) {
    const n = tabel[r].map((x) => normal(x));
    if (n.some((x) => PETA.nama.includes(x) || PETA.email.includes(x))) { r0 = r; break; }
  }
  if (r0 < 0) throw new GagalError('Kolom "Nama" atau "Email" petugas tidak ditemukan. Pastikan baris pertama file berisi judul kolom (mis. rekap dari Fasih SM).');
  const judul = tabel[r0].map((x) => x.trim().replace(/^\uFEFF/, ''));
  const indeks: Record<string, number> = {};
  judul.forEach((j, c) => {
    const n = normal(j);
    for (const [k, alias] of Object.entries(PETA)) if (!(k in indeks) && alias.includes(n)) { indeks[k] = c; return; }
  });
  const isi = tabel.slice(r0 + 1).filter((b) => b.some((x) => x.trim()));
  if (!isi.length) throw new GagalError('File tidak berisi baris data.');
  if (isi.length > MAKS_BARIS) throw new GagalError(`File terlalu besar: maksimal ${MAKS_BARIS.toLocaleString('id-ID')} baris.`);
  // kolom status = kolom lain yang isinya angka (≥ 90% baris)
  const dipakai = new Set(Object.values(indeks));
  const kolomStatus: { nama: string; c: number }[] = [];
  judul.forEach((j, c) => {
    if (dipakai.has(c) || !j) return;
    const contoh = isi.slice(0, 400);
    const ok = contoh.filter((b) => !Number.isNaN(angkaSel(b[c] ?? ''))).length;
    const berisi = contoh.filter((b) => (b[c] ?? '').trim() !== '').length;
    if (berisi && ok / contoh.length >= 0.9) kolomStatus.push({ nama: j.slice(0, 80).toUpperCase(), c });
  });
  if (!kolomStatus.length && !('total' in indeks)) throw new GagalError('Tidak ada kolom angka (status/progres) yang dikenali di file ini.');
  if (kolomStatus.length > 40) throw new GagalError('Terlalu banyak kolom status (maksimal 40).');

  // file harus milik wilayah satker ini (bila kolom provinsi/kabupaten ada)
  const peringatan: string[] = [];
  const kodeFile = (b: string[]) => {
    if ('kode_wilayah' in indeks && (b[indeks.kode_wilayah] ?? '').replace(/\D/g, '').length >= 4) return (b[indeks.kode_wilayah] ?? '').replace(/\D/g, '').slice(0, 4);
    if ('kode_prov' in indeks && 'kode_kab' in indeks) return `${(b[indeks.kode_prov] ?? '').replace(/\D/g, '').padStart(2, '0')}${(b[indeks.kode_kab] ?? '').replace(/\D/g, '').padStart(2, '0')}`;
    return '';
  };
  const contohKode = isi.slice(0, 50).map(kodeFile).filter(Boolean);
  if (contohKode.length && /^\d{4}$/.test(kodeSatker)) {
    const cocok = (k: string) => (kodeSatker.endsWith('00') ? k.slice(0, 2) === kodeSatker.slice(0, 2) : k === kodeSatker);
    const salah = contohKode.filter((k) => !cocok(k));
    if (salah.length === contohKode.length) throw new GagalError(`File ini berisi wilayah ${salah[0]}, bukan wilayah satker Anda (${kodeSatker}).`);
    if (salah.length) peringatan.push(`Sebagian baris berwilayah di luar satker ${kodeSatker} dan tetap diimpor.`);
  }

  const t = (b: string[], k: string, maks = 120) => (k in indeks ? (b[indeks[k]] ?? '').trim().slice(0, maks) : '');
  const baris: BarisProgres[] = [];
  let lewat = 0;
  for (const b of isi) {
    const nama = t(b, 'nama') || t(b, 'email');
    if (!nama) { lewat++; continue; }
    const status = kolomStatus.map(({ c }) => { const n = angkaSel(b[c] ?? ''); return Number.isNaN(n) ? 0 : n; });
    const jumlahStatus = status.reduce((s, x) => s + x, 0);
    const totalSel = 'total' in indeks ? angkaSel(b[indeks.total] ?? '') : NaN;
    baris.push({
      kode_wilayah: t(b, 'kode_wilayah', 30), kode_kec: t(b, 'kode_kec', 10), nama_kec: t(b, 'nama_kec'),
      kode_desa: t(b, 'kode_desa', 10), nama_desa: t(b, 'nama_desa'), kode_sls: t(b, 'kode_sls', 10), nama_sls: t(b, 'nama_sls'),
      sub_sls: t(b, 'sub_sls', 10), email: t(b, 'email', 150).toLowerCase(), nama, peran: t(b, 'peran', 40) || 'Petugas',
      total: Number.isNaN(totalSel) ? jumlahStatus : Math.max(totalSel, 0), status,
    });
  }
  if (!baris.length) throw new GagalError('Tidak ada baris dengan nama/email petugas.');
  if (lewat) peringatan.push(`${lewat} baris tanpa nama/email petugas dilewati.`);
  return { kolomStatus: kolomStatus.map((k) => k.nama), baris, peringatan };
}

/* ================= Ringkasan ================= */
type Ringkasan = { total: number; status: Record<string, number>; kategori: Record<Kategori | 'belum', number>; petugas: number; wilayah: number; peranUtama: string | null };
/** Total kegiatan dihitung dari peran utama (pencacah) bila file memuat beberapa peran, agar tidak terhitung ganda */
function peranUtama(baris: { peran: string }[]) {
  const daftar = [...new Set(baris.map((b) => b.peran))];
  if (daftar.length <= 1) return null;
  return daftar.find((p) => /pencacah|pcl|ppl|enumerator/i.test(p)) ?? null;
}
export function hitungRingkasan(kolom: string[], baris: BarisProgres[]): Ringkasan {
  const utama = peranUtama(baris);
  const pakai = utama ? baris.filter((b) => b.peran === utama) : baris;
  const status: Record<string, number> = Object.fromEntries(kolom.map((k) => [k, 0]));
  const kategori = { selesai: 0, terkirim: 0, draf: 0, ditolak: 0, dicabut: 0, lainnya: 0, belum: 0 };
  let total = 0;
  for (const b of pakai) {
    total += b.total;
    let isi = 0;
    b.status.forEach((n, i) => { status[kolom[i]] += n; kategori[kategoriStatus(kolom[i])] += n; isi += n; });
    kategori.belum += Math.max(0, b.total - isi);
  }
  const wilayah = new Set(pakai.map((b) => b.kode_wilayah || `${b.kode_kec || b.nama_kec}.${b.kode_desa || b.nama_desa}.${b.kode_sls || b.nama_sls}.${b.sub_sls}`)).size;
  return { total, status, kategori, petugas: new Set(baris.map((b) => b.email || b.nama.toLowerCase())).size, wilayah, peranUtama: utama };
}

/* ================= Simpan impor ================= */
const SIMPAN_RINCIAN = 3; // rincian per wilayah disimpan untuk 3 impor terakhir per kegiatan (ringkasan selalu disimpan)
export function simpanImpor(kegiatanId: number, hasil: ReturnType<typeof uraiTabel>, opsi: { sumber: 'manual' | 'fasih'; namaFile: string; oleh: string }) {
  const ringkasan = hitungRingkasan(hasil.kolomStatus, hasil.baris);
  const id = transaksi(() => {
    const r = db.prepare('INSERT INTO progres_impor (kegiatan_id, sumber, nama_file, kolom_status, ringkasan, jumlah_baris, diimpor_oleh) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(kegiatanId, opsi.sumber, opsi.namaFile.slice(0, 150), JSON.stringify(hasil.kolomStatus), JSON.stringify(ringkasan), hasil.baris.length, opsi.oleh);
    const idImpor = Number(r.lastInsertRowid);
    const st = db.prepare(`INSERT INTO progres_baris (impor_id, kode_wilayah, kode_kec, nama_kec, kode_desa, nama_desa, kode_sls, nama_sls, sub_sls, email, nama, peran, total, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const b of hasil.baris) {
      st.run(idImpor, b.kode_wilayah, b.kode_kec, b.nama_kec, b.kode_desa, b.nama_desa, b.kode_sls, b.nama_sls, b.sub_sls, b.email, b.nama, b.peran, b.total, JSON.stringify(b.status));
    }
    // ringkasan per petugas (disimpan untuk semua impor) → tren & deteksi belum turun lapangan
    simpanPetugasImpor(idImpor, kegiatanId, hasil.kolomStatus.map(kategoriStatus), hasil.baris);
    // pangkas rincian impor lama (ringkasannya tetap untuk grafik tren)
    db.prepare(`DELETE FROM progres_baris WHERE impor_id IN (
      SELECT id FROM progres_impor WHERE kegiatan_id = ? AND id NOT IN (SELECT id FROM progres_impor WHERE kegiatan_id = ? ORDER BY id DESC LIMIT ${SIMPAN_RINCIAN}))`).run(kegiatanId, kegiatanId);
    return idImpor;
  });
  nilaiUlang(kegiatanId);
  return { id, ringkasan };
}

/** Hitung ulang skor mitra kegiatan ini (dipanggil setelah impor / hapus impor). */
export function nilaiUlang(kegiatanId: number) {
  const k = db.prepare('SELECT id, nama, tanggal_mulai, tanggal_selesai FROM kegiatan WHERE id = ?').get(kegiatanId) as { id: number; nama: string; tanggal_mulai: string; tanggal_selesai: string } | undefined;
  if (!k) return;
  try {
    lengkapiImporLama(k.id, kategoriStatus);
    transaksi(() => hitungNilaiKegiatan(k, pencocokMitra()));
  } catch (e) { console.error('[nilai mitra] gagal:', (e as Error).message); }
}

/* ================= Administrasi (SPK & BAST) ================= */
type Adm = { petugas: number; spk: number; bast: number };
function administrasi(kegiatanIds: number[]): Map<number, Adm> {
  const hasil = new Map<number, Adm>();
  if (!kegiatanIds.length) return hasil;
  const ph = kegiatanIds.map(() => '?').join(',');
  const rows = db.prepare(`
    SELECT k.id AS kegiatan_id, COUNT(DISTINCT p.mitra_id) AS petugas,
      COUNT(DISTINCT CASE WHEN EXISTS (SELECT 1 FROM dokumen_terbit d WHERE d.jenis = 'spk' AND d.bulan = COALESCE(k.bulan_kegiatan, k.bulan_honor) AND d.mitra_id = p.mitra_id AND d.kegiatan_id = k.id)
                          OR EXISTS (SELECT 1 FROM nomor_dokumen n WHERE n.bulan = COALESCE(k.bulan_kegiatan, k.bulan_honor) AND n.mitra_id = p.mitra_id) THEN p.mitra_id END) AS spk,
      COUNT(DISTINCT CASE WHEN EXISTS (SELECT 1 FROM dokumen_terbit d WHERE d.jenis = 'bast' AND d.bulan = COALESCE(k.bulan_kegiatan, k.bulan_honor) AND d.mitra_id = p.mitra_id AND d.kegiatan_id = k.id) THEN p.mitra_id END) AS bast
    FROM kegiatan k LEFT JOIN penugasan p ON p.kegiatan_id = k.id
    WHERE k.id IN (${ph}) GROUP BY k.id`).all(...kegiatanIds) as (Adm & { kegiatan_id: number })[];
  for (const r of rows) hasil.set(r.kegiatan_id, { petugas: r.petugas, spk: r.spk, bast: r.bast });
  return hasil;
}

/** Dicatat saat SPK/BAST dibuat (dipanggil dari rute dokumen) */
export type TugasTerbit = { mitra_id: number; kegiatan_id: number; peran?: string; volume?: number; satuan?: string; tarif?: number; honor?: number; mak?: string | null; nomor?: string | null };
/** Catat SPK/BAST yang dibuat + salinan angkanya saat itu (honor, MAK, nomor, rincian per peran) sebagai bukti anggaran. */
export function catatDokumenTerbit(jenis: 'spk' | 'bast', bulan: string, tugas: TugasTerbit[], oleh: string) {
  // satu mitra bisa punya beberapa peran di satu kegiatan → digabung per (mitra, kegiatan)
  const gabung = new Map<string, { mitra_id: number; kegiatan_id: number; honor: number; mak: string | null; nomor: string | null; rincian: object[] }>();
  for (const t of tugas) {
    const k = `${t.mitra_id}:${t.kegiatan_id}`;
    const g = gabung.get(k) ?? { mitra_id: t.mitra_id, kegiatan_id: t.kegiatan_id, honor: 0, mak: t.mak ?? null, nomor: t.nomor ?? null, rincian: [] };
    g.honor += t.honor ?? 0;
    if (t.peran) g.rincian.push({ peran: t.peran, volume: t.volume, satuan: t.satuan, tarif: t.tarif, honor: t.honor });
    gabung.set(k, g);
  }
  const st = db.prepare(`INSERT INTO dokumen_terbit (jenis, bulan, mitra_id, kegiatan_id, oleh, honor, mak, nomor, rincian) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(jenis, bulan, mitra_id, kegiatan_id) DO UPDATE SET waktu = datetime('now','localtime'), oleh = excluded.oleh,
      honor = excluded.honor, mak = excluded.mak, nomor = excluded.nomor, rincian = excluded.rincian`);
  transaksi(() => { for (const g of gabung.values()) st.run(jenis, bulan, g.mitra_id, g.kegiatan_id, oleh, g.honor, g.mak, g.nomor, g.rincian.length ? JSON.stringify(g.rincian) : null); });
}

/* ================= Bantuan ================= */
const imporTerakhir = (kegiatanIds?: number[]) => {
  const syarat = kegiatanIds?.length ? `WHERE kegiatan_id IN (${kegiatanIds.map(() => '?').join(',')})` : '';
  return db.prepare(`SELECT * FROM progres_impor WHERE id IN (SELECT MAX(id) FROM progres_impor ${syarat} GROUP BY kegiatan_id)`).all(...(kegiatanIds ?? [])) as {
    id: number; kegiatan_id: number; sumber: string; nama_file: string; kolom_status: string; ringkasan: string; jumlah_baris: number; diimpor_oleh: string; waktu: string;
  }[];
};
/** RO dari kode MAK: 054.01.GG.2896.BMA.004.005.A.521213 → 2896.BMA.004 */
const roDariMak = (mak: string | null) => {
  const b = (mak ?? '').split('.');
  return b.length >= 6 && /^\d{4}$/.test(b[3]) ? b.slice(3, 6).join('.') : null;
};
const idKegiatan = (v: string | undefined) => {
  const id = Number(v);
  if (!Number.isInteger(id) || id <= 0) throw new GagalError('Kegiatan tidak valid.', 400);
  const k = db.prepare('SELECT * FROM kegiatan WHERE id = ? AND dihapus IS NULL').get(id) as Record<string, any> | undefined;
  if (!k) throw new GagalError('Kegiatan tidak ditemukan.', 404);
  return k;
};
/** Pencocok petugas → data mitra (email dulu, lalu nama). Rekap Fasih sering berisi email sebagai "Nama". */
function pencocokMitra() {
  const mitra = db.prepare('SELECT id, nama, email FROM mitra WHERE dihapus IS NULL').all() as { id: number; nama: string; email: string | null }[];
  const lewatEmail = new Map(mitra.filter((m) => m.email).map((m) => [m.email!.toLowerCase().trim(), m]));
  // nama hanya dipakai bila unik (banyak mitra senama)
  const jumlahNama = new Map<string, number>();
  for (const m of mitra) { const n = m.nama.toLowerCase().trim(); jumlahNama.set(n, (jumlahNama.get(n) ?? 0) + 1); }
  const lewatNama = new Map(mitra.filter((m) => jumlahNama.get(m.nama.toLowerCase().trim()) === 1).map((m) => [m.nama.toLowerCase().trim(), m]));
  return (email: string, nama: string) => (email && lewatEmail.get(email)) || lewatEmail.get(nama.toLowerCase().trim()) || lewatNama.get(nama.toLowerCase().trim()) || null;
}
const batasProgres = batasiPengguna('progres', 120, 60e3, 'Terlalu sering memuat data progres. Coba lagi sebentar lagi.');

/* ================= Daftar RO acuan & saran RO dari nama kegiatan ================= */
/**
 * Acuan RO diambil dari POK (server/data/ro-pok-2026.json — hasil baca POK TA 2026; kode RO BPS berlaku nasional).
 * Setiap RO punya alias (singkatan survei, mis. "susenas", "sakernas", "spkrt") dan teks rincian POK
 * untuk menebak RO sebuah kegiatan dari namanya. Untuk memperbarui: ganti berkas JSON-nya.
 */
type RoAcuan = { kode: string; uraian: string; kegiatan: string; kro: string; alias: string[]; teks: string };
const ACUAN_RO: RoAcuan[] = (() => {
  try {
    const f = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'ro-pok-2026.json');
    return (JSON.parse(fs.readFileSync(f, 'utf8')) as { ro: RoAcuan[] }).ro;
  } catch (e) { console.error('[progres] acuan RO tidak terbaca:', e); return []; }
})();
export const POLA_RO = /^\d{4}\.[A-Z]{3}\.\d{3}$/;
const KATA_UMUM = new Set(['survei', 'survey', 'petugas', 'honor', 'pendataan', 'lapangan', 'dan', 'untuk', 'tahun', 'kegiatan', 'bps', 'kab', 'kota', 'kabupaten',
  'data', 'pengolahan', 'pemeriksaan', 'transport', 'lokal', 'pelatihan', 'pengumpulan', 'dalam', 'rangka', 'di', 'ke', 'the', 'dengan', 'mitra', 'triwulan',
  'bulanan', 'tahunan', 'semester', 'rapat', 'koordinasi', 'konsumsi', 'perjalanan', 'pengadaan', 'paket', 'meeting', 'evaluasi', 'januari', 'februari', 'maret', 'april', 'mei', 'juni', 'juli', 'agustus', 'september', 'oktober', 'november', 'desember', 'tw']);
const token = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter((t) => t.length >= 2 && !KATA_UMUM.has(t) && !/^\d+$/.test(t));
/** singkatan dari huruf awal kata-kata (mis. "Survei Pola Konsumsi Rumah Tangga" → "spkrt") */
const singkatan = (s: string) => s.toLowerCase().replace(/publikasi\s*\/\s*laporan/g, '').replace(/[^a-z ]+/g, ' ').split(' ').filter((w) => w.length > 1 && !['dan', 'di', 'ke'].includes(w)).map((w) => w[0]).join('');
const INDEKS_RO = ACUAN_RO.map((r) => {
  const isi = `${r.uraian} ${r.teks}`.toLowerCase();
  return { r, kata: new Set(token(isi)), alias: r.alias.map((a) => a.toLowerCase()), singkat: singkatan(r.uraian) };
});
const FREKUENSI = new Map<string, number>();
for (const x of INDEKS_RO) for (const t of x.kata) FREKUENSI.set(t, (FREKUENSI.get(t) ?? 0) + 1);
/** Tebak RO dari nama kegiatan. Mengembalikan null bila tidak cukup yakin. */
export function saranRo(nama: string): { kode: string; alasan: string } | null {
  const teks = ` ${nama.toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
  const kata = token(nama);
  let terbaik: { kode: string; skor: number; alasan: string } | null = null;
  for (const x of INDEKS_RO) {
    let skor = 0; let alasan = '';
    for (const a of x.alias) if (teks.includes(` ${a} `)) { const b = a.length >= 4 ? 6 : 3; if (b > skor) { skor = b; alasan = a; } }
    if (x.singkat.length >= 3 && kata.includes(x.singkat)) { skor += 6; alasan ||= x.singkat; }
    const cocokKata = kata.filter((t) => x.kata.has(t));
    // tanpa alias/singkatan, minimal 2 kata yang cocok agar saran tidak asal
    if (!alasan && cocokKata.length < 2) continue;
    for (const t of cocokKata) skor += 2 / (FREKUENSI.get(t) ?? 1);
    if (skor > (terbaik?.skor ?? 0)) terbaik = { kode: x.r.kode, skor, alasan: alasan || cocokKata.slice(0, 3).join(', ') };
  }
  return terbaik && terbaik.skor >= 1.5 ? { kode: terbaik.kode, alasan: terbaik.alasan } : null;
}

/* ================= Rute ================= */
/** Halaman luar: semua kegiatan (tahun terpilih) + progres pendataan & administrasi, untuk dikelompokkan per RO */
/* ---- kegiatan berulang: penanda periode pada nama ---- */
const BULAN_PENUH = ['januari', 'februari', 'maret', 'april', 'mei', 'juni', 'juli', 'agustus', 'september', 'oktober', 'november', 'desember'];
const BULAN_PENDEK = ['jan', 'feb', 'mar', 'apr', 'mei', 'jun', 'jul', 'agu', 'sep', 'okt', 'nov', 'des'];
const ROMAWI: Record<string, number> = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6 };
const POLA_PERIODE = new RegExp(String.raw`\b(?:(?:triwulan|tw|subround|sr|semester|smt|periode|gelombang|tahap)\s*-?\s*(?:[ivx]+|\d)|(?:${BULAN_PENUH.join('|')}|agustus|okt|nop|nov|des|jan|feb|mar|apr|jun|jul|agu|agt|sep|sept)\b)`, 'gi');
/** Nama tampilan seri: nama asli tanpa penanda periode/tahun (huruf besar-kecil dipertahankan) */
export const namaSeri = (nama: string) => nama.replace(POLA_PERIODE, ' ').replace(/\b20\d\d\b/g, ' ').replace(/\s*[-–,(]\s*[)]?\s*$/g, '').replace(/\(\s*\)/g, '').replace(/\s+/g, ' ').trim() || nama;
export const namaTanpaPeriode = (nama: string) =>
  nama.toLowerCase().replace(POLA_PERIODE, ' ').replace(/\b20\d\d\b/g, ' ').replace(/[()\-–,.]/g, ' ').replace(/\s+/g, ' ').trim();
/** Label pendek periode: dari nama ("Triwulan II" → "TW II") atau dari bulan kegiatan ("2026-03" → "Mar") */
export function labelPeriode(nama: string, bulan: string) {
  const n = nama.toLowerCase();
  const tw = /\b(?:triwulan|tw)\s*-?\s*([ivx]+|\d)\b/.exec(n);
  if (tw) return `TW ${/\d/.test(tw[1]) ? ['', 'I', 'II', 'III', 'IV'][Number(tw[1])] ?? tw[1] : tw[1].toUpperCase()}`;
  const sr = /\b(?:subround|sr)\s*-?\s*([ivx]+|\d)\b/.exec(n);
  if (sr) return `SR ${/\d/.test(sr[1]) ? sr[1] : ROMAWI[sr[1]] ?? sr[1].toUpperCase()}`;
  const sm = /\b(?:semester|smt)\s*-?\s*([ivx]+|\d)\b/.exec(n);
  if (sm) return `Smt ${/\d/.test(sm[1]) ? sm[1] : ROMAWI[sm[1]] ?? sm[1].toUpperCase()}`;
  const dariNama = BULAN_PENUH.findIndex((b) => new RegExp(`\\b${b}\\b`).test(n));
  const m = dariNama >= 0 ? dariNama + 1 : Number(bulan.slice(5, 7));
  return m >= 1 && m <= 12 ? BULAN_PENDEK[m - 1][0].toUpperCase() + BULAN_PENDEK[m - 1].slice(1) : bulan;
}

progres.get('/progres', batasProgres, (c) => {
  const tahun = /^\d{4}$/.test(c.req.query('tahun') ?? '') ? c.req.query('tahun')! : String(new Date().getFullYear());
  const kegiatan = db.prepare(`SELECT id, nama, singkatan, jenis, tanggal_mulai, tanggal_selesai, bulan_honor, bulan_kegiatan, seri_id, mak, pok_info, ro FROM kegiatan
    WHERE dihapus IS NULL AND (substr(bulan_honor,1,4) = ? OR substr(tanggal_mulai,1,4) = ? OR substr(tanggal_selesai,1,4) = ?)
    ORDER BY tanggal_mulai DESC, id DESC`).all(tahun, tahun, tahun) as { id: number; nama: string; mak: string | null; pok_info: string | null; ro: string | null; seri_id: number | null; bulan_kegiatan: string | null; tanggal_selesai: string; [k: string]: unknown }[];
  const ids = kegiatan.map((k) => k.id);
  const impor = new Map(imporTerakhir(ids).map((i) => [i.kegiatan_id, i]));
  const adm = administrasi(ids);
  const fasih = new Map((db.prepare('SELECT kegiatan_id, survei, otomatis, terakhir, pesan FROM progres_fasih').all() as { kegiatan_id: number }[]).map((f) => [f.kegiatan_id, f]));
  // kegiatan berulang (bulanan/2 bulanan/triwulanan/semesteran) → satu kartu: lewat seri_id, atau nama yang sama tanpa penanda periode
  const kunciNama = new Map<string, number>();
  for (const k of kegiatan) if (!k.seri_id) { const n = namaTanpaPeriode(k.nama); if (n !== k.nama.toLowerCase().trim()) kunciNama.set(n, (kunciNama.get(n) ?? 0) + 1); }
  const seriDari = (k: (typeof kegiatan)[number]) => {
    if (k.seri_id) return `s${k.seri_id}`;
    const n = namaTanpaPeriode(k.nama);
    return (kunciNama.get(n) ?? 0) >= 2 ? `n:${n}` : null;
  };
  return c.json({
    tahun, fasihAktif: fasihAktif(),
    daftarRo: ACUAN_RO.map((r) => ({ kode: r.kode, uraian: r.uraian, kegiatan: r.kegiatan })),
    kegiatan: kegiatan.map((k) => {
      const i = impor.get(k.id);
      const pok = k.pok_info ? JSON.parse(k.pok_info) : null;
      // urutan: RO yang dipilih manual → dari kode MAK → saran dari nama kegiatan (belum dipakai sampai dikonfirmasi)
      const dariMak = roDariMak(k.mak ?? pok?.mak ?? null);
      const ro = k.ro ?? dariMak;
      return {
        ...k, pok_info: undefined, seri: seriDari(k), namaSeri: namaSeri(k.nama), periode: labelPeriode(k.nama, k.bulan_kegiatan ?? k.tanggal_selesai.slice(0, 7)), ro, roSumber: k.ro ? 'manual' : dariMak ? 'mak' : null,
        saranRo: ro ? null : saranRo(`${k.nama} ${k.singkatan ?? ''}`),
        progres: i ? { id: i.id, waktu: i.waktu, sumber: i.sumber, ...JSON.parse(i.ringkasan) } : null,
        administrasi: adm.get(k.id) ?? { petugas: 0, spk: 0, bast: 0 },
        fasih: fasih.get(k.id) ?? null,
      };
    }),
  });
});

/** Rincian satu kegiatan: status, baris per wilayah/petugas (impor terakhir), riwayat impor, administrasi */
progres.get('/progres/kegiatan/:id', batasProgres, (c) => {
  const k = idKegiatan(c.req.param('id'));
  const riwayat = (db.prepare('SELECT id, waktu, sumber, nama_file, jumlah_baris, diimpor_oleh, ringkasan FROM progres_impor WHERE kegiatan_id = ? ORDER BY id DESC LIMIT 60').all(k.id) as { ringkasan: string }[])
    .map((r) => ({ ...r, ringkasan: JSON.parse(r.ringkasan) }));
  const akhir = imporTerakhir([k.id])[0];
  const kolom: string[] = akhir ? JSON.parse(akhir.kolom_status) : [];
  const baris = akhir
    ? (db.prepare('SELECT kode_wilayah, kode_kec, nama_kec, kode_desa, nama_desa, kode_sls, nama_sls, sub_sls, email, nama, peran, total, status FROM progres_baris WHERE impor_id = ?').all(akhir.id) as Record<string, any>[])
      .map((b) => [b.kode_wilayah, b.kode_kec, b.nama_kec, b.kode_desa, b.nama_desa, b.kode_sls, b.nama_sls, b.sub_sls, b.email, b.nama, b.peran, b.total, JSON.parse(b.status)])
    : [];
  // tautkan petugas ke data mitra (lewat email, lalu nama) supaya namanya tampil & profilnya bisa dibuka
  const cari = pencocokMitra();
  const petugasMitra: Record<string, { id: number; nama: string }> = {};
  for (const b of baris) {
    const kunci = (b[8] as string) || (b[9] as string).toLowerCase().trim();
    const m = cari(b[8] as string, b[9] as string);
    if (m) petugasMitra[kunci] = { id: m.id, nama: m.nama };
  }
  // administrasi per mitra kegiatan ini (SPK/BAST dibuat per bulan pelaksanaan kegiatan)
  const bulanSpk = k.bulan_kegiatan || k.bulan_honor;
  const adm = db.prepare(`
    SELECT p.mitra_id, m.nama, GROUP_CONCAT(DISTINCT p.peran) AS peran, SUM(p.volume * p.tarif) AS honor,
      (SELECT MAX(waktu) FROM dokumen_terbit d WHERE d.jenis = 'spk' AND d.bulan = ? AND d.mitra_id = p.mitra_id AND d.kegiatan_id = ?) AS spk,
      (SELECT 1 FROM nomor_dokumen n WHERE n.bulan = ? AND n.mitra_id = p.mitra_id) AS bernomor,
      (SELECT MAX(waktu) FROM dokumen_terbit d WHERE d.jenis = 'bast' AND d.bulan = ? AND d.mitra_id = p.mitra_id AND d.kegiatan_id = ?) AS bast
    FROM penugasan p JOIN mitra m ON m.id = p.mitra_id WHERE p.kegiatan_id = ? GROUP BY p.mitra_id ORDER BY m.nama`)
    .all(bulanSpk, k.id, bulanSpk, bulanSpk, k.id, k.id) as { spk: string | null; bernomor: number | null }[];
  const fasih = db.prepare('SELECT survei, periode, otomatis, terakhir, pesan FROM progres_fasih WHERE kegiatan_id = ?').get(k.id) ?? null;
  // periode lain dari kegiatan berulang yang sama (untuk pindah bulan/triwulan di halaman rincian)
  const kunci = namaTanpaPeriode(k.nama);
  const tahunK = String(k.tanggal_mulai).slice(0, 4);
  const saudara = (k.seri_id
    ? db.prepare('SELECT id, nama, bulan_kegiatan, tanggal_mulai, tanggal_selesai FROM kegiatan WHERE seri_id = ? AND dihapus IS NULL').all(k.seri_id)
    : kunci !== String(k.nama).toLowerCase().trim()
      ? (db.prepare("SELECT id, nama, bulan_kegiatan, tanggal_mulai, tanggal_selesai FROM kegiatan WHERE seri_id IS NULL AND dihapus IS NULL AND substr(tanggal_mulai,1,4) = ?").all(tahunK) as { nama: string }[])
          .filter((x) => namaTanpaPeriode(x.nama) === kunci)
      : []) as { id: number; nama: string; bulan_kegiatan: string | null; tanggal_mulai: string; tanggal_selesai: string }[];
  const seri = saudara.length > 1 ? saudara.sort((a, b) => a.tanggal_mulai.localeCompare(b.tanggal_mulai))
    .map((x) => ({ id: x.id, periode: labelPeriode(x.nama, x.bulan_kegiatan ?? x.tanggal_selesai.slice(0, 7)) })) : [];
  return c.json({
    seri, namaSeri: seri.length ? namaSeri(String(k.nama)) : null,
    kegiatan: { id: k.id, nama: k.nama, singkatan: k.singkatan, jenis: k.jenis, tanggal_mulai: k.tanggal_mulai, tanggal_selesai: k.tanggal_selesai, bulan_honor: k.bulan_honor, bulan_spk: bulanSpk, mak: k.mak, satuan: k.satuan },
    impor: akhir ? { id: akhir.id, waktu: akhir.waktu, sumber: akhir.sumber, nama_file: akhir.nama_file, oleh: akhir.diimpor_oleh, ringkasan: JSON.parse(akhir.ringkasan) } : null,
    kolom: kolom.map((nama) => ({ nama, kategori: kategoriStatus(nama) })),
    baris, petugasMitra, riwayat,
    administrasi: adm.map((a) => ({ ...a, spk: a.spk ?? (a.bernomor ? 'bernomor' : null), bernomor: undefined })),
    fasih, fasihAktif: fasihAktif(),
  });
});

/** Tren progres per petugas (time series) + deteksi petugas yang terindikasi belum turun lapangan */
progres.get('/progres/kegiatan/:id/tren', batasProgres, (c) => {
  const k = idKegiatan(c.req.param('id'));
  lengkapiImporLama(k.id, kategoriStatus);
  const t = trenKegiatan({ id: k.id, tanggal_mulai: String(k.tanggal_mulai), tanggal_selesai: String(k.tanggal_selesai) });
  const cari = pencocokMitra();
  const petugas = t.petugas.map((p) => ({ ...p, mitra_id: cari(p.email ?? '', p.nama)?.id ?? null }));
  catat(c.get('pengguna').nama, 'Lihat tren progres petugas', `${k.nama}: ${petugas.length} petugas`);
  return c.json({ ...t, petugas, kegiatan: { id: k.id, nama: k.nama, tanggal_mulai: k.tanggal_mulai, tanggal_selesai: k.tanggal_selesai } });
});

/** Penilaian mitra pada satu kegiatan: skor otomatis (progres) + penilaian manual admin/operator → skor gabungan.
    Semua petugas mitra kegiatan ini ikut tampil (agar bisa dinilai manual walau belum ada data progres). */
function daftarNilaiKegiatan(k: { id: number } | Record<string, any>, sayaId: number) {
  if (!(db.prepare('SELECT 1 FROM nilai_mitra WHERE kegiatan_id = ? LIMIT 1').get(k.id)) && db.prepare('SELECT 1 FROM progres_impor WHERE kegiatan_id = ? LIMIT 1').get(k.id)) nilaiUlang(k.id);
  const mitraIds = db.prepare(`SELECT mitra_id FROM penugasan WHERE kegiatan_id = ? UNION SELECT mitra_id FROM nilai_mitra WHERE kegiatan_id = ?
    UNION SELECT mitra_id FROM nilai_manual WHERE kegiatan_id = ?`).all(k.id, k.id, k.id) as { mitra_id: number }[];
  const otomatis = new Map((db.prepare('SELECT mitra_id, peran, skor, komponen FROM nilai_mitra WHERE kegiatan_id = ? ORDER BY skor DESC').all(k.id) as { mitra_id: number; peran: string; skor: number; komponen: string }[])
    .reverse().map((r) => [r.mitra_id, { peran: r.peran, skor: r.skor, komponen: JSON.parse(r.komponen) as KomponenNilai }]));
  const manual = db.prepare('SELECT mitra_id, penilai_id, penilai_nama, ketepatan, kualitas, sikap, nilai, catatan, diubah FROM nilai_manual WHERE kegiatan_id = ? ORDER BY diubah DESC').all(k.id) as
    { mitra_id: number; penilai_id: number; penilai_nama: string; ketepatan: number; kualitas: number; sikap: number; nilai: number; catatan: string | null; diubah: string }[];
  const gab = new Map((db.prepare('SELECT mitra_id, skor, manual FROM nilai_gabungan WHERE kegiatan_id = ?').all(k.id) as { mitra_id: number; skor: number; manual: number | null }[]).map((r) => [r.mitra_id, r]));
  return mitraIds.map(({ mitra_id }) => {
    const m = db.prepare(`SELECT m.nama, m.sobat_id, m.email, m.kecamatan, (SELECT GROUP_CONCAT(DISTINCT p.peran) FROM penugasan p WHERE p.kegiatan_id = ? AND p.mitra_id = m.id) AS peran_tugas
      FROM mitra m WHERE m.id = ?`).get(k.id, mitra_id) as { nama: string; sobat_id: string | null; email: string | null; kecamatan: string | null; peran_tugas: string | null } | undefined;
    if (!m) return null;
    const o = otomatis.get(mitra_id);
    const mn = manual.filter((x) => x.mitra_id === mitra_id);
    const g = gab.get(mitra_id);
    return {
      mitra_id, nama: m.nama, sobat_id: m.sobat_id, email: m.email, kecamatan: m.kecamatan, peran: o?.peran || m.peran_tugas || '',
      otomatis: o?.skor ?? null, komponen: o?.komponen ?? null,
      manual: g?.manual ?? null, bintang: mn.length ? Math.round((mn.reduce((a, x) => a + x.nilai, 0) / mn.length) * 10) / 10 : null,
      penilaian: mn.map((x) => ({ ...x, milikSaya: x.penilai_id === sayaId })),
      skor: g?.skor ?? null,
    };
  }).filter(<T,>(x: T | null): x is T => x !== null)
    .sort((a, b) => (b.skor ?? -1) - (a.skor ?? -1) || a.nama.localeCompare(b.nama))
    .map((r, i) => ({ ...r, peringkat: r.skor !== null ? i + 1 : null }));
}
progres.get('/progres/kegiatan/:id/nilai', batasProgres, (c) => {
  const k = idKegiatan(c.req.param('id'));
  const saya = c.get('pengguna');
  const rows = daftarNilaiKegiatan(k, saya.id);
  return c.json({ nilai: rows, bobot: { kecepatan: 40, frekuensi: 30, volumeCepat: 30, otomatis: 70, manual: 30 }, bolehMenilai: saya.peran === 'admin' || saya.peran === 'operator' });
});

/** Penilaian manual (admin & operator): 1–5 untuk ketepatan waktu, kualitas data, sikap/komunikasi + catatan.
    Satu penilaian per penilai per mitra per kegiatan; disimpan ulang = diperbarui. */
const ASPEK = ['ketepatan', 'kualitas', 'sikap'] as const;
function hanyaPenilai(c: { get: (k: 'pengguna') => { peran: string } }) {
  if (!['admin', 'operator'].includes(c.get('pengguna').peran)) throw new GagalError('Penilaian manual hanya untuk admin dan operator.', 403);
}
progres.put('/progres/kegiatan/:id/nilai/:mitra', async (c) => {
  hanyaPenilai(c);
  const k = idKegiatan(c.req.param('id'));
  const mitraId = Number(c.req.param('mitra'));
  const m = db.prepare('SELECT id, nama FROM mitra WHERE id = ? AND dihapus IS NULL').get(mitraId) as { id: number; nama: string } | undefined;
  if (!m) throw new GagalError('Mitra tidak ditemukan.', 404);
  const ikut = db.prepare('SELECT 1 FROM penugasan WHERE kegiatan_id = ? AND mitra_id = ? UNION SELECT 1 FROM nilai_mitra WHERE kegiatan_id = ? AND mitra_id = ?').get(k.id, m.id, k.id, m.id);
  if (!ikut) throw new GagalError('Mitra ini tidak bertugas di kegiatan ini.');
  const b = await c.req.json().catch(() => ({})) as Record<string, unknown>;
  const v = ASPEK.map((a) => {
    const n = Number(b[a]);
    if (!Number.isInteger(n) || n < 1 || n > 5) throw new GagalError('Setiap aspek dinilai 1 sampai 5 bintang.');
    return n;
  });
  const catatan = b.catatan == null ? null : String(b.catatan).trim().slice(0, 500) || null;
  const nilai = Math.round((v.reduce((a, x) => a + x, 0) / v.length) * 100) / 100;
  const p = c.get('pengguna');
  db.prepare(`INSERT INTO nilai_manual (kegiatan_id, mitra_id, penilai_id, penilai_nama, ketepatan, kualitas, sikap, nilai, catatan)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (kegiatan_id, mitra_id, penilai_id) DO UPDATE SET penilai_nama = excluded.penilai_nama, ketepatan = excluded.ketepatan,
      kualitas = excluded.kualitas, sikap = excluded.sikap, nilai = excluded.nilai, catatan = excluded.catatan, diubah = datetime('now','localtime')`)
    .run(k.id, m.id, p.id, p.nama, v[0], v[1], v[2], nilai, catatan);
  catat(p.nama, 'Nilai mitra', `${m.nama} di ${k.nama}: ${nilai}/5 (tepat waktu ${v[0]}, kualitas ${v[1]}, sikap ${v[2]})`);
  return c.json({ ok: true, nilai });
});
progres.delete('/progres/kegiatan/:id/nilai/:mitra', (c) => {
  hanyaPenilai(c);
  const k = idKegiatan(c.req.param('id'));
  const p = c.get('pengguna');
  const r = db.prepare('DELETE FROM nilai_manual WHERE kegiatan_id = ? AND mitra_id = ? AND penilai_id = ?').run(k.id, Number(c.req.param('mitra')), p.id);
  if (r.changes) catat(p.nama, 'Hapus nilai mitra', `${k.nama} · mitra #${c.req.param('mitra')}`);
  return c.json({ ok: true });
});

/** Mitra unggulan: rata-rata skor dari semua kegiatan yang dinilai — umum atau per Kedeputian */
function daftarUnggulan(tahun: number, dep: string, peran: string) {
  // skor gabungan = 70% otomatis (progres) + 30% penilaian manual admin/operator (lihat view nilai_gabungan)
  const rows = db.prepare(`SELECT n.mitra_id, COALESCE((SELECT GROUP_CONCAT(DISTINCT p.peran) FROM penugasan p WHERE p.kegiatan_id = n.kegiatan_id AND p.mitra_id = n.mitra_id), '') AS peran,
      n.skor, n.otomatis, n.manual, k.id AS kegiatan_id, k.nama AS kegiatan, k.ro, k.mak, k.pok_info,
      m.nama, m.sobat_id, m.email, m.kecamatan, m.status
    FROM nilai_gabungan n JOIN kegiatan k ON k.id = n.kegiatan_id JOIN mitra m ON m.id = n.mitra_id
    WHERE k.dihapus IS NULL AND m.dihapus IS NULL AND (substr(k.tanggal_mulai,1,4) = ? OR substr(k.tanggal_selesai,1,4) = ?)`).all(String(tahun), String(tahun)) as
    { mitra_id: number; peran: string; skor: number; otomatis: number | null; manual: number | null; kegiatan_id: number; kegiatan: string; ro: string | null; mak: string | null; pok_info: string | null; nama: string; sobat_id: string | null; email: string | null; kecamatan: string | null; status: string }[];
  const peta = new Map<number, { mitra_id: number; nama: string; sobat_id: string | null; email: string | null; kecamatan: string | null; status: string; skor: number[]; kegiatan: { id: number; nama: string; skor: number; otomatis: number | null; manual: number | null; peran: string }[]; kedeputian: Set<string> }>();
  for (const r of rows) {
    const ro = r.ro ?? roDariMak(r.mak ?? (r.pok_info ? JSON.parse(r.pok_info).mak : null));
    const d = kedeputianDariRo(ro);
    if (dep && d?.kode !== dep) continue;
    if (peran && !r.peran.split(',').includes(peran)) continue;
    const g = peta.get(r.mitra_id) ?? { mitra_id: r.mitra_id, nama: r.nama, sobat_id: r.sobat_id, email: r.email, kecamatan: r.kecamatan, status: r.status, skor: [], kegiatan: [], kedeputian: new Set() };
    g.skor.push(r.skor); g.kegiatan.push({ id: r.kegiatan_id, nama: r.kegiatan, skor: r.skor, otomatis: r.otomatis, manual: r.manual, peran: r.peran });
    if (d) g.kedeputian.add(d.nama);
    peta.set(r.mitra_id, g);
  }
  const daftar = [...peta.values()].map((g) => {
    const rata = g.skor.reduce((a, b) => a + b, 0) / g.skor.length;
    // sedikit penyesuaian: mitra yang dinilai di banyak kegiatan lebih meyakinkan
    const nilai = rata * (0.85 + 0.15 * Math.min(1, g.skor.length / 3));
    return { ...g, kedeputian: [...g.kedeputian], rata: Math.round(rata * 10) / 10, nilai: Math.round(nilai * 10) / 10, jumlahKegiatan: g.skor.length, skor: undefined };
  }).sort((a, b) => b.nilai - a.nilai);
  const ambangAtas = daftar.length ? daftar[Math.max(0, Math.ceil(daftar.length * 0.2) - 1)].nilai : 0;
  return daftar.map((m, i) => ({ ...m, peringkat: i + 1, unggulan: m.nilai >= Math.max(65, ambangAtas) }));
}
progres.get('/progres/unggulan', batasProgres, (c) => {
  const tahun = Number(c.req.query('tahun')) || new Date().getFullYear();
  const dep = c.req.query('kedeputian') || '';
  const mitra = daftarUnggulan(tahun, dep, c.req.query('peran') || '');
  catat(c.get('pengguna').nama, 'Lihat mitra unggulan', `${tahun}${dep ? ` · ${dep}` : ''}: ${mitra.length} mitra`);
  return c.json({ tahun, kedeputianDipilih: dep || null, kedeputian: KEDEPUTIAN.map(({ kode, nama }) => ({ kode, nama })), mitra });
});

/* ---------- Ekspor penilaian (untuk diunggah kembali ke web Manajemen Mitra BPS) ----------
   Judul kolom di BARIS PERTAMA (tanpa judul laporan) agar mudah dipetakan saat unggah.
   Nilai tersedia dalam skala 0–100 dan 1–5. */
const skala5 = (skor: number | null) => (skor === null ? null : Math.max(1, Math.min(5, Math.round(1 + skor / 25))));
const rata = (v: number[]) => (v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10 : null);

progres.get('/progres/kegiatan/:id/nilai/excel', batasProgres, async (c) => {
  const p = c.get('pengguna');
  if (!bolehEkspor(p)) throw new GagalError(PESAN_TANPA_IZIN_EKSPOR, 403);
  const k = idKegiatan(c.req.param('id'));
  const rows = daftarNilaiKegiatan(k, p.id).filter((r) => r.skor !== null || c.req.query('semua') === '1').map((r) => ({
    peringkat: r.peringkat, sobat_id: r.sobat_id ?? '', nama: r.nama, email: r.email ?? '', posisi: r.peran, kegiatan: k.nama,
    nilai100: r.skor, nilai5: skala5(r.skor), otomatis: r.otomatis, manual: r.manual,
    ketepatan: rata(r.penilaian.map((x) => x.ketepatan)), kualitas: rata(r.penilaian.map((x) => x.kualitas)), sikap: rata(r.penilaian.map((x) => x.sikap)),
    penilai: r.penilaian.map((x) => x.penilai_nama).join(', '),
    catatan: r.penilaian.filter((x) => x.catatan).map((x) => `${x.penilai_nama}: ${x.catatan}`).join(' | '),
  }));
  const buf = await buatExcel('Penilaian Mitra', [
    { judul: 'Peringkat', kunci: 'peringkat', lebar: 10 }, { judul: 'Sobat ID', kunci: 'sobat_id', lebar: 16 }, { judul: 'Nama', kunci: 'nama', lebar: 28 },
    { judul: 'Email', kunci: 'email', lebar: 28 }, { judul: 'Posisi', kunci: 'posisi', lebar: 12 }, { judul: 'Kegiatan', kunci: 'kegiatan', lebar: 30 },
    { judul: 'Nilai (0-100)', kunci: 'nilai100', lebar: 12 }, { judul: 'Nilai (1-5)', kunci: 'nilai5', lebar: 11 },
    { judul: 'Skor Otomatis', kunci: 'otomatis', lebar: 13 }, { judul: 'Skor Manual', kunci: 'manual', lebar: 12 },
    { judul: 'Ketepatan Waktu (1-5)', kunci: 'ketepatan', lebar: 14 }, { judul: 'Kualitas Data (1-5)', kunci: 'kualitas', lebar: 14 },
    { judul: 'Sikap & Komunikasi (1-5)', kunci: 'sikap', lebar: 14 }, { judul: 'Penilai', kunci: 'penilai', lebar: 24 }, { judul: 'Catatan', kunci: 'catatan', lebar: 40 },
  ], rows);
  catat(p.nama, 'Unduh penilaian mitra', `${k.nama}: ${rows.length} mitra`);
  return unduh(c, buf, `Penilaian Mitra ${k.nama}.xlsx`);
});

progres.get('/progres/unggulan/excel', batasProgres, async (c) => {
  const p = c.get('pengguna');
  if (!bolehEkspor(p)) throw new GagalError(PESAN_TANPA_IZIN_EKSPOR, 403);
  const tahun = Number(c.req.query('tahun')) || new Date().getFullYear();
  const dep = c.req.query('kedeputian') || '';
  const nmDep = KEDEPUTIAN.find((d) => d.kode === dep)?.nama;
  const rows = daftarUnggulan(tahun, dep, '').map((m) => ({
    peringkat: m.peringkat, sobat_id: m.sobat_id ?? '', nama: m.nama, email: m.email ?? '', kecamatan: m.kecamatan ?? '',
    nilai100: m.nilai, nilai5: skala5(m.nilai), rata: m.rata, jumlah: m.jumlahKegiatan, unggulan: m.unggulan ? 'Ya' : 'Tidak',
    kedeputian: m.kedeputian.join(', '), kegiatan: m.kegiatan.map((k) => `${k.nama} (${k.skor})`).join('; '),
  }));
  const buf = await buatExcel('Penilaian Mitra', [
    { judul: 'Peringkat', kunci: 'peringkat', lebar: 10 }, { judul: 'Sobat ID', kunci: 'sobat_id', lebar: 16 }, { judul: 'Nama', kunci: 'nama', lebar: 28 },
    { judul: 'Email', kunci: 'email', lebar: 28 }, { judul: 'Kecamatan', kunci: 'kecamatan', lebar: 18 },
    { judul: 'Nilai (0-100)', kunci: 'nilai100', lebar: 12 }, { judul: 'Nilai (1-5)', kunci: 'nilai5', lebar: 11 }, { judul: 'Rata-rata Skor', kunci: 'rata', lebar: 12 },
    { judul: 'Jumlah Kegiatan Dinilai', kunci: 'jumlah', lebar: 12 }, { judul: 'Unggulan', kunci: 'unggulan', lebar: 10 },
    { judul: 'Kedeputian', kunci: 'kedeputian', lebar: 26 }, { judul: 'Kegiatan (skor)', kunci: 'kegiatan', lebar: 50 },
  ], rows);
  catat(p.nama, 'Unduh mitra unggulan', `${tahun}${nmDep ? ` · ${nmDep}` : ''}: ${rows.length} mitra`);
  return unduh(c, buf, `Penilaian Mitra ${tahun}${nmDep ? ` ${nmDep}` : ''}.xlsx`);
});

/** Impor manual file rekap (CSV/Excel) untuk satu kegiatan */
progres.post('/progres/kegiatan/:id/impor', async (c) => {
  const k = idKegiatan(c.req.param('id'));
  const form = await c.req.formData().catch(() => null);
  const f = form?.get('file');
  if (!(f instanceof File)) throw new GagalError('Pilih file rekap (CSV atau Excel) terlebih dahulu.');
  if (f.size > 20 * 1024 * 1024) throw new GagalError('Ukuran file maksimal 20 MB.');
  const tabel = await bacaTabel(await f.arrayBuffer(), f.name, { baris: MAKS_BARIS, kolom: 80 });
  const hasil = uraiTabel(tabel, satkerAktif()!.kode);
  const p = c.get('pengguna');
  const { id, ringkasan } = simpanImpor(k.id, hasil, { sumber: 'manual', namaFile: f.name, oleh: p.nama });
  catat(p.nama, 'Impor progres kegiatan', `${k.nama} — ${f.name.slice(0, 80)} (${hasil.baris.length} baris)`);
  return c.json({ ok: true, id, ringkasan, kolom: hasil.kolomStatus, peringatan: hasil.peringatan });
});

/** Tetapkan RO kegiatan (untuk pengelompokan). null = kembali otomatis dari kode MAK. */
progres.put('/progres/kegiatan/:id/ro', async (c) => {
  const k = idKegiatan(c.req.param('id'));
  const b = await c.req.json().catch(() => ({}));
  const ro = b.ro === null || b.ro === '' ? null : String(b.ro ?? '').trim().toUpperCase();
  if (ro !== null && !POLA_RO.test(ro)) throw new GagalError('Kode RO tidak valid. Contoh: 2906.BMA.006');
  db.prepare("UPDATE kegiatan SET ro = ?, diubah = datetime('now','localtime') WHERE id = ?").run(ro, k.id);
  catat(c.get('pengguna').nama, 'Atur RO kegiatan', `${k.nama}: ${ro ?? 'otomatis'}`);
  return c.json({ ok: true });
});

/** Hapus satu impor (mis. salah file). Admin, atau yang mengimpornya. */
progres.delete('/progres/impor/:id', (c) => {
  const id = Number(c.req.param('id'));
  const i = db.prepare('SELECT i.*, k.nama AS kegiatan FROM progres_impor i JOIN kegiatan k ON k.id = i.kegiatan_id WHERE i.id = ?').get(id) as { diimpor_oleh: string; kegiatan: string; waktu: string } | undefined;
  if (!i) throw new GagalError('Data impor tidak ditemukan.', 404);
  const p = c.get('pengguna');
  if (p.peran !== 'admin' && i.diimpor_oleh !== p.nama) throw new GagalError('Hanya admin atau pengimpor yang dapat menghapus data impor ini.', 403);
  db.prepare('DELETE FROM progres_impor WHERE id = ?').run(id);
  nilaiUlang((i as unknown as { kegiatan_id: number }).kegiatan_id);
  catat(p.nama, 'Hapus impor progres', `${i.kegiatan} (${i.waktu})`);
  return c.json({ ok: true });
});

/** Unduh progres kegiatan (Excel), tercatat */
progres.get('/progres/kegiatan/:id/excel', async (c) => {
  if (!bolehEkspor(c.get('pengguna'))) throw new GagalError(PESAN_TANPA_IZIN_EKSPOR, 403);
  const k = idKegiatan(c.req.param('id'));
  const akhir = imporTerakhir([k.id])[0];
  if (!akhir) throw new GagalError('Belum ada data progres untuk kegiatan ini.');
  const kol: string[] = JSON.parse(akhir.kolom_status);
  const rows = (db.prepare('SELECT * FROM progres_baris WHERE impor_id = ? ORDER BY nama, kode_kec, kode_desa, kode_sls').all(akhir.id) as Record<string, any>[]).map((b) => {
    const st: number[] = JSON.parse(b.status);
    const o: Record<string, unknown> = { ...b };
    kol.forEach((n, i) => { o['s' + i] = st[i]; });
    const selesai = st.reduce((s, n, i) => s + (['selesai', 'terkirim'].includes(kategoriStatus(kol[i])) ? n : 0), 0);
    o.persen = b.total ? Math.round((selesai / b.total) * 1000) / 10 : 0;
    return o;
  });
  const buf = await buatExcel('Progres', [
    { judul: 'Kecamatan', kunci: 'nama_kec', lebar: 18 }, { judul: 'Desa', kunci: 'nama_desa', lebar: 20 }, { judul: 'SLS', kunci: 'nama_sls', lebar: 18 },
    { judul: 'Sub SLS', kunci: 'sub_sls', lebar: 8 }, { judul: 'Petugas', kunci: 'nama', lebar: 26 }, { judul: 'Email', kunci: 'email', lebar: 26 }, { judul: 'Peran', kunci: 'peran', lebar: 12 },
    { judul: 'Total', kunci: 'total', lebar: 9 }, ...kol.map((n, i) => ({ judul: n, kunci: 's' + i, lebar: 14 })), { judul: '% terkirim', kunci: 'persen', lebar: 11 },
  ], rows, `Progres ${k.nama} — data ${akhir.waktu}`);
  catat(c.get('pengguna').nama, 'Unduh progres kegiatan', `${k.nama} (${rows.length} baris)`);
  return unduh(c, buf, `Progres ${String(k.nama).slice(0, 60)}.xlsx`);
});

/** Contoh format file impor manual */
progres.get('/progres/contoh', (c) => {
  const isi = [
    'Kode Wilayah (Utuh);Kode Prov;Nama Prov;Kode Kab/Kota;Nama Kab/Kota;Kode Kec;Nama Kec;Kode Desa;Nama Desa;Kode SLS;Nama SLS;Sub SLS;Email;Nama;Role;Total Penugasan;APPROVED BY PENGAWAS;SUBMITTED BY PENCACAH;DRAFT;REJECTED BY PENGAWAS',
    `"${satkerAktif()!.kode}010001000100";"${satkerAktif()!.kode.slice(0, 2)}";"PROVINSI";"${satkerAktif()!.kode.slice(2)}";"KABUPATEN";"010";"KECAMATAN A";"001";"DESA B";"0001";"RT 001";"00";"petugas@contoh.id";"Nama Petugas";"Pencacah";"20";"12";"5";"2";"1"`,
  ].join('\r\n');
  return unduh(c, new TextEncoder().encode('\uFEFF' + isi), 'Contoh Impor Progres.csv', 'text/csv; charset=utf-8');
});

/* ---------- Fasih SM (prototipe) ---------- */
progres.put('/progres/kegiatan/:id/fasih', wajibAdmin, async (c) => {
  const k = idKegiatan(c.req.param('id'));
  const b = await c.req.json().catch(() => ({}));
  const survei = typeof b.survei === 'string' ? b.survei.trim().slice(0, 120) : '';
  const periode = typeof b.periode === 'string' ? b.periode.trim().slice(0, 60) : '';
  const otomatis = b.otomatis ? 1 : 0;
  db.prepare(`INSERT INTO progres_fasih (kegiatan_id, survei, periode, otomatis) VALUES (?, ?, ?, ?)
    ON CONFLICT(kegiatan_id) DO UPDATE SET survei = excluded.survei, periode = excluded.periode, otomatis = excluded.otomatis`).run(k.id, survei, periode, otomatis);
  catat(c.get('pengguna').nama, 'Atur tarikan Fasih SM', `${k.nama}: ${survei || '-'}${otomatis ? ' (otomatis)' : ''}`);
  return c.json({ ok: true });
});

async function tarikSatuKegiatan(kegiatanId: number, oleh: string) {
  const f = db.prepare('SELECT survei, periode FROM progres_fasih WHERE kegiatan_id = ?').get(kegiatanId) as { survei: string; periode: string } | undefined;
  try {
    const tabel = await tarikDariFasih({ survei: f?.survei ?? '', periode: f?.periode ?? '' });
    const hasil = uraiTabel(tabel, satkerAktif()!.kode);
    const r = simpanImpor(kegiatanId, hasil, { sumber: 'fasih', namaFile: `Fasih SM ${f?.survei ?? ''}`, oleh });
    db.prepare("UPDATE progres_fasih SET terakhir = datetime('now','localtime'), pesan = ? WHERE kegiatan_id = ?").run(`Berhasil: ${hasil.baris.length} baris`, kegiatanId);
    return r;
  } catch (e) {
    db.prepare(`INSERT INTO progres_fasih (kegiatan_id, pesan) VALUES (?, ?) ON CONFLICT(kegiatan_id) DO UPDATE SET pesan = excluded.pesan`).run(kegiatanId, (e as Error).message.slice(0, 300));
    throw e;
  }
}
progres.post('/progres/kegiatan/:id/fasih/tarik', async (c) => {
  const k = idKegiatan(c.req.param('id'));
  const p = c.get('pengguna');
  const r = await tarikSatuKegiatan(k.id, p.nama);
  catat(p.nama, 'Tarik progres dari Fasih SM', k.nama);
  return c.json({ ok: true, ...r });
});

/** Tugas berkala: tarik otomatis semua kegiatan yang disetel "otomatis" (hanya bila Fasih aktif) */
export async function tarikFasihOtomatis() {
  if (!fasihAktif()) return;
  for (const st of master.prepare("SELECT id, kode, nama, status FROM satker WHERE status = 'aktif'").all() as Satker[]) {
    await diSatker(st, async () => {
      const daftar = db.prepare('SELECT f.kegiatan_id FROM progres_fasih f JOIN kegiatan k ON k.id = f.kegiatan_id WHERE f.otomatis = 1 AND k.dihapus IS NULL AND f.survei <> \'\'').all() as { kegiatan_id: number }[];
      for (const d of daftar) await tarikSatuKegiatan(d.kegiatan_id, 'Tarikan otomatis Fasih SM').catch((e) => console.error(`[fasih ${st.kode}] kegiatan ${d.kegiatan_id}:`, (e as Error).message));
    });
  }
}
