/**
 * Katalog fitur Seemitra Lite yang bisa dinyalakan/dimatikan dari Master Admin (tab "Kendali fitur"),
 * untuk semua, per satker, per peran (admin/operator/pengamat), atau per pengguna di satker tertentu.
 * Penegakan di server (middleware di index.ts) + menu disembunyikan di tampilan (fiturNonaktif di /api/auth/saya).
 * Urutan penting: pola yang lebih khusus ditulis lebih dulu.
 */
import { master } from './db.ts';
import { buatKendali, type DefFitur } from './kendaliFitur.ts';

const KATALOG: DefFitur[] = [
  { grup: 'Mitra', kode: 'mitra_sensitif', nama: 'Lihat NIK & rekening mitra', keterangan: 'Membuka data sensitif mitra (NIK, nomor rekening).',
    rute: [['GET', /^\/api\/mitra\/\d+\/sensitif$/]] },
  { grup: 'Mitra', kode: 'mitra_ubah', nama: 'Tambah, ubah & hapus mitra', keterangan: 'Melihat daftar mitra tetap bisa.',
    rute: [['UBAH', /^\/api\/mitra(\/\d+)?(\/pulihkan)?$/]] },
  { grup: 'Mitra', kode: 'mitra_impor', nama: 'Impor mitra dari Excel', rute: [['*', /^\/api\/mitra-impor/]] },
  { grup: 'Mitra', kode: 'mitra_ekspor', nama: 'Ekspor daftar mitra ke Excel', rute: [['GET', /^\/api\/mitra-ekspor$/]] },

  { grup: 'Kegiatan & penugasan', kode: 'penugasan', nama: 'Atur penugasan petugas', keterangan: 'Menambah, mengubah, mengimpor, dan menghapus petugas kegiatan.',
    rute: [['UBAH', /^\/api\/kegiatan\/\d+\/(petugas|petugas-impor|salin-petugas-seri|hapus-petugas-seri)$/], ['UBAH', /^\/api\/(petugas|penugasan)\b/], ['UBAH', /^\/api\/mitra\/hapus-penugasan$/]] },
  { grup: 'Kegiatan & penugasan', kode: 'kegiatan_ubah', nama: 'Tambah, ubah & hapus kegiatan', keterangan: 'Melihat kegiatan tetap bisa.',
    rute: [['UBAH', /^\/api\/kegiatan(\/\d+)?(\/pulihkan|\/salin)?$/]] },
  { grup: 'Kegiatan & penugasan', kode: 'kegiatan_ekspor', nama: 'Ekspor petugas kegiatan ke Excel', rute: [['GET', /^\/api\/kegiatan\/\d+\/ekspor$/]] },

  { grup: 'Progres', kode: 'progres_fasih', nama: 'Tarik progres dari FASIH', rute: [['*', /^\/api\/progres\/kegiatan\/\d+\/fasih/]] },
  { grup: 'Progres', kode: 'progres_impor', nama: 'Impor & hapus data progres', rute: [['POST', /^\/api\/progres\/kegiatan\/\d+\/impor$/], ['DELETE', /^\/api\/progres\/impor\/\d+$/]] },
  { grup: 'Progres', kode: 'progres', nama: 'Menu Progres', keterangan: 'Progres lapangan per kegiatan, wilayah, dan petugas.', rute: [['*', /^\/api\/progres\b/]] },

  { grup: 'Honor & dokumen', kode: 'rekap_ekspor', nama: 'Ekspor rekap honor ke Excel', rute: [['GET', /^\/api\/rekap\/ekspor$/]] },
  { grup: 'Honor & dokumen', kode: 'rekap', nama: 'Menu Rekap Honor', catatan: 'Menyembunyikan menu; data rekap tetap dibaca menu SPK & BAST.' },
  { grup: 'Honor & dokumen', kode: 'dokumen', nama: 'Menu SPK & BAST', keterangan: 'Membuat dan mencetak SPK/BAST.', rute: [['*', /^\/api\/dokumen\b/]] },
  { grup: 'Honor & dokumen', kode: 'pok', nama: 'Anggaran dari Auto POK', keterangan: 'Memilih MAK dari POK dan melihat sisa anggaran.', rute: [['*', /^\/api\/pok\b/]] },

  { grup: 'Pengaturan satker', kode: 'sbml', nama: 'Ubah batas honor (SBML)', rute: [['UBAH', /^\/api\/sbml\b/]] },
  { grup: 'Pengaturan satker', kode: 'template', nama: 'Ubah template dokumen', rute: [['UBAH', /^\/api\/template\b/]] },
  { grup: 'Pengaturan satker', kode: 'pengguna', nama: 'Kelola pengguna & undangan', keterangan: 'Tab Pengguna di Pengaturan (umumnya hanya admin satker).', rute: [['*', /^\/api\/(pengguna|undangan)\b/]] },
  { grup: 'Pengaturan satker', kode: 'cadangan', nama: 'Cadangan & pemulihan data', rute: [['*', /^\/api\/cadangan\b/]] },
  { grup: 'Pengaturan satker', kode: 'reset', nama: 'Reset data', rute: [['*', /^\/api\/reset\b/]] },
  { grup: 'Pengaturan satker', kode: 'riwayat', nama: 'Riwayat aktivitas', rute: [['*', /^\/api\/riwayat\b/]] },
];

export const kendali = buatKendali({
  katalog: KATALOG, cakupan: ['satker', 'peran', 'pengguna'],
  baca: () => (master.prepare("SELECT nilai FROM pengaturan WHERE kunci = 'kendali_fitur'").get() as { nilai: string } | undefined)?.nilai,
  tulis: (json) => master.prepare("INSERT INTO pengaturan (kunci, nilai) VALUES ('kendali_fitur', ?) ON CONFLICT(kunci) DO UPDATE SET nilai = excluded.nilai").run(json),
});
