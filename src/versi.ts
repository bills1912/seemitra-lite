/** Nomor versi aplikasi — diambil dari "version" di package.json saat build (lihat vite.config.ts). */
declare const __VERSI__: string;
export const VERSI: string = typeof __VERSI__ === 'string' ? __VERSI__ : '0.0.0';
