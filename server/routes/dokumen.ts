/**
 * DOKUMEN SPK & BAST
 * ------------------
 * Dokumen dibuat dari template Word (.docx) yang berisi penanda seperti ${nama_mitra}.
 * Template bawaan ada di folder /templates. Template dapat diganti dari menu
 * Pengaturan → Template Dokumen tanpa mengubah kode (cukup edit di Microsoft Word).
 */
import { Hono } from 'hono';
import fs from 'node:fs';
import path from 'node:path';
import PizZip from 'pizzip';
import Docxtemplater from 'docxtemplater';
import { db, ambilPengaturan, catat, folderTemplate, transaksi } from '../db.ts';
import { bolehEkspor, PESAN_TANPA_IZIN_EKSPOR, wajibAdmin, type Env } from '../auth.ts';
import { rekapBulan } from './laporan.ts';
import { unduh } from './data.ts';
import { buatExcelBanyak } from '../excel.ts';
import { batasiPengguna } from '../pembatas.ts';
import { akhirBulan, angka, GagalError, hari, isiNomor, labelBulan, namaBulan, rupiah, tanggalPanjang, terbilang, keTanggal } from '../util.ts';
import { catatDokumenTerbit } from './progres.ts';

export const dokumen = new Hono<Env>();

export const JENIS_TEMPLATE = ['spk', 'bast'] as const;
export type JenisTemplate = (typeof JENIS_TEMPLATE)[number];
const FOLDER_BAWAAN = path.resolve(import.meta.dirname, '../../templates');

export const fileTemplate = (jenis: JenisTemplate) => {
  const khusus = path.join(folderTemplate(), `${jenis}.docx`);
  return fs.existsSync(khusus) ? khusus : path.join(FOLDER_BAWAAN, `${jenis}.docx`);
};
export const fileTemplateBawaan = (jenis: JenisTemplate) => path.join(FOLDER_BAWAAN, `${jenis}.docx`);

/** Daftar penanda yang tersedia — ditampilkan juga di menu Pengaturan agar mudah diedit. */
export const PENANDA = {
  umum: {
    nama_kantor: 'Nama kantor', wilayah: 'Nama wilayah', alamat_kantor: 'Alamat kantor',
    ppk_nama: 'Nama PPK', ppk_nip: 'NIP PPK', ppk_jabatan: 'Jabatan PPK',
  },
  spk: {
    '#mitra … /mitra': 'Pengulangan: satu salinan dokumen untuk setiap mitra',
    nomor_spk: 'Nomor SPK', hari_spk: 'Hari tanda tangan (mis. Senin)', tanggal_spk: 'Tanggal dalam kata (mis. dua)',
    tanggal_spk_angka: 'Tanggal lengkap (mis. 2 Maret 2026)', bulan_spk: 'Nama bulan', tahun_kegiatan: 'Tahun (angka)',
    tahun_kata: 'Tahun dalam kata', nama_mitra: 'Nama mitra', alamat_mitra: 'Alamat mitra', sobat_id: 'SOBAT ID',
    nik: 'NIK', tanggal_mulai_spk: 'Awal jangka waktu', tanggal_berakhir_spk: 'Akhir jangka waktu',
    honorMitraTotal: 'Total honor (Rp…,-)', terbilang_honor_total: 'Total honor dalam kata',
    '#tugas … /tugas': 'Pengulangan baris tabel: satu baris per kegiatan',
    no: 'Nomor baris', kegiatanMitra: 'Nama kegiatan', peran: 'Peran (PPL/PML/…)', uraian: 'Peran + nama kegiatan',
    tanggal_mulai_kegiatan: 'Tanggal mulai kegiatan', tanggal_berakhir_kegiatan: 'Tanggal selesai kegiatan',
    volume_satuan: 'Volume', jenis_pembayaran: 'Satuan', hargaSatuan: 'Harga satuan', honorMitra: 'Honor baris ini',
    bebanAnggaran: 'Kode beban anggaran (MAK)',
  },
  bast: {
    '#mitra … /mitra': 'Pengulangan: satu salinan dokumen untuk setiap mitra',
    nomor_bast: 'Nomor BAST', nomor_spk: 'Nomor SPK terkait', hari_bast: 'Hari BAST', tanggal_bast: 'Tanggal dalam kata',
    tanggal_ttd: 'Tanggal BAST lengkap', bulan_bast: 'Nama bulan BAST', tahun_kegiatan: 'Tahun', tahun_kata: 'Tahun dalam kata',
    tanggal_spk: 'Tanggal SPK lengkap', nama_mitra: 'Nama mitra', alamat_mitra: 'Alamat mitra', honorMitraTotal: 'Total honor',
    terbilang_honor_total: 'Total honor dalam kata',
    '#tugas … /tugas': 'Pengulangan baris tabel', no: 'Nomor baris', kegiatanMitra: 'Nama kegiatan', peran: 'Peran',
    uraian: 'Peran + nama kegiatan', volume_satuan: 'Volume', jenis_pembayaran: 'Satuan', hargaSatuan: 'Harga satuan',
    honorMitra: 'Honor baris ini',
  },
};

