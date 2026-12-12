/**
 * MITRA UNGGULAN — peringkat mitra dari penilaian semua kegiatan (menu Progres), umum atau per Kedeputian.
 * Dipakai untuk memilih mitra yang akan dialokasikan kembali ke kegiatan berikutnya
 * (di jendela "Tambah petugas" juga ada pilihan "Mitra unggulan dulu").
 */
import { Fragment, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ChevronDown, ChevronLeft, ChevronRight, Download, Star } from 'lucide-react';
import { api, unduhFile } from '../lib/api';
import { useUmpan } from '../components/umpan';
import { cocok } from '../lib/format';
import { KepalaHalaman, Kartu, Kosong, KotakCari, Memuat, Paginasi, Segmen, Tombol, cx } from '../components/ui';

type MitraUnggul = {
  mitra_id: number; nama: string; sobat_id: string | null; kecamatan: string | null; status: string;
  rata: number; nilai: number; jumlahKegiatan: number; peringkat: number; unggulan: boolean;
  kedeputian: string[]; kegiatan: { id: number; nama: string; skor: number; peran: string }[];
};
type DataUnggul = { tahun: number; kedeputian: { kode: string; nama: string }[]; mitra: MitraUnggul[] };

export function ProgresUnggulan() {
  const [param, setParam] = useSearchParams();
  const tahun = Number(param.get('tahun')) || new Date().getFullYear();
  const dep = param.get('kedeputian') ?? '';
  const atur = (k: string, v: string) => { const p = new URLSearchParams(param); if (v) p.set(k, v); else p.delete(k); setParam(p, { replace: true }); };
  const { data, isLoading } = useQuery({
    queryKey: ['progres', 'unggulan', tahun, dep],
    queryFn: () => api.get<DataUnggul>(`/progres/unggulan?tahun=${tahun}${dep ? `&kedeputian=${encodeURIComponent(dep)}` : ''}`),
  });
  const { beritahu } = useUmpan();
  const [q, setQ] = useState('');
  const [hanyaUnggul, setHanyaUnggul] = useState('semua');
  const [buka, setBuka] = useState<number | null>(null);
  const [hal, setHal] = useState(1);
  const tampil = (data?.mitra ?? []).filter((m) => (hanyaUnggul === 'semua' || m.unggulan) && (!q || cocok(`${m.nama} ${m.sobat_id ?? ''} ${m.kecamatan ?? ''}`, q)));
  const PER = 30;

  return (
    <div>
      <Link to="/progres" className="mb-3 inline-flex items-center gap-1.5 text-sm font-semibold text-stone-500 hover:text-brand-700"><ArrowLeft className="size-4" />Progres</Link>
      <KepalaHalaman judul="Mitra unggulan" sub="Peringkat dari penilaian progres semua kegiatan: cepat menuntaskan, rajin mengirim, dan banyak assignment terkirim di awal periode."
        aksi={<>
          <Tombol varian="kedua" ikon={<Download className="size-4" />}
            onClick={() => unduhFile(`/progres/unggulan/excel?tahun=${tahun}${dep ? `&kedeputian=${encodeURIComponent(dep)}` : ''}`).catch((e) => beritahu('galat', e.message))}>Unduh Excel</Tombol>
          <div className="flex items-center gap-1 rounded-2xl bg-white p-1 shadow-lembut">
            <button onClick={() => atur('tahun', String(tahun - 1))} className="rounded-xl p-2 text-stone-500 hover:bg-stone-100" aria-label="Tahun sebelumnya"><ChevronLeft className="size-4" /></button>
            <span className="min-w-14 text-center text-sm font-bold text-stone-800">{tahun}</span>
            <button onClick={() => atur('tahun', String(tahun + 1))} className="rounded-xl p-2 text-stone-500 hover:bg-stone-100" aria-label="Tahun berikutnya"><ChevronRight className="size-4" /></button>
          </div>
        </>} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="overflow-x-auto">
          <Segmen id="kedeputian" nilai={dep} ubah={(v) => { atur('kedeputian', v); setHal(1); }} opsi={[{ nilai: '', label: 'Umum' }, ...(data?.kedeputian ?? []).map((d) => ({ nilai: d.kode, label: d.nama }))]} />
        </div>
        <Segmen id="hanya-unggul" kecil nilai={hanyaUnggul} ubah={(v) => { setHanyaUnggul(v); setHal(1); }} opsi={[{ nilai: 'semua', label: 'Semua dinilai' }, { nilai: 'unggul', label: 'Unggulan saja' }]} />
        <KotakCari nilai={q} ubah={(v) => { setQ(v); setHal(1); }} placeholder="Cari mitra…" className="min-w-0 flex-1 sm:max-w-xs" />
      </div>
      <p className="mb-3 text-xs text-stone-400">Kedeputian ditentukan dari RO kegiatan (pemetaan sementara, akan diganti daftar resmi). Nilai = rata-rata skor, sedikit diturunkan bila baru dinilai di 1–2 kegiatan. Unggulan = 20% teratas dengan nilai ≥ 65.</p>

      {isLoading ? <Memuat /> : !tampil.length ? (
        <Kosong ikon={<Star className="size-7" />} judul="Belum ada mitra yang dinilai" pesan="Penilaian muncul setelah progres kegiatan diimpor (sebaiknya berkala selama pendataan) dan petugasnya tercocok dengan daftar mitra." />
      ) : (
        <Kartu className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="bg-stone-50 text-left text-[11px] font-semibold uppercase tracking-wide text-stone-500">
              <tr><th className="px-4 py-2">#</th><th className="px-2 py-2">Mitra</th><th className="px-2 py-2">Nilai</th><th className="px-2 py-2 text-right">Kegiatan dinilai</th><th className="px-2 py-2">Kedeputian</th><th className="px-4 py-2" /></tr>
            </thead>
            <tbody>
              {tampil.slice((hal - 1) * PER, hal * PER).map((m) => (
                <Fragment key={m.mitra_id}>
                  <tr className="border-t border-stone-100">
                    <td className="px-4 py-2.5 font-bold text-stone-400">{m.peringkat}</td>
                    <td className="px-2 py-2.5">
                      <Link to={`/mitra?lihat=${m.mitra_id}`} className="font-semibold text-stone-800 hover:text-brand-700">{m.nama}</Link>
                      {m.unggulan && <span className="ml-2 inline-flex items-center gap-0.5 rounded-md bg-amber-100 px-1.5 py-0.5 text-[11px] font-bold text-amber-800"><Star className="size-3 fill-current" />Unggulan</span>}
                      {m.status === 'nonaktif' && <span className="ml-2 text-xs text-stone-400">(nonaktif)</span>}
                      <div className="text-xs text-stone-400">{[m.sobat_id, m.kecamatan].filter(Boolean).join(' · ')}</div>
                    </td>
                    <td className="px-2 py-2.5">
                      <div className="flex items-center gap-2">
                        <b className={cx('w-10 tabular-nums', m.unggulan ? 'text-amber-600' : 'text-stone-800')}>{m.nilai.toLocaleString('id-ID')}</b>
                        <span className="h-1.5 w-24 overflow-hidden rounded-full bg-stone-100"><span className={cx('block h-full rounded-full', m.unggulan ? 'bg-amber-400' : 'bg-brand-500')} style={{ width: `${m.nilai}%` }} /></span>
                      </div>
                    </td>
                    <td className="px-2 py-2.5 text-right tabular-nums">{m.jumlahKegiatan}</td>
                    <td className="px-2 py-2.5 text-xs text-stone-500">{m.kedeputian.join(', ') || '—'}</td>
                    <td className="px-4 py-2.5 text-right">
                      <button onClick={() => setBuka(buka === m.mitra_id ? null : m.mitra_id)} className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700">
                        Rincian <ChevronDown className={cx('size-3.5 transition-transform', buka === m.mitra_id && 'rotate-180')} />
                      </button>
                    </td>
                  </tr>
                  {buka === m.mitra_id && (
                    <tr className="bg-stone-50/60">
                      <td />
                      <td colSpan={5} className="px-2 pb-3">
                        <ul className="space-y-1 text-xs">
                          {m.kegiatan.sort((a, b) => b.skor - a.skor).map((k) => (
                            <li key={`${k.id}-${k.peran}`} className="flex justify-between gap-3">
                              <Link to={`/progres/${k.id}?tab=nilai`} className="truncate text-stone-700 hover:text-brand-700">{k.nama} <span className="text-stone-400">· {k.peran}</span></Link>
                              <b className="tabular-nums text-stone-700">{k.skor.toLocaleString('id-ID')}</b>
                            </li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </Kartu>
      )}
      <Paginasi halaman={hal} total={tampil.length} perHalaman={PER} ubah={setHal} className="mt-4" />
    </div>
  );
}
