/**
 * PENARIKAN OTOMATIS DARI FASIH SM — PROTOTIPE
 *
 * Kode penarikan yang sebenarnya akan diberikan menyusul. Agar halaman Progres sudah bisa dipakai sekarang,
 * berkas ini menyediakan "colokan" (antarmuka) yang dipanggil rute Progres:
 *
 *   tarikDariFasih({ survei, periode }) → baris rekap dengan bentuk SAMA seperti file rekap Fasih yang diimpor manual
 *     (lihat tipe BarisMentah di bawah: judul kolom + isi, persis seperti CSV "Rekap pencacah ... Berbasis Wilayah").
 *
 * Cara mengaktifkan nanti:
 *   1. Isi fungsi `ambilRekapFasih` dengan kode penarikan (login/API Fasih SM) yang mengembalikan tabel teks.
 *   2. Isi variabel lingkungan di Railway (mis. FASIH_URL, FASIH_PENGGUNA, FASIH_SANDI) sesuai kebutuhan kode itu.
 *   3. Setel FASIH_AKTIF=ya. Setelah itu tombol "Tarik dari Fasih SM" dan penarikan otomatis (tiap jam) langsung jalan.
 * Selama belum aktif, tombol menampilkan pesan yang jelas dan TIDAK ADA data yang diubah.
 */
import { GagalError } from './util.ts';

export type KonfigFasih = { survei: string; periode: string };
/** Tabel teks: baris pertama = judul kolom (sama seperti file CSV rekap Fasih) */
export type BarisMentah = string[][];

export const fasihAktif = () => (process.env.FASIH_AKTIF ?? '').toLowerCase() === 'ya';

/** TEMPAT KODE PENARIKAN FASIH SM. Kembalikan tabel teks rekap (judul + isi). */
async function ambilRekapFasih(_konfig: KonfigFasih): Promise<BarisMentah> {
  throw new GagalError('Kode penarikan Fasih SM belum dipasang di server.', 501);
}

export async function tarikDariFasih(konfig: KonfigFasih): Promise<BarisMentah> {
  if (!fasihAktif()) {
    throw new GagalError('Penarikan otomatis dari Fasih SM belum diaktifkan (prototipe). Sementara itu, unduh rekap dari Fasih SM lalu impor manual di halaman ini.', 501);
  }
  if (!konfig.survei) throw new GagalError('Isi dulu ID/nama survei Fasih SM untuk kegiatan ini.');
  return ambilRekapFasih(konfig);
}
