/** Bantuan membaca & membuat file Excel (.xlsx). */
import ExcelJS from 'exceljs';
import { GagalError } from './util.ts';

export type Kolom = { judul: string; kunci: string; lebar?: number; uang?: boolean };

export async function buatExcel(namaSheet: string, kolom: Kolom[], baris: Record<string, unknown>[], judul?: string) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Seemitra Lite';
  const ws = wb.addWorksheet(namaSheet.slice(0, 31));
  let mulai = 1;
  if (judul) {
    ws.getCell(1, 1).value = judul;
    ws.getCell(1, 1).font = { bold: true, size: 13 };
    mulai = 3;
  }
  kolom.forEach((k, i) => {
    const sel = ws.getCell(mulai, i + 1);
    sel.value = k.judul;
    sel.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    sel.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } };
    sel.alignment = { vertical: 'middle', wrapText: true };
    ws.getColumn(i + 1).width = k.lebar ?? 18;
    if (k.uang) ws.getColumn(i + 1).numFmt = '"Rp"#,##0';
  });
  baris.forEach((b, r) => {
    kolom.forEach((k, i) => {
      const v = b[k.kunci];
      ws.getCell(mulai + 1 + r, i + 1).value = (v ?? '') as ExcelJS.CellValue;
    });
  });
  ws.views = [{ state: 'frozen', ySplit: mulai }];
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Excel beberapa lembar. `total` = baris jumlah (tebal) di akhir lembar. */
export async function buatExcelBanyak(lembar: { nama: string; judul?: string; kolom: Kolom[]; baris: Record<string, unknown>[]; total?: Record<string, unknown> }[]) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Seemitra Lite';
  for (const l of lembar) {
    const ws = wb.addWorksheet(l.nama.slice(0, 31));
    let mulai = 1;
    if (l.judul) { ws.getCell(1, 1).value = l.judul; ws.getCell(1, 1).font = { bold: true, size: 13 }; mulai = 3; }
    l.kolom.forEach((k, i) => {
      const sel = ws.getCell(mulai, i + 1);
      sel.value = k.judul;
      sel.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      sel.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } };
      sel.alignment = { vertical: 'middle', wrapText: true };
      ws.getColumn(i + 1).width = k.lebar ?? 18;
      if (k.uang) ws.getColumn(i + 1).numFmt = '"Rp"#,##0';
    });
    const semua = l.total ? [...l.baris, l.total] : l.baris;
    semua.forEach((b, r) => l.kolom.forEach((k, i) => { ws.getCell(mulai + 1 + r, i + 1).value = (b[k.kunci] ?? '') as ExcelJS.CellValue; }));
    if (l.total) ws.getRow(mulai + semua.length).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: mulai }];
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const normal = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Membaca teks CSV (pemisah koma, titik koma, atau tab — dideteksi otomatis). */
function bacaCsv(teks: string): string[][] {
  teks = teks.replace(/^﻿/, '');
  const barisPertama = teks.split(/\r?\n/, 1)[0] ?? '';
  const hitung = (c: string) => barisPertama.split(c).length;
  const pemisah = [';', '\t', ','].reduce((a, b) => (hitung(b) > hitung(a) ? b : a), ',');
  const hasil: string[][] = [];
  let baris: string[] = [], sel = '', kutip = false;
  for (let i = 0; i < teks.length; i++) {
    const ch = teks[i];
    if (kutip) {
      if (ch === '"' && teks[i + 1] === '"') { sel += '"'; i++; }
      else if (ch === '"') kutip = false;
      else sel += ch;
    } else if (ch === '"') kutip = true;
    else if (ch === pemisah) { baris.push(sel); sel = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && teks[i + 1] === '\n') i++;
      baris.push(sel); hasil.push(baris); baris = []; sel = '';
    } else sel += ch;
  }
  if (sel || baris.length) { baris.push(sel); hasil.push(baris); }
  return hasil;
}

/** Batas impor agar file raksasa tidak membuat server macet */
const MAKS_BARIS_IMPOR = 5000;
const MAKS_KOLOM_IMPOR = 50;
type Batas = { baris: number; kolom: number };
function cekUkuranTabel(baris: number, kolom: number, batas: Batas = { baris: MAKS_BARIS_IMPOR, kolom: MAKS_KOLOM_IMPOR }) {
  if (baris > batas.baris + 10) throw new GagalError(`File terlalu besar: maksimal ${batas.baris.toLocaleString('id-ID')} baris per impor. Bagi file menjadi beberapa bagian.`);
  if (kolom > batas.kolom) throw new GagalError(`File terlalu lebar: maksimal ${batas.kolom} kolom. Hapus kolom yang tidak dipakai.`);
}

