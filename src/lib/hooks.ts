import { useMutation, useQuery } from '@tanstack/react-query';
import { api, segarkan } from './api';
import type { Pengaturan, Pengguna } from './types';
import { useUmpan } from '../components/umpan';

export type InfoSaya = {
  pengguna: Pengguna | null; perluSetup: boolean; perluKodeSetup?: boolean; turnstile?: string | null; pendaftaranTerbuka?: boolean;
  /** akun pemilik platform belum ada (didaftarkan sekali saja) */
  bolehDaftarPemilik?: boolean;
  /** satker dari tautan pendaftaran umum ?daftar=<kode> */
  satkerDaftar?: { kode: string; nama: string } | null;
};
/** Kode satker dari tautan pendaftaran umum: https://alamat-aplikasi/?daftar=1220 */
export const kodeDaftar = new URLSearchParams(window.location.search).get('daftar')?.replace(/\D/g, '').slice(0, 4) ?? '';
export const useSaya = () =>
  useQuery({ queryKey: ['saya'], queryFn: () => api.get<InfoSaya>(`/auth/saya${kodeDaftar ? `?daftar=${kodeDaftar}` : ''}`), staleTime: Infinity });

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
