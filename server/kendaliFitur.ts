/**
 * KENDALI FITUR — fitur aplikasi yang bisa dinyalakan/dimatikan dari Master Admin
 * untuk semua, per satker, per peran, atau per pengguna (protokol Master Admin, fitur 'kendali-fitur').
 *
 * Penilaian: pengecualian yang PALING KHUSUS menang (pengguna = 4, satker = 2, peran = 1, dijumlah).
 * Bila seimbang, "nonaktif" menang. Tanpa pengecualian yang cocok → nilai `aktif` fitur itu.
 * Berkas ini sama di semua aplikasi TypeScript (Seemitra Lite, Tempa, Auto POK) — ubah di semuanya bila perlu.
 */
export interface Pengecualian { satkerId?: number | null; peran?: string | null; penggunaId?: number | string | null; aktif: boolean; label?: string | null }
export interface AturanFitur { aktif: boolean; pengecualian: Pengecualian[] }
export type Metode = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | '*' | 'UBAH';
export interface DefFitur {
  kode: string; nama: string; keterangan?: string; grup?: string; catatan?: string;
  /** [metode, pola path API] yang ditolak bila fitur nonaktif. 'UBAH' = semua selain GET/HEAD. */
  rute?: [Metode, RegExp][];
}
export interface Konteks { satkerId?: number | null; peran?: string | null; penggunaId?: number | string | null }
export type Cakupan = 'satker' | 'peran' | 'pengguna';

export const KODE_GALAT = 'FITUR_NONAKTIF';

const skor = (p: Pengecualian) => (p.penggunaId != null ? 4 : 0) + (p.satkerId != null ? 2 : 0) + (p.peran ? 1 : 0);
const cocok = (p: Pengecualian, k: Konteks) =>
  (p.satkerId == null || p.satkerId === k.satkerId) &&
  (!p.peran || p.peran === k.peran) &&
  (p.penggunaId == null || String(p.penggunaId) === String(k.penggunaId ?? ''));

export function aktifUntuk(a: AturanFitur | undefined, k: Konteks): boolean {
  if (!a) return true;
  let terbaik = -1, hasil = a.aktif;
  for (const p of a.pengecualian) {
    if (!cocok(p, k)) continue;
    const s = skor(p);
    if (s > terbaik) { terbaik = s; hasil = p.aktif; } else if (s === terbaik && !p.aktif) hasil = false;
  }
  return hasil;
}

export function buatKendali(o: {
  katalog: DefFitur[]; cakupan: Cakupan[];
  baca: () => string | null | undefined; tulis: (json: string) => void;
}) {
  let cache: Record<string, AturanFitur> | null = null;
  const semua = (): Record<string, AturanFitur> => {
    if (cache) return cache;
    try { cache = JSON.parse(o.baca() || '{}') ?? {}; } catch { cache = {}; }
    return cache!;
  };
  const kode = new Set(o.katalog.map((f) => f.kode));

  /** kode fitur yang nonaktif untuk konteks ini (dikirim ke tampilan untuk menyembunyikan menu) */
  const nonaktif = (k: Konteks) => o.katalog.filter((f) => !aktifUntuk(semua()[f.kode], k)).map((f) => f.kode);
  const aktif = (kodeFitur: string, k: Konteks) => aktifUntuk(semua()[kodeFitur], k);

  /** fitur yang menaungi permintaan ini (yang pertama cocok) */
  function fiturRute(metode: string, path: string): DefFitur | undefined {
    const m = metode.toUpperCase();
    return o.katalog.find((f) => f.rute?.some(([mm, pola]) =>
      (mm === '*' || mm === m || (mm === 'UBAH' && m !== 'GET' && m !== 'HEAD')) && pola.test(path)));
  }
  /** null = boleh; selain itu objek galat 403 */
  function periksa(metode: string, path: string, k: Konteks): { pesan: string; kode: string; fitur: string } | null {
    const f = fiturRute(metode, path);
    if (!f || aktif(f.kode, k)) return null;
    return { pesan: `Fitur "${f.nama}" sedang dinonaktifkan untuk akun Anda oleh pengelola (Master Admin).`, kode: KODE_GALAT, fitur: f.kode };
  }

  /** isi GET /api/master/kendali-fitur */
  function untukMaster(peran: { kode: string; nama: string; keterangan?: string }[], label?: (p: Pengecualian) => string | null | undefined) {
    const s = semua();
    return {
      cakupan: o.cakupan, peran,
      fitur: o.katalog.map((f) => {
        const a = s[f.kode] ?? { aktif: true, pengecualian: [] };
        return { kode: f.kode, nama: f.nama, keterangan: f.keterangan, grup: f.grup, catatan: f.catatan, aktif: a.aktif,
          pengecualian: a.pengecualian.map((p) => ({ ...p, label: (label?.(p) ?? p.label) || null })) };
      }),
    };
  }

  /** PATCH /api/master/kendali-fitur — lempar Error berisi pesan bila tidak valid */
  function simpan(b: any, peranSah: string[]): AturanFitur {
    if (!b || typeof b !== 'object' || !kode.has(String(b.kode))) throw new Error('Fitur tidak dikenal.');
    if (typeof b.aktif !== 'boolean' || !Array.isArray(b.pengecualian) || b.pengecualian.length > 300) throw new Error('Data tidak valid.');
    const daftar: Pengecualian[] = [];
    const sudah = new Set<string>();
    for (const x of b.pengecualian) {
      if (!x || typeof x.aktif !== 'boolean') throw new Error('Data pengecualian tidak valid.');
      const p: Pengecualian = { aktif: x.aktif };
      if (x.satkerId != null) { if (!o.cakupan.includes('satker') || !Number.isInteger(x.satkerId)) throw new Error('Satker tidak berlaku di aplikasi ini.'); p.satkerId = x.satkerId; }
      if (x.peran) { if (!o.cakupan.includes('peran') || !peranSah.includes(String(x.peran))) throw new Error(`Peran "${x.peran}" tidak dikenal.`); p.peran = String(x.peran); }
      if (x.penggunaId != null && x.penggunaId !== '') {
        if (!o.cakupan.includes('pengguna') || !/^[\w.@:-]{1,80}$/.test(String(x.penggunaId))) throw new Error('Pengguna tidak valid.');
        p.penggunaId = x.penggunaId;
      }
      if (p.satkerId == null && !p.peran && p.penggunaId == null) throw new Error('Pengecualian harus menyebut satker, peran, atau pengguna.');
      if (typeof x.label === 'string' && x.label.trim()) p.label = x.label.trim().slice(0, 160);
      const k = `${p.satkerId ?? ''}|${p.peran ?? ''}|${p.penggunaId ?? ''}`;
      if (sudah.has(k)) continue;
      sudah.add(k); daftar.push(p);
    }
    const a: AturanFitur = { aktif: b.aktif, pengecualian: daftar };
    const s = { ...semua(), [b.kode]: a };
    o.tulis(JSON.stringify(s));
    cache = s;
    return a;
  }

  return { katalog: o.katalog, cakupan: o.cakupan, nonaktif, aktif, periksa, fiturRute, untukMaster, simpan, segarkan: () => { cache = null; } };
}
