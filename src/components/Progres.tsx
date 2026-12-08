/** Komponen tampilan progres yang dipakai bersama (batang bertumpuk, legenda, cincin persen, dialog impor). */
import { useState } from 'react';
import { motion } from 'motion/react';
import { Download, Upload } from 'lucide-react';
import { kirimFile, unduhFile } from '../lib/api';
import { useAksi } from '../lib/hooks';
import { queryClient } from '../lib/api';
import { KATEGORI, META_KATEGORI, fmtPersen, type Kategori, type PetaKategori } from '../lib/progres';
import { useUmpan } from './umpan';
import { AreaUnggah, Jendela, Tombol, cx } from './ui';

/** Batang bertumpuk per kategori. Klik segmen → onPilih(kategori). */
export function BatangKategori({ kategori, total, tebal, onPilih, aktif }: {
  kategori: PetaKategori; total: number; tebal?: boolean; onPilih?: (k: Kategori) => void; aktif?: Kategori | null;
}) {
  const t = total || Object.values(kategori).reduce((s, n) => s + n, 0);
  return (
    <div className={cx('flex w-full overflow-hidden rounded-full bg-stone-100', tebal ? 'h-3.5' : 'h-2')}>
      {t > 0 && KATEGORI.map((k) => {
        const n = kategori[k.kunci];
        if (!n) return null;
        const lebar = (n / t) * 100;
        return (
          <motion.button type="button" key={k.kunci} title={`${k.label}: ${n.toLocaleString('id-ID')} (${fmtPersen(lebar)})`}
            initial={{ width: 0 }} animate={{ width: `${lebar}%` }} transition={{ duration: 0.6, ease: 'easeOut' }}
            onClick={onPilih ? (e) => { e.stopPropagation(); e.preventDefault(); onPilih(k.kunci); } : undefined}
            className={cx('h-full shrink-0 transition', k.warna, onPilih ? 'cursor-pointer hover:brightness-110' : 'cursor-default', aktif && aktif !== k.kunci && 'opacity-30')} />
        );
      })}
    </div>
  );
}

/** Legenda kategori dengan angka; bisa diklik untuk memilih/menyaring */
export function LegendaKategori({ kategori, total, onPilih, aktif, ringkas }: {
  kategori: PetaKategori; total: number; onPilih?: (k: Kategori) => void; aktif?: Kategori | null; ringkas?: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1.5">
      {KATEGORI.filter((k) => kategori[k.kunci] > 0 || (!ringkas && k.kunci !== 'lainnya')).map((k) => (
        <button type="button" key={k.kunci} disabled={!onPilih} onClick={() => onPilih?.(k.kunci)} title={k.penjelasan}
          className={cx('inline-flex items-center gap-1.5 rounded-lg px-1.5 py-0.5 text-xs transition', onPilih && 'hover:bg-stone-100', aktif === k.kunci && 'bg-stone-100 ring-1 ring-stone-300', aktif && aktif !== k.kunci && 'opacity-50')}>
          <span className={cx('size-2.5 rounded-full', k.warna)} />
          <span className="text-stone-500">{k.label}</span>
          <b className="text-stone-800">{kategori[k.kunci].toLocaleString('id-ID')}</b>
          {!ringkas && total > 0 && <span className="text-stone-400">({fmtPersen((kategori[k.kunci] / total) * 100)})</span>}
        </button>
      ))}
    </div>
  );
}

