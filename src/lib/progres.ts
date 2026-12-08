/** Tipe & perhitungan untuk halaman Progres (kegiatan, wilayah, petugas). */
export type Kategori = 'selesai' | 'terkirim' | 'draf' | 'ditolak' | 'dicabut' | 'lainnya' | 'belum';
export type PetaKategori = Record<Kategori, number>;

export const KATEGORI: { kunci: Kategori; label: string; warna: string; teks: string; penjelasan: string }[] = [
  { kunci: 'selesai', label: 'Selesai', warna: 'bg-emerald-500', teks: 'text-emerald-700', penjelasan: 'Disetujui pengawas / diselesaikan admin' },
  { kunci: 'terkirim', label: 'Terkirim', warna: 'bg-sky-500', teks: 'text-sky-700', penjelasan: 'Sudah dikirim pencacah/responden, menunggu pemeriksaan' },
  { kunci: 'draf', label: 'Draf', warna: 'bg-amber-400', teks: 'text-amber-700', penjelasan: 'Masih dikerjakan (belum dikirim)' },
  { kunci: 'ditolak', label: 'Ditolak', warna: 'bg-rose-500', teks: 'text-rose-700', penjelasan: 'Dikembalikan untuk diperbaiki' },
  { kunci: 'dicabut', label: 'Dicabut', warna: 'bg-stone-400', teks: 'text-stone-600', penjelasan: 'Penugasan dicabut/dibatalkan' },
  { kunci: 'lainnya', label: 'Lainnya', warna: 'bg-violet-400', teks: 'text-violet-700', penjelasan: 'Status lain' },
  { kunci: 'belum', label: 'Belum', warna: 'bg-stone-200', teks: 'text-stone-500', penjelasan: 'Belum ada status (sisa dari total penugasan)' },
];
export const META_KATEGORI = Object.fromEntries(KATEGORI.map((k) => [k.kunci, k])) as Record<Kategori, (typeof KATEGORI)[number]>;
export const kosongKategori = (): PetaKategori => ({ selesai: 0, terkirim: 0, draf: 0, ditolak: 0, dicabut: 0, lainnya: 0, belum: 0 });

/** % terkirim = (selesai + terkirim) / total ; % selesai = selesai / total */
export const persenTerkirim = (k: PetaKategori, total: number) => (total ? ((k.selesai + k.terkirim) / total) * 100 : 0);
export const persenSelesai = (k: PetaKategori, total: number) => (total ? (k.selesai / total) * 100 : 0);
export const fmtPersen = (n: number) => `${n >= 99.95 || n === 0 ? Math.round(n) : n.toFixed(1).replace('.', ',')}%`;

export type Ringkasan = { total: number; status: Record<string, number>; kategori: PetaKategori; petugas: number; wilayah: number; peranUtama: string | null };
export type Administrasi = { petugas: number; spk: number; bast: number };
export type KegiatanProgres = {
  id: number; nama: string; singkatan: string | null; jenis: string; tanggal_mulai: string; tanggal_selesai: string; bulan_honor: string; mak: string | null;
  bulan_kegiatan: string | null; seri_id: number | null;
  /** kunci kegiatan berulang (bulanan/2 bulanan/triwulanan/semesteran) → digabung jadi satu kartu */
  seri: string | null; namaSeri: string; periode: string;
  ro: string | null;
  /** asal RO: dipilih manual, dari kode MAK, atau belum ada */
  roSumber: 'manual' | 'mak' | null;
  saranRo: { kode: string; alasan: string } | null;
  progres: (Ringkasan & { id: number; waktu: string; sumber: 'manual' | 'fasih' }) | null;
  administrasi: Administrasi;
  fasih: { survei: string; otomatis: number; terakhir: string | null; pesan: string | null } | null;
};
export const persenAdministrasi = (a: Administrasi) => (a.petugas ? ((a.spk + a.bast) / (a.petugas * 2)) * 100 : 0);

/** Baris rincian (ringkas, urutan sama dengan server) */
export type BarisMentah = [string, string, string, string, string, string, string, string, string, string, string, number, number[]];
export type Baris = {
  kode_wilayah: string; kode_kec: string; nama_kec: string; kode_desa: string; nama_desa: string; kode_sls: string; nama_sls: string; sub_sls: string;
  email: string; nama: string; peran: string; total: number; status: number[]; kunci: string; kategori: PetaKategori;
};
export type DetailProgres = {
  /** periode lain dari kegiatan berulang yang sama (kosong bila kegiatan biasa) */
  seri: { id: number; periode: string }[]; namaSeri: string | null;
  kegiatan: { id: number; nama: string; singkatan: string | null; jenis: string; tanggal_mulai: string; tanggal_selesai: string; bulan_honor: string; bulan_spk: string; mak: string | null; satuan: string };
  impor: { id: number; waktu: string; sumber: string; nama_file: string; oleh: string; ringkasan: Ringkasan } | null;
  kolom: { nama: string; kategori: Kategori }[];
  baris: BarisMentah[];
  petugasMitra: Record<string, { id: number; nama: string }>;
  riwayat: { id: number; waktu: string; sumber: string; nama_file: string; jumlah_baris: number; diimpor_oleh: string; ringkasan: Ringkasan }[];
  administrasi: { mitra_id: number; nama: string; peran: string; honor: number; spk: string | null; bast: string | null }[];
  fasih: { survei: string; periode: string; otomatis: number; terakhir: string | null; pesan: string | null } | null;
  fasihAktif: boolean;
};

export function bukaBaris(d: DetailProgres): Baris[] {
  return d.baris.map((b) => {
    const kategori = kosongKategori();
    let isi = 0;
    b[12].forEach((n, i) => { kategori[d.kolom[i]?.kategori ?? 'lainnya'] += n; isi += n; });
    kategori.belum += Math.max(0, b[11] - isi);
    return {
      kode_wilayah: b[0], kode_kec: b[1], nama_kec: b[2], kode_desa: b[3], nama_desa: b[4], kode_sls: b[5], nama_sls: b[6], sub_sls: b[7],
      email: b[8], nama: b[9], peran: b[10], total: b[11], status: b[12], kunci: b[8] || b[9].toLowerCase().trim(), kategori,
    };
  });
}

/** Kelompok hasil agregasi (wilayah atau petugas) */
export type Kelompok = { kunci: string; label: string; sub?: string; total: number; kategori: PetaKategori; status: number[]; jumlah: number; petugas: Set<string>; baris: Baris[] };
export function kelompokkan(baris: Baris[], kunciDari: (b: Baris) => string, labelDari: (b: Baris) => { label: string; sub?: string }, jumlahStatus: number): Kelompok[] {
  const peta = new Map<string, Kelompok>();
  for (const b of baris) {
    const k = kunciDari(b);
    let g = peta.get(k);
    if (!g) { g = { kunci: k, ...labelDari(b), total: 0, kategori: kosongKategori(), status: Array(jumlahStatus).fill(0), jumlah: 0, petugas: new Set(), baris: [] }; peta.set(k, g); }
    g.total += b.total; g.jumlah++; g.petugas.add(b.kunci); g.baris.push(b);
    for (const kk of Object.keys(b.kategori) as Kategori[]) g.kategori[kk] += b.kategori[kk];
    b.status.forEach((n, i) => { g!.status[i] += n; });
  }
  return [...peta.values()];
}

/** Nama tampilan petugas: nama mitra bila cocok, kalau tidak nama di file (sering berupa email) */
export const namaPetugas = (b: { kunci: string; nama: string }, mitra: DetailProgres['petugasMitra']) => mitra[b.kunci]?.nama ?? b.nama;
