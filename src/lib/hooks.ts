import { useMutation, useQuery } from '@tanstack/react-query';
import { api, segarkan } from './api';
import type { AnggaranPok, Pengaturan, Pengguna, StatusPok } from './types';
import { useUmpan } from '../components/umpan';

export type InfoSaya = {
  pengguna: Pengguna | null; turnstile?: string | null; pendaftaranTerbuka?: boolean;
  /** kode fitur yang dimatikan dari Master Admin untuk akun ini */
  fiturNonaktif?: string[];
  /** aplikasi baru: satker pertama dibuat dari aplikasi Master Admin */
  belumAdaSatker?: boolean;
  /** satker dari tautan pendaftaran umum ?daftar=<kode> */
  satkerDaftar?: { kode: string; nama: string } | null;
};
/** Kode satker dari tautan pendaftaran umum: https://alamat-aplikasi/?daftar=1220 */
export const kodeDaftar = new URLSearchParams(window.location.search).get('daftar')?.replace(/\D/g, '').slice(0, 4) ?? '';
/** fitur(kode) → false bila fitur itu dimatikan dari Master Admin untuk akun ini */
export function useFitur() {
  const mati = useSaya().data?.fiturNonaktif ?? [];
  return (kode?: string) => !kode || !mati.includes(kode);
}
export const useSaya = () =>
  useQuery({ queryKey: ['saya'], queryFn: () => api.get<InfoSaya>(`/auth/saya${kodeDaftar ? `?daftar=${kodeDaftar}` : ''}`), staleTime: Infinity });

/** Status sambungan Auto POK satker ini (tombol "Pilih dari POK" hanya muncul bila terhubung) */
export const useStatusPok = (tahun?: number) =>
  useQuery({ queryKey: ['pok', 'status', tahun ?? null], queryFn: () => api.get<StatusPok>(`/pok/status${tahun ? `?tahun=${tahun}` : ''}`), staleTime: 60_000 });
/** Rincian POK berlaku dari Auto POK + pemakaian honor di satker ini */
export const useAnggaranPok = (tahun: number, aktif = true) =>
  useQuery({ queryKey: ['pok', 'anggaran', tahun], queryFn: () => api.get<AnggaranPok>(`/pok/anggaran?tahun=${tahun}`), staleTime: 60_000, enabled: aktif, retry: false });
export const usePengaturan = () => useQuery({ queryKey: ['pengaturan'], queryFn: () => api.get<Pengaturan>('/pengaturan'), staleTime: 60_000 });

/** Membungkus aksi simpan/hapus: tampilkan pesan sukses/gagal lalu segarkan data. */
export function useAksi<A, R = unknown>(fn: (a: A) => Promise<R>, opsi?: { sukses?: string | ((r: R, a: A) => string); setelah?: (r: R, a: A) => void; gagal?: (e: unknown) => void }) {
  const { beritahu } = useUmpan();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r, a) => {
      segarkan();
      const s = typeof opsi?.sukses === 'function' ? opsi.sukses(r, a) : opsi?.sukses;
      if (s) beritahu('sukses', s);
      opsi?.setelah?.(r, a);
    },
    onError: (e) => { beritahu('galat', (e as Error).message); opsi?.gagal?.(e); },
  });
}
