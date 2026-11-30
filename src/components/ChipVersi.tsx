import { motion } from 'motion/react';
import { cx } from './ui';
import { VERSI } from '../versi';

/** Chip nomor versi aplikasi (dari package.json saat build). Masuk dengan pegas, berkilau pelan sesekali. */
export function ChipVersi({ gelap, className }: { gelap?: boolean; className?: string }) {
  return (
    <motion.span
      initial={{ opacity: 0, scale: 0.7, y: 4 }} animate={{ opacity: 1, scale: 1, y: 0 }} whileHover={{ y: -1, scale: 1.04 }}
      transition={{ type: 'spring', stiffness: 420, damping: 22, delay: 0.15 }}
      title={`Versi aplikasi ${VERSI}`}
      className={cx('relative inline-flex items-center gap-1 overflow-hidden rounded-full border px-2 py-0.5 font-mono text-[10.5px] leading-none font-semibold tracking-wide select-none',
        gelap ? 'border-white/25 bg-white/10 text-white/85' : 'border-brand-200 bg-brand-50 text-brand-700', className)}>
      <motion.span aria-hidden className="pointer-events-none absolute inset-y-0 -left-1/2 w-1/2 skew-x-[-20deg] bg-gradient-to-r from-transparent via-white/80 to-transparent"
        initial={{ x: '-120%' }} animate={{ x: '420%' }} transition={{ duration: 1.4, ease: 'easeInOut', repeat: Infinity, repeatDelay: 7, delay: 1 }} />
      <span className="relative size-1.5 rounded-full bg-current opacity-70" />
      <span className="relative">v{VERSI}</span>
    </motion.span>
  );
}
