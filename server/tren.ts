/**
 * TREN PROGRES PER PETUGAS & PENILAIAN MITRA
 *
 * Setiap kali progres sebuah kegiatan diimpor (manual / Fasih SM), ringkasan per petugas disimpan di
 * `progres_petugas` (tidak dipangkas). Dari deret waktu itu:
 *  1. Deteksi petugas yang terindikasi BELUM TURUN LAPANGAN (seperti EWS SE2026):
 *     - belum_mulai : belum ada satu pun assignment yang dibuka/dikirim padahal kegiatan sudah berjalan
 *     - stagnan     : tidak ada kemajuan beberapa hari terakhir
 *     - lambat      : jauh di bawah target menurut waktu yang sudah berjalan
 *     - lonjakan    : (penanda) kiriman melonjak dalam sehari setelah lama diam — perlu dicek
 *  2. Penilaian mitra per kegiatan (`nilai_mitra`): kecepatan submit, frekuensi submit, dan jumlah
 *     assignment yang dikirim dalam kurun waktu cepat (paruh pertama periode) → skor 0–100.
 *     Mitra unggulan = rata-rata skor tertinggi, umum maupun per Kedeputian.
 *
 * Ambang batas ada di AMBANG di bawah ini.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, transaksi } from './db.ts';

export const AMBANG = {
  /** belum_mulai bila belum ada kegiatan sama sekali setelah sekian hari sejak mulai */
  hariBelumMulai: 2,
  /** stagnan bila tidak ada kemajuan selama sekian hari (butuh ≥ 2 impor) */
  hariStagnan: 3,
  /** lambat bila capaian < rasio × harapan (harapan = target × porsi waktu berjalan) */
  rasioLambat: 0.7,
  /** penilaian: "waktu cepat" = porsi pertama periode kegiatan */
  porsiCepat: 0.5,
  /** lonjakan bila dalam sehari bertambah ≥ porsi target setelah ≥ 2 hari tanpa kemajuan */
  porsiLonjakan: 0.6,
};

export type KategoriPetugas = { selesai: number; terkirim: number; draf: number; ditolak: number; belum: number };
type BarisImpor = { email: string; nama: string; peran: string; total: number; status: number[]; kode_wilayah?: string; kode_sls?: string; nama_sls?: string; sub_sls?: string };

const kunciPetugas = (email: string, nama: string) => (email || '').toLowerCase().trim() || nama.toLowerCase().trim();

/** Ringkas baris rekap (per wilayah) menjadi per petugas & peran. */
export function ringkasPetugas(kategoriKolom: string[], baris: BarisImpor[]) {
  const peta = new Map<string, { kunci: string; nama: string; email: string; peran: string; total: number; wilayah: Set<string> } & KategoriPetugas>();
  for (const b of baris) {
    const kunci = kunciPetugas(b.email, b.nama);
    if (!kunci) continue;
    const k = `${kunci}\u0000${b.peran || ''}`;
    const g = peta.get(k) ?? { kunci, nama: b.nama, email: b.email, peran: b.peran || '', total: 0, selesai: 0, terkirim: 0, draf: 0, ditolak: 0, belum: 0, wilayah: new Set<string>() };
    g.total += b.total;
    let isi = 0;
    b.status.forEach((n, i) => {
      const kat = kategoriKolom[i];
      if (kat === 'selesai') g.selesai += n;
      else if (kat === 'terkirim') g.terkirim += n;
      else if (kat === 'draf') g.draf += n;
      else if (kat === 'ditolak') g.ditolak += n;
      isi += n;
    });
    g.belum += Math.max(0, b.total - isi);
    g.wilayah.add(b.kode_wilayah || `${b.kode_sls}.${b.nama_sls}.${b.sub_sls}`);
    peta.set(k, g);
  }
  return [...peta.values()];
}