/** Cincin persen */
export function Cincin({ persen, ukuran = 76, warna = 'stroke-brand-500', label }: { persen: number; ukuran?: number; warna?: string; label?: string }) {
  const tebal = ukuran < 70 ? 5 : 7;
  const r = ukuran / 2 - tebal;
  const keliling = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(100, persen));
  return (
    <div className="relative shrink-0" style={{ width: ukuran, height: ukuran }}>
      <svg width={ukuran} height={ukuran} className="-rotate-90">
        <circle cx={ukuran / 2} cy={ukuran / 2} r={r} strokeWidth={tebal} className="fill-none stroke-stone-100" />
        <motion.circle cx={ukuran / 2} cy={ukuran / 2} r={r} strokeWidth={tebal} strokeLinecap="round" className={cx('fill-none', warna)}
          strokeDasharray={keliling} initial={{ strokeDashoffset: keliling }} animate={{ strokeDashoffset: keliling * (1 - p / 100) }} transition={{ duration: 0.9, ease: 'easeOut' }} />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center leading-tight">
        <div>
          <div className="font-extrabold tracking-tight text-stone-900" style={{ fontSize: Math.min(15, Math.round(ukuran * 0.19)) }}>{fmtPersen(p)}</div>
          {label && <div className="text-[10px] font-semibold text-stone-400">{label}</div>}
        </div>
      </div>
    </div>
  );
}

export const TitikKategori = ({ k }: { k: Kategori }) => <span className={cx('inline-block size-2.5 shrink-0 rounded-full', META_KATEGORI[k].warna)} />;

/** Dialog impor file rekap (manual) untuk satu kegiatan */
export function JendelaImpor({ kegiatan, tutup }: { kegiatan: { id: number; nama: string } | null; tutup: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [hasil, setHasil] = useState<{ ringkasan: { total: number; petugas: number; wilayah: number }; kolom: string[]; peringatan: string[] } | null>(null);
  const { beritahu } = useUmpan();
  const impor = useAksi(() => kirimFile<{ ringkasan: { total: number; petugas: number; wilayah: number }; kolom: string[]; peringatan: string[] }>(`/progres/kegiatan/${kegiatan!.id}/impor`, file!), {
    sukses: 'Data progres diperbarui.',
    setelah: (r) => { setHasil(r); setFile(null); queryClient.invalidateQueries({ queryKey: ['progres'] }); },
  });
  const selesai = () => { tutup(); setFile(null); setHasil(null); };
  return (
    <Jendela buka={!!kegiatan} tutup={selesai} judul="Impor data progres" sub={kegiatan?.nama}
      kaki={hasil ? <Tombol onClick={selesai}>Selesai</Tombol> : <>
        <Tombol varian="hantu" onClick={selesai}>Batal</Tombol>
        <Tombol ikon={<Upload className="size-4" />} memuat={impor.isPending} disabled={!file} onClick={() => impor.mutate(undefined)}>Impor</Tombol>
      </>}>
      {hasil ? (
        <div className="space-y-3 text-sm">
          <p className="rounded-2xl bg-emerald-50 p-4 text-emerald-900">Berhasil: <b>{hasil.ringkasan.total.toLocaleString('id-ID')}</b> penugasan, <b>{hasil.ringkasan.petugas}</b> petugas, <b>{hasil.ringkasan.wilayah.toLocaleString('id-ID')}</b> wilayah.</p>
          <div><div className="mb-1 text-xs font-semibold text-stone-500">Status yang dikenali</div>
            <div className="flex flex-wrap gap-1.5">{hasil.kolom.map((k) => <span key={k} className="rounded-lg bg-stone-100 px-2 py-0.5 text-xs text-stone-600">{k}</span>)}</div></div>
          {hasil.peringatan.map((p) => <p key={p} className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900">{p}</p>)}
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-stone-500">Unggah rekap progres (CSV atau Excel), mis. ekspor <b>Fasih SM → Rekap pencacah berbasis wilayah</b>. Kolom wilayah, petugas, total penugasan, dan setiap kolom status dikenali otomatis — status survei apa pun bisa dipakai.</p>
          <AreaUnggah terima=".csv,.xlsx,.txt" file={file} pilih={setFile} teks="Seret file rekap ke sini atau klik untuk memilih (maks. 20 MB)" />
          <button type="button" onClick={() => unduhFile('/progres/contoh').catch((e) => beritahu('galat', e.message))} className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-700 hover:underline">
            <Download className="size-3.5" />Unduh contoh format
          </button>
        </div>
      )}
    </Jendela>
  );
}
