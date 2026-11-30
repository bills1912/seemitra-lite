import { useEffect } from 'react';

/**
 * Kunci gulir halaman selama menu samping (laci) atau jendela terbuka.
 *
 * Tanpa ini, di browser HP (Chrome/Safari) jari yang menggeser menu ikut menggulir halaman
 * di belakangnya. Bilah alamat browser lalu menciut/muncul, tinggi layar berubah, dan bagian
 * bawah menu tampak "terangkat" (isi halaman terlihat di bawahnya).
 * Dengan body dibuat `position: fixed` (dan posisi gulir dipulihkan saat ditutup), halaman diam,
 * bilah alamat tidak berubah, dan menu tetap menempel sampai bawah layar.
 * Mendukung beberapa lapis sekaligus (mis. jendela di atas laci).
 */
let lapis = 0;
let simpan: { y: number; gaya: string; htmlOverflow: string } | null = null;

export function useKunciGulir(aktif: boolean) {
  useEffect(() => {
    if (!aktif || typeof document === 'undefined') return;
    const html = document.documentElement, body = document.body;
    if (lapis++ === 0) {
      const y = window.scrollY;
      simpan = { y, gaya: body.getAttribute('style') ?? '', htmlOverflow: html.style.overflow };
      const lebarScrollbar = window.innerWidth - html.clientWidth;
      html.style.overflow = 'hidden';
      Object.assign(body.style, { position: 'fixed', top: `-${y}px`, left: '0', right: '0', width: '100%', overflow: 'hidden', paddingRight: lebarScrollbar > 0 ? `${lebarScrollbar}px` : body.style.paddingRight });
    }
    return () => {
      if (--lapis === 0 && simpan) {
        const { y, gaya, htmlOverflow } = simpan;
        simpan = null;
        if (gaya) body.setAttribute('style', gaya); else body.removeAttribute('style');
        html.style.overflow = htmlOverflow;
        window.scrollTo({ top: y, behavior: 'instant' as ScrollBehavior });
      }
    };
  }, [aktif]);
}
