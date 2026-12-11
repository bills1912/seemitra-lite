export type Pengguna = {
  id: number; username: string; nama: string; peran: 'admin' | 'operator' | 'pengamat'; status?: 'aktif' | 'menunggu'; dibuat?: string;
  boleh_ekspor?: number; totp_aktif?: number; perlu_sandi?: number;
  /** nama pengelola bila sesi dibuka dari aplikasi Master Admin */
  lewat?: string;
  /** satker tempat akun berada */
  satker?: { kode: string; nama: string };
};

export type Mitra = {
  id: number; sobat_id: string | null; nama: string; nik: string | null; jenis_kelamin: string | null;
  pekerjaan: string | null; alamat: string | null; kecamatan: string | null; desa: string | null;
  no_hp: string | null; email: string | null; bank: string | null; no_rekening: string | null;
  status: 'aktif' | 'nonaktif'; catatan: string | null; dihapus: string | null;
  jumlah_kegiatan?: number; terakhir_bertugas?: string | null; honor_bulan_ini?: number; rasio_sbml?: number | null;
};

export type Kegiatan = {
  id: number; nama: string; singkatan: string | null; jenis: string; tanggal_mulai: string; tanggal_selesai: string;
  bulan_honor: string; bulan_kegiatan: string; seri_id: number | null; satuan: string; mak: string | null; target_petugas: number | null;
  tarif: Record<string, number>; keterangan: string | null; dihapus: string | null;
  jumlah_petugas: number; total_honor: number; total_volume: number;
  /** kunci tetap rincian POK di Auto POK (sama di setiap revisi) */
  pok_item?: string | null;
  /** salinan angka POK saat rincian dipilih — pembanding bila POK direvisi */
  pok_info?: InfoPok | null;
  /** jumlah mitra yang SPK/BAST-nya sudah dibuat untuk kegiatan ini (hanya di detail) */
  dokumen_terbit?: { spk?: number; bast?: number };
};
export type InfoPok = { mak: string | null; uraian: string | null; volume: number | null; satuan: string | null; harga: number | null; jumlah: number | null; versi: string | null; tahun: number | null };
/** Satu baris rincian POK dari Auto POK (RO → komponen → subkomponen → akun → detail) */
export type BarisPok = { key: string; induk: string | null; level: 'ro' | 'komponen' | 'subkomponen' | 'akun' | 'detail'; kode: string; uraian: string; volume: number | null; satuan: string; harga: number | null; jumlah: number; blokir: boolean; mak: string | null };
export type AnggaranPok = { tahun: number; versi: { id: number; nama: string; ditetapkan_pada: string } | null; baris: BarisPok[]; pemakaian: Record<string, { jumlah: number; volume: number; kegiatan: string[] }> };
export type StatusPok = {
  terhubung: boolean; alamat?: string; disimpan?: string; oleh?: string; galat?: string;
  /** Auto POK terhubung, tetapi POK satker ini belum ada di sana */
  satkerTidakAda?: boolean;
  sinkron?: { waktu: string; hasil: { tahun: number; baris: number }[] } | null;
  info?: { izin: 'baca' | 'unggah' | 'tetapkan'; namaKunci: string; satker: { kode: string; nama: string } | null; tahun: number; tahunAktif: number; daftarTahun: number[]; berlaku: { id: number; nama: string; ditetapkan_pada: string } | null; draf: { id: number; nama: string } | null };
};

export type Petugas = {
  id: number; kegiatan_id: number; mitra_id: number; peran: string; volume: number; tarif: number; honor: number;
  catatan: string | null; nama: string; sobat_id: string | null; kecamatan: string | null; desa: string | null;
  no_hp: string | null; honor_peran: Record<string, number>; mitra_dihapus: string | null;
};

export type Kandidat = {
  id: number; nama: string; sobat_id: string | null; kecamatan: string | null; desa: string | null; pekerjaan: string | null;
  peran_di_sini: string | null; bentrok: number; honor_peran: Record<string, number>;
  /** rata-rata skor penilaian dari kegiatan sebelumnya (menu Progres) */
  skor_nilai: number | null; jumlah_nilai: number;
};

export type Pengaturan = {
  nama_kantor: string; wilayah: string; alamat_kantor: string; ppk_nama: string; ppk_nip: string; ppk_jabatan: string;
  format_nomor_spk: string; format_nomor_bast: string; daftar_peran: string[]; daftar_satuan: string[]; daftar_jenis: string[]; ambang_sbml: number; jeda_pembayaran: number;
  pendaftaran_terbuka: boolean; batas_ekspor_harian: number;
};

export type BarisRekap = {
  mitra_id: number; nama: string; sobat_id: string | null; kecamatan: string | null; desa: string | null;
  bank: string | null; no_rekening: string | null; total: number;
  tugas: { kegiatan_id: number; kegiatan: string; peran: string; volume: number; satuan: string; tarif: number; honor: number; bulan_kegiatan: string; bulan_honor: string }[];
};