function isiTemplate(berkas: Buffer, data: Record<string, unknown>) {
  const zip = new PizZip(berkas);
  const doc = new Docxtemplater(zip, {
    delimiters: { start: '${', end: '}' },
    paragraphLoop: true,
    linebreaks: true,
    nullGetter: () => '',
  });
  doc.render(data);
  return doc.getZip().generate({ type: 'nodebuffer', compression: 'DEFLATE' }) as Buffer;
}

/** Ubah pesan galat docxtemplater menjadi kalimat yang mudah dipahami. */
export function jelaskanGalatTemplate(e: unknown): string {
  const err = e as { properties?: { errors?: { properties?: { explanation?: string; xtag?: string } }[] }; message?: string };
  const daftar = err.properties?.errors?.map((x) => x.properties?.explanation ?? '').filter(Boolean) ?? [];
  return daftar.length ? 'Template bermasalah: ' + daftar.slice(0, 3).join(' | ') : `Template bermasalah: ${err.message}`;
}

/** Memeriksa template sebelum dipakai: penanda harus utuh dan dikenal. */
export function ujiTemplate(berkas: Buffer, jenis: JenisTemplate) {
  const zip = new PizZip(berkas);
  const dikenal = new Set(['mitra', 'tugas']);
  for (const k of [...Object.keys(PENANDA.umum), ...Object.keys(PENANDA[jenis])]) if (!k.includes('…')) dikenal.add(k);
  const masalah: string[] = [];
  for (const nama of Object.keys(zip.files).filter((f) => /^word\/(document|header\d*|footer\d*)\.xml$/.test(f))) {
    const teks = zip.file(nama)!.asText().replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '');
    let i = teks.indexOf('${');
    while (i >= 0) {
      const akhir = teks.indexOf('}', i);
      const isi = akhir < 0 ? teks.slice(i + 2, i + 30) : teks.slice(i + 2, akhir);
      const bersih = isi.replace(/^[#/]/, '');
      if (akhir < 0 || isi.includes('${') || isi.includes('\n') || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(bersih)) {
        masalah.push(`penanda "\${${isi.slice(0, 25)}…" tidak ditutup dengan "}" atau berisi karakter tidak sah`);
      } else if (!dikenal.has(bersih)) {
        masalah.push(`penanda "\${${isi}}" tidak dikenal (cek ejaan, huruf besar/kecil berpengaruh)`);
      }
      i = teks.indexOf('${', i + 2);
    }
  }
  if (masalah.length) throw new GagalError('Template bermasalah: ' + [...new Set(masalah)].slice(0, 4).join('; ') + '.');
  try {
    isiTemplate(berkas, { mitra: [{ tugas: [{}] }] });
  } catch (e) {
    throw new GagalError(jelaskanGalatTemplate(e));
  }
}

/** Nomor urut dokumen per mitra per bulan — tetap sama walau dokumen dibuat ulang. */
function nomorUrut(bulan: string, mitraIds: number[], namaUrut: Map<number, string>) {
  return transaksi(() => {
    const ada = new Map(
      (db.prepare('SELECT mitra_id, urut FROM nomor_dokumen WHERE bulan = ?').all(bulan) as { mitra_id: number; urut: number }[]).map((r) => [r.mitra_id, r.urut]),
    );
    let maks = Math.max(0, ...ada.values());
    const belum = mitraIds.filter((id) => !ada.has(id)).sort((a, b) => (namaUrut.get(a) ?? '').localeCompare(namaUrut.get(b) ?? '', 'id'));
    const st = db.prepare('INSERT INTO nomor_dokumen (bulan, mitra_id, urut) VALUES (?, ?, ?)');
    for (const id of belum) {
      maks++;
      st.run(bulan, id, maks);
      ada.set(id, maks);
    }
    return ada;
  });
}

function ambilBaris(bulan: string, mitraIds?: number[], kegiatanId?: number) {
  let baris = rekapBulan(bulan);
  if (mitraIds?.length) baris = baris.filter((b) => mitraIds.includes(b.mitra_id));
  if (kegiatanId) baris = baris.map((b) => ({ ...b, tugas: b.tugas.filter((t) => t.kegiatan_id === kegiatanId) })).filter((b) => b.tugas.length);
  return baris;
}

dokumen.get('/dokumen/pratinjau', (c) => {
  const bulan = c.req.query('bulan')!;
  if (!/^\d{4}-\d{2}$/.test(bulan ?? '')) throw new GagalError('Bulan tidak valid.');
  const baris = rekapBulan(bulan);
  const nomor = new Map(
    (db.prepare('SELECT mitra_id, urut FROM nomor_dokumen WHERE bulan = ?').all(bulan) as { mitra_id: number; urut: number }[]).map((r) => [r.mitra_id, r.urut]),
  );
  const spk = db.prepare('SELECT * FROM spk_bulan WHERE bulan = ?').get(bulan) ?? null;
  const p = ambilPengaturan();
  return c.json({
    bulan, spk,
    mitra: baris.map((b) => ({
      mitra_id: b.mitra_id, nama: b.nama, total: b.total, jumlah_tugas: b.tugas.length,
      kegiatan: [...new Set(b.tugas.map((t) => t.kegiatan_id))],
      urut: nomor.get(b.mitra_id) ?? null,
      nomor_spk: nomor.has(b.mitra_id) ? isiNomor(p.format_nomor_spk, nomor.get(b.mitra_id)!, bulan) : null,
      nomor_bast: nomor.has(b.mitra_id) ? isiNomor(p.format_nomor_bast, nomor.get(b.mitra_id)!, bulan) : null,
      tugas: b.tugas.map((t) => ({ kegiatan_id: t.kegiatan_id, kegiatan: t.kegiatan, peran: t.peran, honor: t.honor })),
    })),
  });
});

dokumen.post('/dokumen/reset-nomor', wajibAdmin, async (c) => {
  const { bulan } = await c.req.json();
  if (typeof bulan !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(bulan)) throw new GagalError('Format bulan tidak valid.');
  db.prepare('DELETE FROM nomor_dokumen WHERE bulan = ?').run(bulan);
  catat(c.get('pengguna').nama, 'Atur ulang nomor dokumen', labelBulan(bulan));
  return c.json({ ok: true });
});

dokumen.post('/dokumen/spk', async (c) => {
  const b = (await c.req.json()) as { bulan: string; tanggal_spk: string; tanggal_mulai?: string; tanggal_selesai?: string; mitra_ids?: number[] };
  if (!/^\d{4}-\d{2}$/.test(b.bulan ?? '')) throw new GagalError('Bulan tidak valid.');
  if (!b.tanggal_spk) throw new GagalError('Tanggal SPK wajib diisi.');
  const mulai = b.tanggal_mulai || b.tanggal_spk;
  const selesai = b.tanggal_selesai || akhirBulan(b.bulan);
  const baris = ambilBaris(b.bulan, b.mitra_ids);
  if (!baris.length) throw new GagalError(`Belum ada mitra dengan honor pada ${labelBulan(b.bulan)}.`);
  db.prepare(
    'INSERT INTO spk_bulan VALUES (?, ?, ?, ?) ON CONFLICT(bulan) DO UPDATE SET tanggal_spk=excluded.tanggal_spk, tanggal_mulai=excluded.tanggal_mulai, tanggal_selesai=excluded.tanggal_selesai',
  ).run(b.bulan, b.tanggal_spk, mulai, selesai);
  const p = ambilPengaturan();
  const urut = nomorUrut(b.bulan, baris.map((x) => x.mitra_id), new Map(baris.map((x) => [x.mitra_id, x.nama])));
  baris.sort((a, z) => urut.get(a.mitra_id)! - urut.get(z.mitra_id)!);
  const tahun = keTanggal(b.tanggal_spk).getUTCFullYear();
  const infoKegiatan = new Map(
    (db.prepare('SELECT id, tanggal_mulai, tanggal_selesai, mak FROM kegiatan').all() as { id: number; tanggal_mulai: string; tanggal_selesai: string; mak: string }[]).map((k) => [k.id, k]),
  );
  const detailMitra = new Map((db.prepare('SELECT id, alamat, nik, sobat_id FROM mitra').all() as { id: number; alamat: string; nik: string; sobat_id: string }[]).map((m) => [m.id, m]));
  const data = {
    ...umum(p),
    mitra: baris.map((m) => ({
      nomor_spk: isiNomor(p.format_nomor_spk, urut.get(m.mitra_id)!, b.bulan),
      hari_spk: hari(b.tanggal_spk),
      tanggal_spk: terbilang(keTanggal(b.tanggal_spk).getUTCDate()),
      tanggal_spk_angka: tanggalPanjang(b.tanggal_spk),
      bulan_spk: namaBulan(b.tanggal_spk),
      tahun_kegiatan: String(tahun),
      tahun_kata: terbilang(tahun),
      nama_mitra: m.nama,
      alamat_mitra: detailMitra.get(m.mitra_id)?.alamat ?? '',
      nik: detailMitra.get(m.mitra_id)?.nik ?? '',
      sobat_id: m.sobat_id ?? '',
      tanggal_mulai_spk: tanggalPanjang(mulai),
      tanggal_berakhir_spk: tanggalPanjang(selesai),
      honorMitraTotal: rupiah(m.total),
      terbilang_honor_total: terbilang(m.total) + ' rupiah',
      tugas: m.tugas.map((t, i) => {
        const k = infoKegiatan.get(t.kegiatan_id);
        return {
          no: i + 1, kegiatanMitra: t.kegiatan, peran: t.peran, uraian: `${t.peran} ${t.kegiatan}`,
          tanggal_mulai_kegiatan: k ? tanggalPanjang(k.tanggal_mulai) : '', tanggal_berakhir_kegiatan: k ? tanggalPanjang(k.tanggal_selesai) : '',
          volume_satuan: angka(t.volume), jenis_pembayaran: t.satuan, hargaSatuan: rupiah(t.tarif), honorMitra: rupiah(t.honor),
          bebanAnggaran: k?.mak ?? '',
        };
      }),
    })),
  };
  let hasil: Buffer;
  try {
    hasil = isiTemplate(fs.readFileSync(fileTemplate('spk')), data);
  } catch (e) {
    throw new GagalError(jelaskanGalatTemplate(e));
  }
  catatDokumenTerbit('spk', b.bulan, baris.flatMap((m) => m.tugas.map((t) => ({
    mitra_id: m.mitra_id, kegiatan_id: t.kegiatan_id, peran: t.peran, volume: t.volume, satuan: t.satuan, tarif: t.tarif, honor: t.honor,
    mak: infoKegiatan.get(t.kegiatan_id)?.mak ?? null, nomor: isiNomor(p.format_nomor_spk, urut.get(m.mitra_id)!, b.bulan),
  }))), c.get('pengguna').nama);
  catat(c.get('pengguna').nama, 'Buat SPK', `${labelBulan(b.bulan)} — ${baris.length} mitra`);
  const nama = baris.length === 1 ? `SPK ${baris[0].nama} - ${labelBulan(b.bulan)}.docx` : `SPK ${labelBulan(b.bulan)}.docx`;
  return unduh(c, hasil, nama, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
});

dokumen.post('/dokumen/bast', async (c) => {
  const b = (await c.req.json()) as { bulan: string; tanggal_bast: string; tanggal_spk?: string; kegiatan_id?: number; mitra_ids?: number[] };
  if (!/^\d{4}-\d{2}$/.test(b.bulan ?? '')) throw new GagalError('Bulan tidak valid.');
  if (!b.tanggal_bast) throw new GagalError('Tanggal BAST wajib diisi.');
  const spk = db.prepare('SELECT * FROM spk_bulan WHERE bulan = ?').get(b.bulan) as { tanggal_spk: string } | undefined;
  const tglSpk = b.tanggal_spk || spk?.tanggal_spk;
  if (!tglSpk) throw new GagalError('Tanggal SPK belum diketahui. Buat SPK bulan ini terlebih dahulu atau isi tanggal SPK.');
  const semua = ambilBaris(b.bulan);
  const baris = ambilBaris(b.bulan, b.mitra_ids, b.kegiatan_id ? Number(b.kegiatan_id) : undefined);
  if (!baris.length) throw new GagalError('Tidak ada mitra yang sesuai pilihan.');
  const p = ambilPengaturan();
  // nomor urut mengikuti SPK (semua mitra bulan itu), supaya nomor BAST = nomor SPK
  const urut = nomorUrut(b.bulan, semua.map((x) => x.mitra_id), new Map(semua.map((x) => [x.mitra_id, x.nama])));
  baris.sort((a, z) => urut.get(a.mitra_id)! - urut.get(z.mitra_id)!);
  const tahun = keTanggal(b.tanggal_bast).getUTCFullYear();
  const alamat = new Map((db.prepare('SELECT id, alamat FROM mitra').all() as { id: number; alamat: string }[]).map((m) => [m.id, m.alamat]));
  const data = {
    ...umum(p),
    mitra: baris.map((m) => ({
      nomor_bast: isiNomor(p.format_nomor_bast, urut.get(m.mitra_id)!, b.bulan),
      nomor_spk: isiNomor(p.format_nomor_spk, urut.get(m.mitra_id)!, b.bulan),
      hari_bast: hari(b.tanggal_bast),
      tanggal_bast: terbilang(keTanggal(b.tanggal_bast).getUTCDate()),
      tanggal_ttd: tanggalPanjang(b.tanggal_bast),
      bulan_bast: namaBulan(b.tanggal_bast),
      tahun_kegiatan: String(tahun),
      tahun_kata: terbilang(tahun),
      tanggal_spk: tanggalPanjang(tglSpk),
      nama_mitra: m.nama,
      alamat_mitra: alamat.get(m.mitra_id) ?? '',
      honorMitraTotal: rupiah(m.tugas.reduce((s, t) => s + t.honor, 0)),
      terbilang_honor_total: terbilang(m.tugas.reduce((s, t) => s + t.honor, 0)) + ' rupiah',
      tugas: m.tugas.map((t, i) => ({
        no: i + 1, kegiatanMitra: t.kegiatan, peran: t.peran, uraian: `${t.peran} ${t.kegiatan}`,
        volume_satuan: angka(t.volume), jenis_pembayaran: t.satuan, hargaSatuan: rupiah(t.tarif), honorMitra: rupiah(t.honor),
      })),
    })),
  };
  let hasil: Buffer;
  try {
    hasil = isiTemplate(fs.readFileSync(fileTemplate('bast')), data);
  } catch (e) {
    throw new GagalError(jelaskanGalatTemplate(e));
  }
  const kg = b.kegiatan_id ? (db.prepare('SELECT nama FROM kegiatan WHERE id = ?').get(b.kegiatan_id) as { nama: string })?.nama : null;
  const makKegiatan = new Map((db.prepare('SELECT id, mak FROM kegiatan').all() as { id: number; mak: string | null }[]).map((k) => [k.id, k.mak]));
  catatDokumenTerbit('bast', b.bulan, baris.flatMap((m) => m.tugas.map((t) => ({
    mitra_id: m.mitra_id, kegiatan_id: t.kegiatan_id, peran: t.peran, volume: t.volume, satuan: t.satuan, tarif: t.tarif, honor: t.honor,
    mak: makKegiatan.get(t.kegiatan_id) ?? null, nomor: isiNomor(p.format_nomor_bast, urut.get(m.mitra_id)!, b.bulan),
  }))), c.get('pengguna').nama);
  catat(c.get('pengguna').nama, 'Buat BAST', `${kg ?? 'Semua kegiatan'} ${labelBulan(b.bulan)} — ${baris.length} mitra`);
  const nama = `BAST ${kg ? kg + ' ' : ''}${baris.length === 1 ? baris[0].nama + ' ' : ''}- ${labelBulan(b.bulan)}.docx`;
  return unduh(c, hasil, nama, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
});

function umum(p: ReturnType<typeof ambilPengaturan>) {
  return {
    nama_kantor: p.nama_kantor, wilayah: p.wilayah, alamat_kantor: p.alamat_kantor,
    ppk_nama: p.ppk_nama, ppk_nip: p.ppk_nip, ppk_jabatan: p.ppk_jabatan,
  };
}

/* ================= Rekap SPK & BAST yang sudah diadministrasikan (bukti penggunaan anggaran) =================
   Sementara: rekap total per bulan + rincian + per MAK dalam satu Excel. Bila nanti ada template resmi, ganti di sini.
   Angka diambil dari salinan saat dokumen dibuat (dokumen_terbit.honor/rincian); dokumen lama (sebelum v1.12)
   memakai angka penugasan saat ini dan ditandai "angka saat ini". */
dokumen.get('/dokumen/rekap', batasiPengguna('rekap-dokumen', 20, 60_000, 'Terlalu sering mengunduh rekap. Coba lagi sebentar.'), async (c) => {
  const p = c.get('pengguna');
  if (!bolehEkspor(p)) throw new GagalError(PESAN_TANPA_IZIN_EKSPOR, 403);
  const tahun = String(Number(c.req.query('tahun')) || new Date().getFullYear());
  const rows = db.prepare(`SELECT d.jenis, d.bulan, d.mitra_id, d.kegiatan_id, d.waktu, d.oleh, d.honor, d.mak, d.nomor, d.rincian,
      m.nama, m.sobat_id, k.nama AS kegiatan, k.mak AS mak_kini, k.satuan,
      (SELECT SUM(p.volume * p.tarif) FROM penugasan p WHERE p.kegiatan_id = d.kegiatan_id AND p.mitra_id = d.mitra_id) AS honor_kini,
      (SELECT GROUP_CONCAT(p.peran || ':' || p.volume || ':' || p.tarif, '|') FROM penugasan p WHERE p.kegiatan_id = d.kegiatan_id AND p.mitra_id = d.mitra_id) AS rincian_kini
    FROM dokumen_terbit d JOIN mitra m ON m.id = d.mitra_id JOIN kegiatan k ON k.id = d.kegiatan_id
    WHERE substr(d.bulan, 1, 4) = ? ORDER BY d.bulan, m.nama COLLATE NOCASE, k.nama`).all(tahun) as Record<string, any>[];
  if (!rows.length) throw new GagalError(`Belum ada SPK/BAST yang dibuat untuk tahun ${tahun}.`, 404);

  // satu baris per (bulan, mitra, kegiatan) dengan kolom SPK & BAST berdampingan
  type Baris = { bulan: string; nama: string; sobat_id: string; kegiatan: string; mak: string; peran: string; volume: string; satuan: string; tarif: string;
    honor: number; sumber: string; nomor_spk: string; spk: string; nomor_bast: string; bast: string; adaSpk: boolean; adaBast: boolean; honorSpk: number; honorBast: number; mitra_id: number };
  const peta = new Map<string, Baris>();
  for (const r of rows) {
    const k = `${r.bulan}|${r.mitra_id}|${r.kegiatan_id}`;
    const rinci: { peran: string; volume: number; tarif: number }[] = r.rincian ? JSON.parse(r.rincian)
      : String(r.rincian_kini ?? '').split('|').filter(Boolean).map((x: string) => { const [peran, volume, tarif] = x.split(':'); return { peran, volume: Number(volume), tarif: Number(tarif) }; });
    const honor = r.honor ?? r.honor_kini ?? 0;
    const b = peta.get(k) ?? {
      bulan: r.bulan, nama: r.nama, sobat_id: r.sobat_id ?? '', kegiatan: r.kegiatan, mak: r.mak ?? r.mak_kini ?? '', satuan: r.satuan ?? '',
      peran: rinci.map((x) => x.peran).join(', '), volume: rinci.map((x) => angka(x.volume)).join(', '), tarif: rinci.map((x) => rupiah(x.tarif)).join(', '),
      honor, sumber: r.honor == null ? 'angka saat ini' : 'saat dokumen dibuat', nomor_spk: '', spk: '', nomor_bast: '', bast: '',
      adaSpk: false, adaBast: false, honorSpk: 0, honorBast: 0, mitra_id: r.mitra_id,
    };
    const ket = `${r.waktu}${r.oleh ? ` · ${r.oleh}` : ''}`;
    if (r.jenis === 'spk') { b.adaSpk = true; b.honorSpk = honor; b.nomor_spk = r.nomor ?? ''; b.spk = ket; }
    else { b.adaBast = true; b.honorBast = honor; b.nomor_bast = r.nomor ?? ''; b.bast = ket; }
    if (r.jenis === 'spk' || !b.adaSpk) b.honor = honor;
    peta.set(k, b);
  }
  const rincian = [...peta.values()];

  // rekap per bulan (+ total honor yang dialokasikan pada bulan itu sebagai pembanding)
  const bulanAda = [...new Set(rincian.map((r) => r.bulan))].sort();
  const perBulan = bulanAda.map((bulan) => {
    const isi = rincian.filter((r) => r.bulan === bulan);
    const alokasi = rekapBulan(bulan);
    const totalAlokasi = alokasi.reduce((a, m) => a + m.total, 0);
    const nilaiSpk = isi.reduce((a, r) => a + (r.adaSpk ? r.honorSpk : 0), 0);
    const nilaiBast = isi.reduce((a, r) => a + (r.adaBast ? r.honorBast : 0), 0);
    return {
      bulan: labelBulan(bulan),
      mitra_spk: new Set(isi.filter((r) => r.adaSpk).map((r) => r.mitra_id)).size,
      mitra_bast: new Set(isi.filter((r) => r.adaBast).map((r) => r.mitra_id)).size,
      kegiatan: new Set(isi.map((r) => r.kegiatan)).size,
      nilai_spk: nilaiSpk, nilai_bast: nilaiBast,
      alokasi: totalAlokasi, mitra_alokasi: alokasi.length,
      persen_spk: totalAlokasi ? Math.round((nilaiSpk / totalAlokasi) * 1000) / 10 : null,
      persen_bast: totalAlokasi ? Math.round((nilaiBast / totalAlokasi) * 1000) / 10 : null,
    };
  });
  const jml = (k: keyof (typeof perBulan)[number]) => perBulan.reduce((a, r) => a + (Number(r[k]) || 0), 0);
  const total = { bulan: 'JUMLAH', mitra_spk: jml('mitra_spk'), mitra_bast: jml('mitra_bast'), kegiatan: jml('kegiatan'), nilai_spk: jml('nilai_spk'), nilai_bast: jml('nilai_bast'), alokasi: jml('alokasi'), mitra_alokasi: jml('mitra_alokasi'),
    persen_spk: jml('alokasi') ? Math.round((jml('nilai_spk') / jml('alokasi')) * 1000) / 10 : null, persen_bast: jml('alokasi') ? Math.round((jml('nilai_bast') / jml('alokasi')) * 1000) / 10 : null };

  // per MAK per bulan
  const makPeta = new Map<string, { bulan: string; mak: string; kegiatan: Set<string>; mitra: Set<number>; nilai_spk: number; nilai_bast: number }>();
  for (const r of rincian) {
    const k = `${r.bulan}|${r.mak}`;
    const g = makPeta.get(k) ?? { bulan: r.bulan, mak: r.mak || '(tanpa MAK)', kegiatan: new Set(), mitra: new Set(), nilai_spk: 0, nilai_bast: 0 };
    g.kegiatan.add(r.kegiatan); g.mitra.add(r.mitra_id);
    if (r.adaSpk) g.nilai_spk += r.honorSpk;
    if (r.adaBast) g.nilai_bast += r.honorBast;
    makPeta.set(k, g);
  }
  const perMak = [...makPeta.values()].sort((a, b) => a.bulan.localeCompare(b.bulan) || a.mak.localeCompare(b.mak))
    .map((g) => ({ bulan: labelBulan(g.bulan), mak: g.mak, kegiatan: [...g.kegiatan].join('; '), mitra: g.mitra.size, nilai_spk: g.nilai_spk, nilai_bast: g.nilai_bast }));

  const satker = p.satker ? `${p.satker.nama}` : '';
  const buf = await buatExcelBanyak([
    {
      nama: 'Rekap per Bulan', judul: `Rekap SPK & BAST Mitra Tahun ${tahun}${satker ? ` — ${satker}` : ''}`,
      kolom: [
        { judul: 'Bulan Kegiatan', kunci: 'bulan', lebar: 18 }, { judul: 'Mitra ber-SPK', kunci: 'mitra_spk', lebar: 12 }, { judul: 'Mitra ber-BAST', kunci: 'mitra_bast', lebar: 12 },
        { judul: 'Jumlah Kegiatan', kunci: 'kegiatan', lebar: 12 }, { judul: 'Nilai SPK', kunci: 'nilai_spk', uang: true, lebar: 18 }, { judul: 'Nilai BAST', kunci: 'nilai_bast', uang: true, lebar: 18 },
        { judul: 'Total Honor Dialokasikan', kunci: 'alokasi', uang: true, lebar: 20 }, { judul: 'Mitra Dialokasikan', kunci: 'mitra_alokasi', lebar: 12 },
        { judul: '% Nilai ber-SPK', kunci: 'persen_spk', lebar: 11 }, { judul: '% Nilai ber-BAST', kunci: 'persen_bast', lebar: 11 },
      ],
      baris: perBulan, total,
    },
    {
      nama: 'Rincian', judul: `Rincian SPK & BAST per Mitra dan Kegiatan — ${tahun}`,
      kolom: [
        { judul: 'Bulan Kegiatan', kunci: 'bulan_label', lebar: 16 }, { judul: 'Nomor SPK', kunci: 'nomor_spk', lebar: 26 }, { judul: 'Nomor BAST', kunci: 'nomor_bast', lebar: 26 },
        { judul: 'Nama Mitra', kunci: 'nama', lebar: 26 }, { judul: 'Sobat ID', kunci: 'sobat_id', lebar: 15 }, { judul: 'Kegiatan', kunci: 'kegiatan', lebar: 30 },
        { judul: 'Kode Beban Anggaran (MAK)', kunci: 'mak', lebar: 34 }, { judul: 'Peran', kunci: 'peran', lebar: 12 }, { judul: 'Volume', kunci: 'volume', lebar: 10 },
        { judul: 'Satuan', kunci: 'satuan', lebar: 10 }, { judul: 'Harga Satuan', kunci: 'tarif', lebar: 14 }, { judul: 'Honor', kunci: 'honor', uang: true, lebar: 16 },
        { judul: 'SPK Dibuat', kunci: 'spk', lebar: 26 }, { judul: 'BAST Dibuat', kunci: 'bast', lebar: 26 }, { judul: 'Sumber Angka', kunci: 'sumber', lebar: 18 },
      ],
      baris: rincian.map((r) => ({ ...r, bulan_label: labelBulan(r.bulan), spk: r.spk || 'belum', bast: r.bast || 'belum' })),
      total: { bulan_label: 'JUMLAH', honor: rincian.reduce((a, r) => a + r.honor, 0) },
    },
    {
      nama: 'Per MAK', judul: `Nilai SPK & BAST per Kode Beban Anggaran — ${tahun}`,
      kolom: [
        { judul: 'Bulan Kegiatan', kunci: 'bulan', lebar: 16 }, { judul: 'Kode Beban Anggaran (MAK)', kunci: 'mak', lebar: 36 }, { judul: 'Kegiatan', kunci: 'kegiatan', lebar: 40 },
        { judul: 'Jumlah Mitra', kunci: 'mitra', lebar: 11 }, { judul: 'Nilai SPK', kunci: 'nilai_spk', uang: true, lebar: 18 }, { judul: 'Nilai BAST', kunci: 'nilai_bast', uang: true, lebar: 18 },
      ],
      baris: perMak, total: { bulan: 'JUMLAH', nilai_spk: perMak.reduce((a, r) => a + r.nilai_spk, 0), nilai_bast: perMak.reduce((a, r) => a + r.nilai_bast, 0) },
    },
  ]);
  catat(p.nama, 'Unduh rekap SPK & BAST', `${tahun}: ${rincian.length} baris, ${perBulan.length} bulan`);
  return unduh(c, buf, `Rekap SPK BAST ${tahun}.xlsx`);
});