/** Membaca sheet pertama Excel (.xlsx) menjadi tabel teks. */
async function bacaXlsx(buf: ArrayBuffer, batas: Batas = { baris: MAKS_BARIS_IMPOR, kolom: MAKS_KOLOM_IMPOR }): Promise<string[][]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as ArrayBuffer);
  const ws = wb.worksheets[0];
  if (!ws) return [];
  cekUkuranTabel(ws.rowCount, ws.columnCount, batas);
  const MAKS_KOLOM_IMPOR = batas.kolom;
  const jumlahKolom = Math.min(ws.columnCount, MAKS_KOLOM_IMPOR);
  const hasil: string[][] = [];
  for (let r = 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const isi: string[] = [];
    const sampai = Math.min(Math.max(jumlahKolom, row.cellCount), MAKS_KOLOM_IMPOR);
    for (let c = 1; c <= sampai; c++) isi.push(String(row.getCell(c).text ?? '').trim());
    hasil.push(isi);
  }
  return hasil;
}

/**
 * Membaca file Excel (.xlsx) / CSV apa adanya menjadi tabel teks (semua kolom), dengan batas ukuran sendiri.
 * Dipakai impor progres (file rekap Fasih bisa puluhan ribu baris).
 */
export async function bacaTabel(buf: ArrayBuffer, namaFile: string, batas: Batas): Promise<string[][]> {
  const awal = new Uint8Array(buf.slice(0, 8));
  if (awal[0] === 0xd0 && awal[1] === 0xcf) throw new GagalError('Format .xls (Excel lama) belum didukung. Simpan ulang sebagai .xlsx atau .csv.');
  if (awal[0] === 0x50 && awal[1] === 0x4b) {
    try { return await bacaXlsx(buf, batas); }
    catch (e) { if (e instanceof GagalError) throw e; throw new GagalError('File Excel tidak dapat dibaca. Pastikan file tidak rusak dan berformat .xlsx.'); }
  }
  if (!/\.(csv|txt|tsv)$/i.test(namaFile)) throw new GagalError('Format file tidak dikenali. Gunakan file CSV (.csv) atau Excel (.xlsx).');
  const tabel = bacaCsv(new TextDecoder('utf-8').decode(buf));
  cekUkuranTabel(tabel.length, Math.max(0, ...tabel.slice(0, 20).map((b) => b.length)), batas);
  return tabel;
}

/**
 * Membaca file Excel (.xlsx) atau CSV (.csv) lalu mengembalikan baris berupa objek { kunci: nilai }
 * sesuai peta judul kolom. Baris judul dicari otomatis pada 10 baris pertama.
 */
export async function bacaExcel(buf: ArrayBuffer, peta: Record<string, string[]>, namaFile = '') {
  const awal = new Uint8Array(buf.slice(0, 8));
  const zip = awal[0] === 0x50 && awal[1] === 0x4b; // .xlsx = arsip zip "PK"
  const xlsLama = awal[0] === 0xd0 && awal[1] === 0xcf;
  if (xlsLama) throw new GagalError('Format .xls (Excel lama) belum didukung. Buka file di Excel lalu "Simpan Sebagai" format .xlsx atau .csv.');
  let tabel: string[][];
  if (zip) {
    try { tabel = await bacaXlsx(buf); }
    catch (e) {
      if (e instanceof GagalError) throw e;
      throw new GagalError('File Excel tidak dapat dibaca. Pastikan file tidak rusak dan berformat .xlsx.');
    }
  } else if (/\.(csv|txt|tsv)$/i.test(namaFile) || !namaFile) {
    tabel = bacaCsv(new TextDecoder('utf-8').decode(buf));
    cekUkuranTabel(tabel.length, Math.max(0, ...tabel.slice(0, 20).map((b) => b.length)));
  } else {
    throw new GagalError('Format file tidak dikenali. Gunakan file Excel (.xlsx) atau CSV (.csv).');
  }

  // cari baris judul
  let barisJudul = -1;
  let indeks: Record<string, number> = {};
  for (let r = 0; r < Math.min(10, tabel.length); r++) {
    const ketemu: Record<string, number> = {};
    tabel[r].forEach((sel, c) => {
      const t = normal(sel);
      for (const [kunci, alias] of Object.entries(peta)) if (!(kunci in ketemu) && alias.some((a) => normal(a) === t)) ketemu[kunci] = c;
    });
    if (Object.keys(ketemu).length > Object.keys(indeks).length) {
      indeks = ketemu;
      barisJudul = r;
      if (Object.keys(ketemu).length >= 2) break;
    }
  }
  if (barisJudul < 0) return [];
  const hasil: Record<string, string>[] = [];
  for (let r = barisJudul + 1; r < tabel.length; r++) {
    const obj: Record<string, string> = {};
    let ada = false;
    for (const [kunci, c] of Object.entries(indeks)) {
      const v = (tabel[r][c] ?? '').trim();
      if (v) ada = true;
      obj[kunci] = v;
    }
    if (ada) hasil.push(obj);
  }
  return hasil;
}