/** Simpan ringkasan per petugas untuk satu impor. */
export function simpanPetugasImpor(imporId: number, kegiatanId: number, kategoriKolom: string[], baris: BarisImpor[]) {
  const st = db.prepare(`INSERT OR REPLACE INTO progres_petugas (impor_id, kegiatan_id, kunci, nama, email, peran, total, selesai, terkirim, draf, ditolak, belum, wilayah)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const p of ringkasPetugas(kategoriKolom, baris)) {
    st.run(imporId, kegiatanId, p.kunci, p.nama, p.email || null, p.peran, p.total, p.selesai, p.terkirim, p.draf, p.ditolak, p.belum, p.wilayah.size);
  }
}

/** Impor lama (sebelum fitur ini) yang rinciannya masih ada → isi ringkasan per petugasnya. */
export function lengkapiImporLama(kegiatanId: number, kategoriStatus: (n: string) => string) {
  const kurang = db.prepare(`SELECT i.id, i.kolom_status FROM progres_impor i
    WHERE i.kegiatan_id = ? AND NOT EXISTS (SELECT 1 FROM progres_petugas p WHERE p.impor_id = i.id)
      AND EXISTS (SELECT 1 FROM progres_baris b WHERE b.impor_id = i.id)`).all(kegiatanId) as { id: number; kolom_status: string }[];
  if (!kurang.length) return;
  transaksi(() => {
    for (const i of kurang) {
      const kolom = (JSON.parse(i.kolom_status) as string[]).map(kategoriStatus);
      const baris = (db.prepare('SELECT email, nama, peran, total, status, kode_wilayah, kode_sls, nama_sls, sub_sls FROM progres_baris WHERE impor_id = ?').all(i.id) as Record<string, any>[])
        .map((b) => ({ ...b, email: b.email ?? '', peran: b.peran ?? '', status: JSON.parse(b.status) as number[] })) as BarisImpor[];
      simpanPetugasImpor(i.id, kegiatanId, kolom, baris);
    }
  });
}

/* ================= Deret waktu & deteksi ================= */
const hari = (t: string) => t.slice(0, 10);
const tambahSehari = (t: string) => new Date(Date.parse(`${t}T00:00:00Z`) + 864e5).toISOString().slice(0, 10);
const selisihHari = (a: string, b: string) => Math.round((Date.parse(`${hari(b)}T00:00:00Z`) - Date.parse(`${hari(a)}T00:00:00Z`)) / 864e5);

export type Indikasi = 'belum_mulai' | 'stagnan' | 'lambat' | 'wajar' | 'selesai';
export type TitikTren = { tanggal: string; kirim: number; tersentuh: number; selesai: number; terkirim: number; draf: number; ditolak: number; total: number };
/** Aktivitas satu hari kalender (seperti EWS SE2026): pertambahan per status dibanding hari sebelumnya. */
export type HariAktivitas = { tanggal: string; adaData: boolean; selesai: number; terkirim: number; draf: number; ditolak: number; kirimKum: number; persen: number };
export type TrenPetugas = {
  kunci: string; nama: string; email: string | null; peran: string;
  total: number; kirim: number; persen: number; harapan: number;
  seri: TitikTren[]; tambahHarian: number[];
  hariTanpaKemajuan: number; lajuPerHari: number;
  /** aktivitas per hari kalender dari impor pertama s.d. terakhir (hari tanpa impor = adaData false) */
  harian: HariAktivitas[];
  /** tanggal terakhir ada pergerakan (kiriman bertambah atau assignment mulai dibuka); null = belum pernah */
  terakhirAktif: string | null; pernahAktif: boolean;
  /** hari tanpa pergerakan sampai impor terakhir (belum pernah → sejak kegiatan dimulai) */
  hariIdle: number; hariAktif: number; rataPerHari: number;
  indikasi: Indikasi; alasan: string; lonjakan: string | null;
};

type KegiatanTren = { id: number; tanggal_mulai: string; tanggal_selesai: string };

/** Deret waktu per petugas (satu titik per hari = impor terakhir hari itu) + indikasi. */
export function trenKegiatan(k: KegiatanTren) {
  const rows = db.prepare(`SELECT p.*, i.waktu FROM progres_petugas p JOIN progres_impor i ON i.id = p.impor_id
    WHERE p.kegiatan_id = ? ORDER BY i.id`).all(k.id) as ({ waktu: string; impor_id: number; kunci: string; nama: string; email: string | null; peran: string; wilayah: number } & KategoriPetugas & { total: number })[];
  // impor terakhir setiap hari
  const imporHari = new Map<string, number>();
  for (const r of rows) imporHari.set(hari(r.waktu), r.impor_id);
  const tanggal = [...imporHari.keys()].sort();
  const dipakai = new Set(imporHari.values());
  const akhir = tanggal.at(-1) ?? hari(new Date().toISOString());
  const mulai = k.tanggal_mulai;
  const durasi = Math.max(1, selisihHari(mulai, k.tanggal_selesai) + 1);
  const porsiWaktu = (t: string) => Math.min(1, Math.max(0, (selisihHari(mulai, t) + 1) / durasi));

  const per = new Map<string, { info: (typeof rows)[number]; titik: Map<string, TitikTren> }>();
  for (const r of rows) {
    if (!dipakai.has(r.impor_id)) continue;
    const kk = `${r.kunci}\u0000${r.peran}`;
    const g = per.get(kk) ?? { info: r, titik: new Map() };
    g.info = r; // info terbaru
    g.titik.set(hari(r.waktu), { tanggal: hari(r.waktu), kirim: r.selesai + r.terkirim, tersentuh: r.total - r.belum, selesai: r.selesai, terkirim: r.terkirim, draf: r.draf, ditolak: r.ditolak, total: r.total });
    per.set(kk, g);
  }

  const petugas: TrenPetugas[] = [];
  for (const { info, titik } of per.values()) {
    // isi hari tanpa data petugas ini (mis. belum muncul di rekap) dengan titik sebelumnya
    const seri: TitikTren[] = [];
    for (const t of tanggal) {
      const ada = titik.get(t);
      const sebelum = seri.at(-1);
      if (ada) seri.push(ada);
      else if (sebelum) seri.push({ ...sebelum, tanggal: t });
    }
    const terakhir = seri.at(-1)!;
    const tambahHarian = seri.map((x, i) => (i ? Math.max(0, x.kirim - seri[i - 1].kirim) : x.kirim));
    // hari sejak terakhir ada kemajuan (kiriman atau assignment yang mulai dibuka)
    let hariTanpaKemajuan = 0;
    for (let i = seri.length - 1; i > 0; i--) {
      if (seri[i].kirim > seri[i - 1].kirim || seri[i].tersentuh > seri[i - 1].tersentuh) break;
      hariTanpaKemajuan = selisihHari(seri[i - 1].tanggal, akhir);
    }
    if (seri.length === 1 && terakhir.tersentuh === 0) hariTanpaKemajuan = Math.max(0, selisihHari(mulai, akhir));
    const jendela = seri.filter((x) => selisihHari(x.tanggal, akhir) <= 3);
    const lajuPerHari = jendela.length > 1 ? (jendela.at(-1)!.kirim - jendela[0].kirim) / Math.max(1, selisihHari(jendela[0].tanggal, akhir)) : 0;
    const total = terakhir.total;
    const persen = total ? (terakhir.kirim / total) * 100 : 0;
    const harapan = total * porsiWaktu(akhir);
    const hariBerjalan = selisihHari(mulai, akhir);

    let indikasi: Indikasi = 'wajar', alasan = 'Kemajuan sesuai waktu berjalan.';
    if (total && terakhir.kirim >= total) { indikasi = 'selesai'; alasan = 'Semua assignment sudah dikirim.'; }
    else if (terakhir.tersentuh === 0 && hariBerjalan >= AMBANG.hariBelumMulai) {
      indikasi = 'belum_mulai'; alasan = `Belum ada satu pun assignment yang dibuka/dikirim, padahal kegiatan sudah berjalan ${hariBerjalan} hari.`;
    } else if (seri.length > 1 && hariTanpaKemajuan >= AMBANG.hariStagnan) {
      indikasi = 'stagnan'; alasan = `Tidak ada kemajuan selama ${hariTanpaKemajuan} hari terakhir (tertahan di ${terakhir.kirim} dari ${total}).`;
    } else if (total && porsiWaktu(akhir) >= 0.25 && terakhir.kirim < AMBANG.rasioLambat * harapan) {
      indikasi = 'lambat'; alasan = `Baru ${Math.round(persen)}% terkirim, padahal waktu kegiatan sudah berjalan ${Math.round(porsiWaktu(akhir) * 100)}%.`;
    }
    // lonjakan: lama diam lalu melonjak
    let lonjakan: string | null = null;
    for (let i = 1; i < seri.length; i++) {
      const naik = seri[i].kirim - seri[i - 1].kirim;
      let diam = 0;
      for (let j = i - 1; j > 0 && seri[j].kirim === seri[j - 1].kirim; j--) diam = selisihHari(seri[j - 1].tanggal, seri[i - 1].tanggal);
      if (total && naik >= AMBANG.porsiLonjakan * total && (diam >= 2 || (i === 1 && seri[0].kirim === 0 && selisihHari(mulai, seri[0].tanggal) >= 2))) {
        lonjakan = `Melonjak ${naik} assignment pada ${seri[i].tanggal} setelah ${diam || selisihHari(mulai, seri[0].tanggal)} hari diam — periksa apakah benar dicacah di lapangan.`;
      }
    }
    // ---- aktivitas harian per hari kalender (seperti EWS SE2026) ----
    const harian: HariAktivitas[] = [];
    let terakhirAktif: string | null = null;
    let sebelum: TitikTren | null = null;
    if (seri.length) {
      const peta = new Map(seri.map((x) => [x.tanggal, x]));
      for (let t = seri[0].tanggal; t <= akhir; t = tambahSehari(t)) {
        const x = peta.get(t);
        const ada = !!x && titik.has(t);
        const kini: TitikTren = x ?? sebelum!;
        const naik = (a: number, b: number) => Math.max(0, a - b);
        const h: HariAktivitas = sebelum && kini
          ? { tanggal: t, adaData: ada, selesai: naik(kini.selesai, sebelum.selesai), terkirim: naik(kini.terkirim, sebelum.terkirim), draf: naik(kini.draf, sebelum.draf), ditolak: naik(kini.ditolak, sebelum.ditolak), kirimKum: kini.kirim, persen: kini.total ? (kini.kirim / kini.total) * 100 : 0 }
          : { tanggal: t, adaData: ada, selesai: kini.selesai, terkirim: kini.terkirim, draf: kini.draf, ditolak: kini.ditolak, kirimKum: kini.kirim, persen: kini.total ? (kini.kirim / kini.total) * 100 : 0 };
        const bergerak = sebelum ? kini.kirim > sebelum.kirim || kini.tersentuh > sebelum.tersentuh : kini.tersentuh > 0;
        if (bergerak) terakhirAktif = t;
        harian.push(h);
        sebelum = kini;
      }
    }
    const pernahAktif = terakhir.tersentuh > 0;
    const hariIdle = terakhirAktif ? selisihHari(terakhirAktif, akhir) : Math.max(0, selisihHari(mulai, akhir));
    const hariAktif = harian.filter((h) => h.selesai + h.terkirim + h.draf + h.ditolak > 0).length;
    const rataPerHari = harian.length ? harian.reduce((a, h) => a + h.selesai + h.terkirim, 0) / harian.length : 0;
    petugas.push({ kunci: info.kunci, nama: info.nama, email: info.email, peran: info.peran, total, kirim: terakhir.kirim, persen, harapan, seri, tambahHarian, hariTanpaKemajuan, lajuPerHari, indikasi, alasan, lonjakan,
      harian, terakhirAktif, pernahAktif, hariIdle: total && terakhir.kirim >= total ? 0 : hariIdle, hariAktif, rataPerHari });
  }
  const urutan: Record<Indikasi, number> = { belum_mulai: 0, stagnan: 1, lambat: 2, wajar: 3, selesai: 4 };
  petugas.sort((a, b) => urutan[a.indikasi] - urutan[b.indikasi] || a.persen - b.persen || a.nama.localeCompare(b.nama));
  const ringkas = Object.fromEntries((['belum_mulai', 'stagnan', 'lambat', 'wajar', 'selesai'] as Indikasi[]).map((i) => [i, petugas.filter((p) => p.indikasi === i).length])) as Record<Indikasi, number>;
  return { tanggal, porsiWaktu: porsiWaktu(akhir), akhir, petugas, ringkas, lonjakan: petugas.filter((p) => p.lonjakan).length, ambang: AMBANG };
}

/* ================= Penilaian mitra per kegiatan ================= */
export type KomponenNilai = {
  kecepatan: number; frekuensi: number; volumeCepat: number; mutu: number;
  hariSelesai: number | null; hariAktif: number; hariAmatan: number; kirimCepat: number; total: number; kirim: number; ditolak: number;
};
const BOBOT = { kecepatan: 0.4, frekuensi: 0.3, volumeCepat: 0.3 };

/**
 * Skor 0–100 per petugas kegiatan:
 *  - kecepatan (40%) : seberapa cepat seluruh assignment terkirim (hari ke-berapa dari periode); belum tuntas → sebagian
 *  - frekuensi (30%) : porsi hari pengamatan yang ada kirimannya (rajin mengirim, bukan sekaligus di akhir)
 *  - volumeCepat (30%): jumlah assignment terkirim dalam paruh pertama periode, dibanding petugas terbanyak
 *  - mutu            : pengurang hingga 10 poin bila banyak yang ditolak
 */
export function hitungNilaiKegiatan(k: KegiatanTren & { nama?: string }, cocokkanMitra: (email: string, nama: string) => { id: number } | null) {
  const t = trenKegiatan(k);
  db.prepare('DELETE FROM nilai_mitra WHERE kegiatan_id = ?').run(k.id);
  if (!t.tanggal.length) return 0;
  const mulai = k.tanggal_mulai;
  const durasi = Math.max(1, selisihHari(mulai, k.tanggal_selesai) + 1);
  const batasCepat = Math.ceil(durasi * AMBANG.porsiCepat);
  const dasar = t.petugas.map((p) => {
    const titikSelesai = p.seri.find((x) => x.total && x.kirim >= x.total);
    const hariSelesai = titikSelesai ? selisihHari(mulai, titikSelesai.tanggal) + 1 : null;
    const cepat = [...p.seri].reverse().find((x) => selisihHari(mulai, x.tanggal) + 1 <= batasCepat);
    // frekuensi dihitung sampai tuntas (yang cepat selesai tidak dirugikan karena hari-hari sesudahnya kosong)
    const idxSelesai = titikSelesai ? p.seri.indexOf(titikSelesai) : p.seri.length - 1;
    const hariAktif = p.tambahHarian.slice(0, idxSelesai + 1).filter((n) => n > 0).length;
    return { p, hariSelesai, kirimCepat: cepat?.kirim ?? 0, hariAktif, hariAmatan: idxSelesai + 1 };
  });
  const maksCepat = Math.max(1, ...dasar.map((d) => d.kirimCepat));
  const st = db.prepare('INSERT OR REPLACE INTO nilai_mitra (kegiatan_id, mitra_id, peran, skor, komponen) VALUES (?, ?, ?, ?, ?)');
  let n = 0;
  for (const d of dasar) {
    const m = cocokkanMitra(d.p.email ?? '', d.p.nama);
    if (!m || !d.p.total) continue;
    const kecepatan = d.hariSelesai !== null ? Math.max(0.2, 1 - (d.hariSelesai - 1) / durasi) : 0.5 * Math.min(1, d.p.persen / 100);
    const frekuensi = Math.min(1, d.hariAktif / Math.max(1, d.hariAmatan));
    const volumeCepat = d.kirimCepat / maksCepat;
    const ditolak = d.p.seri.at(-1)?.ditolak ?? 0;
    const mutu = Math.min(10, (ditolak / d.p.total) * 20);
    const skor = Math.max(0, Math.min(100, 100 * (BOBOT.kecepatan * kecepatan + BOBOT.frekuensi * frekuensi + BOBOT.volumeCepat * volumeCepat) - mutu));
    const komponen: KomponenNilai = { kecepatan, frekuensi, volumeCepat, mutu, hariSelesai: d.hariSelesai, hariAktif: d.hariAktif, hariAmatan: d.hariAmatan, kirimCepat: d.kirimCepat, total: d.p.total, kirim: d.p.kirim, ditolak };
    st.run(k.id, m.id, d.p.peran, Math.round(skor * 10) / 10, JSON.stringify(komponen));
    n++;
  }
  return n;
}

/* ================= Kedeputian (sementara dari kode kegiatan RO) ================= */
type Kedeputian = { kode: string; nama: string; kegiatan: string[] };
export const KEDEPUTIAN: Kedeputian[] = (() => {
  try {
    const berkas = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data', 'kedeputian.json');
    return (JSON.parse(fs.readFileSync(berkas, 'utf8')) as { kedeputian: Kedeputian[] }).kedeputian;
  } catch { return []; }
})();
export const kedeputianDariRo = (ro: string | null | undefined) => {
  const kode = (ro ?? '').slice(0, 4);
  return KEDEPUTIAN.find((d) => d.kegiatan.includes(kode)) ?? null;
};
