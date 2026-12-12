/**
 * Tren progres per petugas (time series) & penilaian mitra — dipakai di detail kegiatan menu Progres.
 *  - TabTren   : deteksi petugas yang terindikasi belum turun lapangan (belum mulai / stagnan / lambat / lonjakan)
 *  - TabNilai  : peringkat mitra kegiatan ini (kecepatan, frekuensi, jumlah kiriman di waktu cepat)
 */
import { Fragment, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ChevronDown, Download, Info, Star, TrendingUp } from 'lucide-react';
import { api, queryClient, unduhFile } from '../lib/api';
import { useUmpan } from './umpan';
import { useAksi } from '../lib/hooks';
import { cocok, tanggal } from '../lib/format';
import { Jendela, Kartu, Kolom, KotakCari, Memuat, Paginasi, Segmen, Tombol, cx } from './ui';

export type Indikasi = 'belum_mulai' | 'stagnan' | 'lambat' | 'wajar' | 'selesai';
type Titik = { tanggal: string; kirim: number; tersentuh: number; selesai: number; terkirim: number; draf: number; ditolak: number; total: number };
type HariAktivitas = { tanggal: string; adaData: boolean; selesai: number; terkirim: number; draf: number; ditolak: number; kirimKum: number; persen: number };
type PetugasTren = {
  kunci: string; nama: string; email: string | null; peran: string; mitra_id: number | null;
  total: number; kirim: number; persen: number; harapan: number; seri: Titik[]; tambahHarian: number[];
  hariTanpaKemajuan: number; lajuPerHari: number; indikasi: Indikasi; alasan: string; lonjakan: string | null;
  harian: HariAktivitas[]; terakhirAktif: string | null; pernahAktif: boolean; hariIdle: number; hariAktif: number; rataPerHari: number;
};
type DataTren = {
  tanggal: string[]; porsiWaktu: number; akhir: string; petugas: PetugasTren[]; ringkas: Record<Indikasi, number>; lonjakan: number;
  ambang: { hariBelumMulai: number; hariStagnan: number; rasioLambat: number; porsiCepat: number; porsiLonjakan: number };
  kegiatan: { id: number; nama: string; tanggal_mulai: string; tanggal_selesai: string };
};

export const META_INDIKASI: Record<Indikasi, { label: string; kelas: string; garis: string; titik: string }> = {
  belum_mulai: { label: 'Belum mulai', kelas: 'bg-rose-100 text-rose-800', garis: 'stroke-rose-500', titik: 'bg-rose-500' },
  stagnan: { label: 'Stagnan', kelas: 'bg-orange-100 text-orange-800', garis: 'stroke-orange-500', titik: 'bg-orange-500' },
  lambat: { label: 'Lambat', kelas: 'bg-amber-100 text-amber-800', garis: 'stroke-amber-500', titik: 'bg-amber-500' },
  wajar: { label: 'Wajar', kelas: 'bg-sky-100 text-sky-800', garis: 'stroke-sky-400', titik: 'bg-sky-400' },
  selesai: { label: 'Selesai', kelas: 'bg-emerald-100 text-emerald-800', garis: 'stroke-emerald-500', titik: 'bg-emerald-500' },
};
const URUT: Indikasi[] = ['belum_mulai', 'stagnan', 'lambat', 'wajar', 'selesai'];
const tglPendek = (t: string) => `${Number(t.slice(8, 10))}/${Number(t.slice(5, 7))}`;

export function TabTren({ kegiatanId }: { kegiatanId: number }) {
  const { data, isLoading, error } = useQuery({ queryKey: ['progres', 'tren', kegiatanId], queryFn: () => api.get<DataTren>(`/progres/kegiatan/${kegiatanId}/tren`) });
  const [saring, setSaring] = useState<Indikasi | 'lonjakan' | 'semua'>('semua');
  const [peran, setPeran] = useState('semua');
  const [q, setQ] = useState('');
  const [hal, setHal] = useState(1);
  const [sorot, setSorot] = useState<string | null>(null);
  // deteksi "tanpa pergerakan N hari" seperti EWS SE2026 (idle 1/2/3/5/7 hari)
  const [idle, setIdle] = useState<number | null>(null);
  const [jenisIdle, setJenisIdle] = useState<'semua' | 'belum' | 'diam'>('semua');
  const [buka, setBuka] = useState<string | null>(null);
  const daftarPeran = useMemo(() => [...new Set((data?.petugas ?? []).map((p) => p.peran).filter(Boolean))], [data]);
  if (isLoading) return <Memuat />;
  if (error || !data) return <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{(error as Error)?.message ?? 'Gagal memuat tren.'}</p>;
  const kenaIdle = (p: PetugasTren, n: number) => p.indikasi !== 'selesai' && p.hariIdle >= n;
  const tampil = data.petugas.filter((p) => (saring === 'semua' || (saring === 'lonjakan' ? p.lonjakan : p.indikasi === saring))
    && (idle === null || (kenaIdle(p, idle) && (jenisIdle === 'semua' || (jenisIdle === 'belum' ? !p.pernahAktif : p.pernahAktif))))
    && (peran === 'semua' || p.peran === peran) && (!q || cocok(`${p.nama} ${p.email ?? ''}`, q)))
    .sort((a, b) => (idle !== null ? b.hariIdle - a.hariIdle : 0));
  const dasarIdle = data.petugas.filter((p) => (peran === 'semua' || p.peran === peran));
  const PER = 25;
  const isiHal = tampil.slice((hal - 1) * PER, hal * PER);
  // 14 hari kalender terakhir (hari tanpa impor tetap tampil)
  const hariTampil: string[] = [];
  if (data.tanggal.length) for (let i = 13; i >= 0; i--) { const t = new Date(Date.parse(`${data.akhir}T00:00:00Z`) - i * 864e5).toISOString().slice(0, 10); if (t >= data.tanggal[0]) hariTampil.push(t); }
  const perhatian = data.ringkas.belum_mulai + data.ringkas.stagnan + data.ringkas.lambat;

  return (
    <div className="space-y-4">
      <Kartu className="p-4">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 font-bold text-stone-900"><TrendingUp className="size-4 text-brand-600" />Deteksi petugas yang belum turun lapangan</h3>
            <p className="mt-0.5 text-xs text-stone-500">
              {data.tanggal.length} hari pengamatan ({data.tanggal.length ? `${tanggal(data.tanggal[0])} – ${tanggal(data.akhir)}` : '—'}) · waktu kegiatan berjalan {Math.round(data.porsiWaktu * 100)}%.
              Setiap impor/tarikan progres menambah satu titik; satu hari diwakili impor terakhirnya.
            </p>
          </div>
          {perhatian > 0 && <span className="flex items-center gap-1.5 rounded-xl bg-rose-50 px-3 py-1.5 text-sm font-semibold text-rose-700"><AlertTriangle className="size-4" />{perhatian} petugas perlu dicek</span>}
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => { setSaring('semua'); setHal(1); }} className={cx('rounded-xl px-3 py-1.5 text-sm font-semibold', saring === 'semua' ? 'bg-stone-800 text-white' : 'bg-stone-100 text-stone-600')}>Semua {data.petugas.length}</button>
          {URUT.map((i) => (
            <button key={i} onClick={() => { setSaring(i); setHal(1); }} className={cx('flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-semibold transition', saring === i ? 'ring-2 ring-stone-800' : '', META_INDIKASI[i].kelas)}>
              <span className={cx('size-2 rounded-full', META_INDIKASI[i].titik)} />{META_INDIKASI[i].label} {data.ringkas[i]}
            </button>
          ))}
          {data.lonjakan > 0 && (
            <button onClick={() => { setSaring('lonjakan'); setHal(1); }} className={cx('flex items-center gap-1.5 rounded-xl bg-violet-100 px-3 py-1.5 text-sm font-semibold text-violet-800', saring === 'lonjakan' && 'ring-2 ring-stone-800')}>
              Lonjakan {data.lonjakan}
            </button>
          )}
        </div>
        {data.tanggal.length > 0 && <GrafikTren data={data} tampil={tampil} sorot={sorot} />}
        <p className="mt-2 flex gap-1.5 text-[11px] text-stone-400"><Info className="size-3.5 shrink-0" />
          Belum mulai = belum ada assignment dibuka/dikirim setelah {data.ambang.hariBelumMulai} hari · Stagnan = tidak ada kemajuan ≥ {data.ambang.hariStagnan} hari ·
          Lambat = terkirim &lt; {Math.round(data.ambang.rasioLambat * 100)}% dari harapan menurut waktu berjalan · Lonjakan = bertambah ≥ {Math.round(data.ambang.porsiLonjakan * 100)}% target dalam sehari setelah lama diam.
        </p>
      </Kartu>

      <Kartu className="p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-bold text-stone-900">Petugas tanpa pergerakan</h3>
            <p className="text-xs text-stone-500">Tidak ada kiriman maupun assignment yang mulai dibuka selama N hari terakhir (s.d. {tanggal(data.akhir)}).</p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-stone-500">Idle selama</span>
            {[1, 2, 3, 5, 7].map((n) => (
              <button key={n} onClick={() => { setIdle(idle === n ? null : n); setJenisIdle('semua'); setHal(1); }}
                className={cx('rounded-lg px-2.5 py-1 text-xs font-bold transition', idle === n ? 'bg-rose-600 text-white' : 'bg-stone-100 text-stone-600 hover:bg-stone-200')}>
                {n} hari
              </button>
            ))}
          </div>
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          {[1, 2, 3].map((n) => {
            const jml = dasarIdle.filter((p) => kenaIdle(p, n)).length;
            return (
              <button key={n} onClick={() => { setIdle(n); setJenisIdle('semua'); setHal(1); }}
                className={cx('rounded-xl border p-3 text-left transition', idle === n && jenisIdle === 'semua' ? 'border-rose-400 bg-rose-50' : 'border-stone-100 bg-stone-50 hover:border-rose-200')}>
                <div className={cx('text-2xl font-extrabold tabular-nums', jml ? 'text-rose-600' : 'text-emerald-600')}>{jml}</div>
                <div className="text-xs text-stone-500">tidak bergerak ≥ {n} hari</div>
              </button>
            );
          })}
        </div>
        {idle !== null && (
          <div className="mt-3 flex flex-wrap gap-2 text-sm">
            <button onClick={() => { setJenisIdle(jenisIdle === 'belum' ? 'semua' : 'belum'); setHal(1); }}
              className={cx('rounded-xl px-3 py-1.5 font-semibold', jenisIdle === 'belum' ? 'bg-rose-600 text-white' : 'bg-rose-50 text-rose-700')}>
              ⛔ Belum pernah bergerak {dasarIdle.filter((p) => kenaIdle(p, idle) && !p.pernahAktif).length}
            </button>
            <button onClick={() => { setJenisIdle(jenisIdle === 'diam' ? 'semua' : 'diam'); setHal(1); }}
              className={cx('rounded-xl px-3 py-1.5 font-semibold', jenisIdle === 'diam' ? 'bg-orange-500 text-white' : 'bg-orange-50 text-orange-700')}>
              ⚠ Sempat bergerak, lalu diam {idle}+ hari {dasarIdle.filter((p) => kenaIdle(p, idle) && p.pernahAktif).length}
            </button>
            <button onClick={() => { setIdle(null); setHal(1); }} className="rounded-xl px-3 py-1.5 font-semibold text-stone-500 hover:bg-stone-100">Hapus saringan idle</button>
          </div>
        )}
      </Kartu>

      <div className="flex flex-wrap items-center gap-2">
        {daftarPeran.length > 1 && <Segmen id="peran-tren" kecil nilai={peran} ubah={(v) => { setPeran(v); setHal(1); }} opsi={[{ nilai: 'semua', label: 'Semua' }, ...daftarPeran.map((p) => ({ nilai: p, label: p }))]} />}
        <KotakCari nilai={q} ubah={(v) => { setQ(v); setHal(1); }} placeholder="Cari petugas…" className="min-w-0 flex-1 sm:max-w-xs" />
      </div>

      <Kartu className="overflow-x-auto">
        <table className="w-full min-w-[920px] text-sm">
          <thead className="bg-stone-50 text-left text-[11px] font-semibold uppercase tracking-wide text-stone-500">
            <tr>
              <th className="px-4 py-2">Petugas</th><th className="px-2 py-2 text-right">Terkirim</th><th className="px-2 py-2">Tren</th>
              <th className="px-2 py-2">Kiriman per hari ({hariTampil.length ? `${tglPendek(hariTampil[0])}–${tglPendek(hariTampil.at(-1)!)}` : '—'})</th>
              <th className="px-2 py-2">Terakhir bergerak</th><th className="px-4 py-2">Indikasi</th><th className="w-8" />
            </tr>
          </thead>
          <tbody>
            {!isiHal.length && <tr><td colSpan={7} className="p-6 text-center text-stone-400">{idle !== null ? `Tidak ada petugas yang diam ${idle}+ hari. 👍` : 'Tidak ada petugas.'}</td></tr>}
            {isiHal.map((p) => {
              const peta = new Map(p.harian.map((h) => [h.tanggal, h]));
              const tambah = hariTampil.map((t) => peta.get(t));
              const maks = Math.max(1, ...p.harian.map((h) => h.selesai + h.terkirim));
              const kunci = `${p.kunci}-${p.peran}`;
              const terbuka = buka === kunci;
              return (
                <Fragment key={kunci}>
                  <tr className={cx('cursor-pointer border-t border-stone-100 align-top hover:bg-stone-50/60', terbuka && 'bg-stone-50/80')}
                    onClick={() => setBuka(terbuka ? null : kunci)} onMouseEnter={() => setSorot(kunci)} onMouseLeave={() => setSorot(null)}>
                    <td className="px-4 py-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {p.mitra_id ? <Link to={`/mitra?lihat=${p.mitra_id}`} onClick={(e) => e.stopPropagation()} className="font-semibold text-stone-800 hover:text-brand-700">{p.nama}</Link> : <span className="font-semibold text-stone-800">{p.nama}</span>}
                        {p.indikasi !== 'selesai' && p.hariIdle >= 1 && (
                          <span title={p.terakhirAktif ? `Tidak ada pergerakan sejak ${p.terakhirAktif}` : 'Belum pernah ada pergerakan'}
                            className={cx('rounded px-1.5 py-0.5 text-[10px] font-bold', p.pernahAktif ? 'bg-orange-100 text-orange-700' : 'bg-rose-100 text-rose-700')}>
                            {p.pernahAktif ? `${p.hariIdle}h idle` : 'belum bergerak'}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-stone-400">{[p.peran, p.email].filter(Boolean).join(' · ')}</div>
                    </td>
                    <td className="px-2 py-2.5 text-right tabular-nums"><b className="text-stone-900">{p.kirim}</b><span className="text-stone-400">/{p.total}</span><div className="text-xs text-stone-500">{Math.round(p.persen)}%</div></td>
                    <td className="px-2 py-2.5"><Sparkline seri={p.seri.map((x) => (x.total ? x.kirim / x.total : 0))} kelas={META_INDIKASI[p.indikasi].garis} /></td>
                    <td className="px-2 py-2.5">
                      <div className="flex gap-0.5">
                        {tambah.map((h, i) => {
                          const n = h ? h.selesai + h.terkirim : 0;
                          return (
                            <span key={i} title={`${hariTampil[i]}: ${h ? `+${n} terkirim${h.draf ? `, +${h.draf} draf` : ''}${h.adaData ? '' : ' (tanpa impor hari ini)'}` : 'belum ada data'}`}
                              className={cx('grid size-5 place-items-center rounded text-[9px] font-bold', !h ? 'bg-white ring-1 ring-stone-100' : n === 0 ? (h.draf ? 'bg-sky-100 text-sky-500' : 'bg-stone-100 text-stone-300') : 'text-white', h && !h.adaData && 'opacity-50')}
                              style={n ? { backgroundColor: `rgba(13,148,136,${0.3 + 0.7 * (n / maks)})` } : undefined}>{n || ''}</span>
                          );
                        })}
                      </div>
                    </td>
                    <td className="px-2 py-2.5 text-xs tabular-nums text-stone-600">
                      {p.indikasi === 'selesai' ? '—' : p.terakhirAktif ? <>{tanggal(p.terakhirAktif)}<div className="text-stone-400">{p.hariIdle ? `${p.hariIdle} hari lalu` : 'hari ini'}</div></> : <span className="text-rose-600">belum pernah</span>}
                    </td>
                    <td className="max-w-xs px-4 py-2.5">
                      <span className={cx('rounded-md px-2 py-0.5 text-xs font-bold', META_INDIKASI[p.indikasi].kelas)}>{META_INDIKASI[p.indikasi].label}</span>
                      <p className="mt-1 text-xs text-stone-500">{p.alasan}</p>
                      {p.lonjakan && <p className="mt-1 text-xs font-medium text-violet-700">{p.lonjakan}</p>}
                    </td>
                    <td className="pr-3 pt-3 text-stone-400"><ChevronDown className={cx('size-4 transition-transform', terbuka && 'rotate-180')} /></td>
                  </tr>
                  {terbuka && (
                    <tr className="bg-stone-50/80">
                      <td colSpan={7} className="px-4 pb-4"><AktivitasHarian p={p} /></td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </Kartu>
      <Paginasi halaman={hal} total={tampil.length} perHalaman={PER} ubah={setHal} />
    </div>
  );
}

/* ---------- Aktivitas harian satu petugas (dibuka dari baris tabel), seperti EWS SE2026 ---------- */
const STATUS_HARIAN = [
  { kunci: 'selesai', label: 'Selesai/approved', warna: '#10b981' },
  { kunci: 'terkirim', label: 'Terkirim/submitted', warna: '#0ea5e9' },
  { kunci: 'ditolak', label: 'Ditolak', warna: '#f43f5e' },
  { kunci: 'draf', label: 'Draf', warna: '#f59e0b' },
] as const;
function AktivitasHarian({ p }: { p: PetugasTren }) {
  const [mode, setMode] = useState<'batang' | 'garis'>('batang');
  const [tabel, setTabel] = useState(false);
  const h = p.harian;
  if (!h.length) return <p className="py-3 text-sm text-stone-400">Belum ada aktivitas harian tercatat.</p>;
  const L = 760, T = 200, kiri = 30, kanan = 34, bawah = 22, atas = 8;
  const jumlahHari = (x: HariAktivitas) => x.selesai + x.terkirim + x.ditolak + x.draf;
  const maks = Math.max(4, ...h.map(jumlahHari));
  const lebar = (L - kiri - kanan) / h.length;
  const x = (i: number) => kiri + i * lebar;
  const y = (n: number) => atas + (1 - n / maks) * (T - bawah - atas);
  const yPersen = (pc: number) => atas + (1 - pc / 100) * (T - bawah - atas);
  const rata = (k: (typeof STATUS_HARIAN)[number]['kunci']) => h.reduce((a, d) => a + d[k], 0) / h.length;
  const garisKum = h.map((d, i) => `${i ? 'L' : 'M'}${x(i) + lebar / 2},${yPersen(d.persen)}`).join(' ');
  return (
    <div className="space-y-3 pt-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-bold uppercase tracking-wide text-stone-500">
          Aktivitas harian <span className="font-normal normal-case text-stone-400">· {tanggal(h[0].tanggal)} → {tanggal(h.at(-1)!.tanggal)} · {p.hariAktif} hari aktif dari {h.length} hari</span>
        </div>
        <div className="flex gap-1 rounded-lg bg-white p-0.5 shadow-sm">
          {([['batang', 'Batang'], ['garis', 'Garis']] as const).map(([k, l]) => (
            <button key={k} onClick={() => setMode(k)} className={cx('rounded-md px-2.5 py-1 text-xs font-semibold', mode === k ? 'bg-brand-600 text-white' : 'text-stone-500')}>{l}</button>
          ))}
        </div>
      </div>
      <div className="grid gap-2 sm:grid-cols-5">
        <div className="rounded-xl bg-gradient-to-br from-brand-50 to-sky-50 p-3 sm:col-span-1">
          <div className="text-[10px] font-bold uppercase text-stone-500">Rata-rata terkirim / hari</div>
          <div className="text-2xl font-extrabold tabular-nums text-brand-700">{p.rataPerHari.toLocaleString('id-ID', { maximumFractionDigits: 1 })}</div>
        </div>
        {STATUS_HARIAN.map((st) => (
          <div key={st.kunci} className="rounded-xl bg-white p-3">
            <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase text-stone-500"><span className="size-2 rounded-full" style={{ background: st.warna }} />{st.label}</div>
            <div className="text-lg font-bold tabular-nums text-stone-800">{rata(st.kunci).toLocaleString('id-ID', { maximumFractionDigits: 1 })}<span className="text-xs font-normal text-stone-400"> /hari</span></div>
          </div>
        ))}
      </div>
      <div className="rounded-xl bg-white p-2">
        <svg viewBox={`0 0 ${L} ${T}`} className="w-full">
          {[0, 0.5, 1].map((f) => <g key={f}><line x1={kiri} x2={L - kanan} y1={y(maks * f)} y2={y(maks * f)} className="stroke-stone-100" /><text x={kiri - 4} y={y(maks * f) + 3} textAnchor="end" className="fill-stone-400 text-[10px]">{Math.round(maks * f)}</text><text x={L - kanan + 4} y={yPersen(f * 100) + 3} className="fill-stone-400 text-[10px]">{f * 100}%</text></g>)}
          {h.map((d, i) => {
            let dasar = 0;
            return (
              <g key={d.tanggal}>
                {!d.adaData && <rect x={x(i)} y={atas} width={lebar} height={T - bawah - atas} className="fill-stone-50" />}
                {mode === 'batang' && STATUS_HARIAN.map((st) => {
                  const n = d[st.kunci];
                  if (!n) return null;
                  const r = <rect key={st.kunci} x={x(i) + lebar * 0.15} width={lebar * 0.7} y={y(dasar + n)} height={y(dasar) - y(dasar + n)} fill={st.warna} rx={1.5}><title>{`${d.tanggal} · ${st.label}: +${n}`}</title></rect>;
                  dasar += n;
                  return r;
                })}
                {jumlahHari(d) === 0 && d.adaData && <text x={x(i) + lebar / 2} y={T - bawah - 3} textAnchor="middle" className="fill-rose-300 text-[9px]">0</text>}
                {(h.length <= 20 || i % Math.ceil(h.length / 20) === 0) && <text x={x(i) + lebar / 2} y={T - 6} textAnchor="middle" className="fill-stone-400 text-[10px]">{tglPendek(d.tanggal)}</text>}
              </g>
            );
          })}
          {mode === 'garis' && STATUS_HARIAN.map((st) => (
            <path key={st.kunci} d={h.map((d, i) => `${i ? 'L' : 'M'}${x(i) + lebar / 2},${y(d[st.kunci])}`).join(' ')} fill="none" stroke={st.warna} strokeWidth={2} />
          ))}
          <path d={garisKum} fill="none" className="stroke-stone-800" strokeWidth={1.8} strokeDasharray="4 3"><title>Kumulatif % terkirim</title></path>
        </svg>
        <div className="flex flex-wrap gap-3 px-1 text-[11px] text-stone-500">
          {STATUS_HARIAN.map((st) => <span key={st.kunci} className="flex items-center gap-1"><span className="size-2.5 rounded-sm" style={{ background: st.warna }} />{st.label} (pertambahan)</span>)}
          <span className="flex items-center gap-1"><span className="w-4 border-t-2 border-dashed border-stone-800" />Kumulatif % terkirim (sumbu kanan)</span>
          <span className="flex items-center gap-1"><span className="size-2.5 rounded-sm bg-stone-100" />Hari tanpa impor</span>
        </div>
      </div>
      <button onClick={() => setTabel(!tabel)} className="text-xs font-semibold text-brand-700">{tabel ? 'Sembunyikan' : 'Tampilkan'} tabel harian</button>
      {tabel && (
        <div className="max-h-72 overflow-auto rounded-xl bg-white">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-stone-50 text-left text-[10px] font-semibold uppercase text-stone-500">
              <tr><th className="px-3 py-1.5">Tanggal</th>{STATUS_HARIAN.map((st) => <th key={st.kunci} className="px-2 py-1.5 text-right">+{st.label.split('/')[0]}</th>)}<th className="px-2 py-1.5 text-right">Kumulatif terkirim</th><th className="px-3 py-1.5 text-right">%</th></tr>
            </thead>
            <tbody>
              {[...h].reverse().map((d) => (
                <tr key={d.tanggal} className={cx('border-t border-stone-100', !d.adaData && 'text-stone-400', d.adaData && jumlahHari(d) === 0 && 'bg-rose-50/50')}>
                  <td className="px-3 py-1.5">{tanggal(d.tanggal)}{!d.adaData && ' (tanpa impor)'}</td>
                  {STATUS_HARIAN.map((st) => <td key={st.kunci} className="px-2 py-1.5 text-right tabular-nums">{d[st.kunci] || '—'}</td>)}
                  <td className="px-2 py-1.5 text-right tabular-nums">{d.kirimKum}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{Math.round(d.persen)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Sparkline({ seri, kelas }: { seri: number[]; kelas: string }) {
  const L = 90, T = 26;
  if (seri.length < 2) return <span className="text-xs text-stone-300">1 titik</span>;
  const d = seri.map((v, i) => `${i ? 'L' : 'M'}${(i / (seri.length - 1)) * (L - 4) + 2},${T - 3 - v * (T - 6)}`).join(' ');
  return <svg width={L} height={T} className="overflow-visible"><path d={d} className={cx('fill-none', kelas)} strokeWidth={2} strokeLinejoin="round" /></svg>;
}

/** Garis % terkirim setiap petugas dari hari ke hari + garis harapan (linier sesuai waktu kegiatan) + median. */
function GrafikTren({ data, tampil, sorot }: { data: DataTren; tampil: PetugasTren[]; sorot: string | null }) {
  const L = 760, T = 220, kiri = 34, bawah = 22;
  const tgl = data.tanggal;
  const x = (i: number) => (tgl.length <= 1 ? (L + kiri) / 2 : kiri + (i / (tgl.length - 1)) * (L - kiri - 10));
  const y = (p: number) => 8 + (1 - p) * (T - bawah - 8);
  const set = new Set(tampil.map((p) => `${p.kunci}-${p.peran}`));
  const median = tgl.map((_, i) => {
    const v = data.petugas.map((p) => (p.seri[i]?.total ? p.seri[i].kirim / p.seri[i].total : 0)).sort((a, b) => a - b);
    return v.length ? v[Math.floor(v.length / 2)] : 0;
  });
  // harapan linier: 0% di tanggal mulai → 100% di tanggal selesai
  const mulai = Date.parse(data.kegiatan.tanggal_mulai), selesai = Date.parse(data.kegiatan.tanggal_selesai) + 864e5;
  const harapan = tgl.map((t) => Math.min(1, Math.max(0, (Date.parse(t) + 864e5 - mulai) / (selesai - mulai))));
  const garis = (v: number[]) => v.map((p, i) => `${i ? 'L' : 'M'}${x(i)},${y(p)}`).join(' ');
  return (
    <div className="mt-4">
      <svg viewBox={`0 0 ${L} ${T}`} className="w-full">
        {[0, 0.5, 1].map((p) => <g key={p}><line x1={kiri} x2={L - 10} y1={y(p)} y2={y(p)} className="stroke-stone-100" /><text x={0} y={y(p) + 3} className="fill-stone-400 text-[10px]">{p * 100}%</text></g>)}
        {tgl.map((t, i) => (tgl.length <= 16 || i % Math.ceil(tgl.length / 16) === 0) && <text key={t} x={x(i)} y={T - 6} textAnchor="middle" className="fill-stone-400 text-[10px]">{tglPendek(t)}</text>)}
        {data.petugas.map((p) => {
          const k = `${p.kunci}-${p.peran}`;
          const aktif = set.has(k);
          return <path key={k} d={garis(p.seri.map((s) => (s.total ? s.kirim / s.total : 0)))} strokeWidth={sorot === k ? 3 : aktif ? 1.4 : 1}
            className={cx('fill-none transition-opacity', aktif ? META_INDIKASI[p.indikasi].garis : 'stroke-stone-200', sorot && sorot !== k ? 'opacity-25' : aktif ? 'opacity-80' : 'opacity-50')}><title>{`${p.nama}: ${Math.round(p.persen)}%`}</title></path>;
        })}
        <path d={garis(harapan)} className="fill-none stroke-stone-400" strokeWidth={1.5} strokeDasharray="5 4" />
        <path d={garis(median)} className="fill-none stroke-stone-800" strokeWidth={2.2} />
      </svg>
      <div className="flex flex-wrap gap-4 text-xs text-stone-500">
        <span className="flex items-center gap-1.5"><span className="h-0.5 w-5 bg-stone-800" />Median petugas</span>
        <span className="flex items-center gap-1.5"><span className="h-0 w-5 border-t-2 border-dashed border-stone-400" />Harapan (sesuai waktu)</span>
        <span>Garis berwarna = petugas sesuai saringan · arahkan kursor ke baris tabel untuk menyorot</span>
      </div>
    </div>
  );
}

/* ---------------- Penilaian mitra kegiatan ini (otomatis + manual) ---------------- */
type Komponen = { kecepatan: number; frekuensi: number; volumeCepat: number; mutu: number; hariSelesai: number | null; hariAktif: number; hariAmatan: number; kirimCepat: number; total: number; kirim: number; ditolak: number };
type PenilaianManual = { penilai_id: number; penilai_nama: string; ketepatan: number; kualitas: number; sikap: number; nilai: number; catatan: string | null; diubah: string; milikSaya: boolean };
type BarisNilai = {
  mitra_id: number; nama: string; sobat_id: string | null; kecamatan: string | null; peran: string;
  otomatis: number | null; komponen: Komponen | null; manual: number | null; bintang: number | null; penilaian: PenilaianManual[];
  skor: number | null; peringkat: number | null;
};
const ASPEK: { kunci: 'ketepatan' | 'kualitas' | 'sikap'; label: string; ket: string }[] = [
  { kunci: 'ketepatan', label: 'Ketepatan waktu', ket: 'Mengerjakan & menyetor sesuai jadwal' },
  { kunci: 'kualitas', label: 'Kualitas data', ket: 'Isian lengkap, konsisten, sedikit perbaikan' },
  { kunci: 'sikap', label: 'Sikap & komunikasi', ket: 'Mudah dihubungi, kooperatif, sopan di lapangan' },
];

export function TabNilai({ kegiatanId }: { kegiatanId: number }) {
  const { data, isLoading, error } = useQuery({ queryKey: ['progres', 'nilai', kegiatanId], queryFn: () => api.get<{ nilai: BarisNilai[]; bolehMenilai: boolean }>(`/progres/kegiatan/${kegiatanId}/nilai`) });
  const [q, setQ] = useState('');
  const [hal, setHal] = useState(1);
  const [nilaiMitra, setNilaiMitra] = useState<BarisNilai | null>(null);
  const { beritahu } = useUmpan();
  if (isLoading) return <Memuat />;
  if (error || !data) return <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{(error as Error)?.message ?? 'Gagal memuat penilaian.'}</p>;
  const tampil = data.nilai.filter((n) => !q || cocok(`${n.nama} ${n.sobat_id ?? ''}`, q));
  const PER = 30;
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  return (
    <div className="space-y-4">
      <Kartu className="p-4 text-sm text-stone-600">
        <h3 className="mb-1 flex items-center gap-2 font-bold text-stone-900"><Star className="size-4 text-amber-500" />Penilaian mitra kegiatan ini</h3>
        <p><b>Skor akhir</b> = 70% skor otomatis + 30% penilaian manual (bila hanya salah satu yang ada, itulah skornya).
          Skor <b>otomatis</b> dari progres harian: kecepatan menuntaskan (40%), frekuensi hari yang ada kiriman (30%), jumlah terkirim di paruh pertama periode (30%), dikurangi bila banyak ditolak.
          Penilaian <b>manual</b> oleh admin/operator: 1–5 bintang untuk ketepatan waktu, kualitas data, serta sikap & komunikasi (rata-rata semua penilai).</p>
        <Link to="/progres/unggulan" className="mt-2 inline-block font-semibold text-brand-700 hover:underline">Lihat mitra unggulan dari semua kegiatan →</Link>
      </Kartu>
      <div className="flex flex-wrap items-center gap-2">
        <KotakCari nilai={q} ubah={(v) => { setQ(v); setHal(1); }} placeholder="Cari mitra…" className="min-w-0 flex-1 sm:max-w-xs" />
        <Tombol varian="kedua" ikon={<Download className="size-4" />} className="ml-auto"
          onClick={() => unduhFile(`/progres/kegiatan/${kegiatanId}/nilai/excel`).catch((e) => beritahu('galat', e.message))}>Unduh Excel penilaian</Tombol>
      </div>
      <Kartu className="overflow-x-auto">
        <table className="w-full min-w-[860px] text-sm">
          <thead className="bg-stone-50 text-left text-[11px] font-semibold uppercase tracking-wide text-stone-500">
            <tr><th className="px-4 py-2">#</th><th className="px-2 py-2">Mitra</th><th className="px-2 py-2">Skor akhir</th><th className="px-2 py-2">Otomatis (progres)</th><th className="px-2 py-2">Manual</th><th className="px-4 py-2" /></tr>
          </thead>
          <tbody>
            {!tampil.length && <tr><td colSpan={6} className="p-6 text-center text-stone-400">Belum ada mitra di kegiatan ini.</td></tr>}
            {tampil.slice((hal - 1) * PER, hal * PER).map((n) => {
              const saya = n.penilaian.find((x) => x.milikSaya);
              return (
                <tr key={n.mitra_id} className="border-t border-stone-100 align-top">
                  <td className="px-4 py-2.5 font-bold text-stone-400">{n.peringkat ?? '—'}</td>
                  <td className="px-2 py-2.5"><Link to={`/mitra?lihat=${n.mitra_id}`} className="font-semibold text-stone-800 hover:text-brand-700">{n.nama}</Link><div className="text-xs text-stone-400">{[n.peran, n.sobat_id, n.kecamatan].filter(Boolean).join(' · ')}</div></td>
                  <td className="px-2 py-2.5">
                    {n.skor !== null ? (
                      <div className="flex items-center gap-2">
                        <b className={cx('w-10 tabular-nums', n.skor >= 75 ? 'text-amber-600' : 'text-stone-800')}>{n.skor.toLocaleString('id-ID')}</b>
                        <span className="h-1.5 w-20 overflow-hidden rounded-full bg-stone-100"><span className={cx('block h-full rounded-full', n.skor >= 75 ? 'bg-amber-400' : 'bg-brand-500')} style={{ width: `${n.skor}%` }} /></span>
                      </div>
                    ) : <span className="text-xs text-stone-400">belum dinilai</span>}
                  </td>
                  <td className="px-2 py-2.5">
                    {n.otomatis !== null && n.komponen ? (
                      <>
                        <b className="tabular-nums text-stone-800">{n.otomatis.toLocaleString('id-ID')}</b>
                        <div className="text-xs text-stone-400">
                          cepat {pct(n.komponen.kecepatan)}{n.komponen.hariSelesai ? ` (tuntas hari ke-${n.komponen.hariSelesai})` : ''} · frekuensi {n.komponen.hariAktif}/{n.komponen.hariAmatan} hari · kirim awal {n.komponen.kirimCepat}
                          {n.komponen.ditolak ? <span className="text-rose-500"> · {n.komponen.ditolak} ditolak</span> : null}
                        </div>
                      </>
                    ) : <span className="text-xs text-stone-400">belum ada data progres</span>}
                  </td>
                  <td className="px-2 py-2.5">
                    {n.bintang !== null ? (
                      <>
                        <Bintang nilai={n.bintang} kecil />
                        <div className="text-xs text-stone-400">{n.bintang.toLocaleString('id-ID')}/5 · {n.penilaian.length} penilai</div>
                      </>
                    ) : <span className="text-xs text-stone-400">—</span>}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    {data.bolehMenilai ? (
                      <button onClick={() => setNilaiMitra(n)} className={cx('rounded-lg px-2.5 py-1 text-xs font-semibold', saya ? 'bg-stone-100 text-stone-700' : 'bg-brand-50 text-brand-700 hover:bg-brand-100')}>
                        {saya ? 'Ubah nilai saya' : 'Beri nilai'}
                      </button>
                    ) : n.penilaian.length ? (
                      <button onClick={() => setNilaiMitra(n)} className="text-xs font-semibold text-brand-700">Lihat</button>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Kartu>
      <Paginasi halaman={hal} total={tampil.length} perHalaman={PER} ubah={setHal} />
      <JendelaNilai kegiatanId={kegiatanId} baris={nilaiMitra} boleh={data.bolehMenilai} tutup={() => setNilaiMitra(null)} />
    </div>
  );
}

function Bintang({ nilai, ubah, kecil }: { nilai: number; ubah?: (n: number) => void; kecil?: boolean }) {
  const [arah, setArah] = useState<number | null>(null);
  const tampil = arah ?? nilai;
  return (
    <span className="inline-flex" onMouseLeave={() => setArah(null)}>
      {[1, 2, 3, 4, 5].map((i) => {
        const isi = Math.max(0, Math.min(1, tampil - (i - 1)));
        const ikon = (
          <span className="relative inline-block">
            <Star className={cx(kecil ? 'size-3.5' : 'size-7', 'text-stone-200')} fill="currentColor" strokeWidth={0} />
            <span className="absolute inset-0 overflow-hidden" style={{ width: `${isi * 100}%` }}>
              <Star className={cx(kecil ? 'size-3.5' : 'size-7', 'text-amber-400')} fill="currentColor" strokeWidth={0} />
            </span>
          </span>
        );
        return ubah ? (
          <button key={i} type="button" aria-label={`${i} bintang`} onMouseEnter={() => setArah(i)} onClick={() => ubah(i)} className="p-0.5">{ikon}</button>
        ) : <span key={i}>{ikon}</span>;
      })}
    </span>
  );
}

function JendelaNilai({ kegiatanId, baris, boleh, tutup }: { kegiatanId: number; baris: BarisNilai | null; boleh: boolean; tutup: () => void }) {
  const saya = baris?.penilaian.find((x) => x.milikSaya);
  const [isi, setIsi] = useState<{ ketepatan: number; kualitas: number; sikap: number; catatan: string } | null>(null);
  const [untuk, setUntuk] = useState<number | null>(null);
  if (baris && untuk !== baris.mitra_id) {
    setUntuk(baris.mitra_id);
    setIsi({ ketepatan: saya?.ketepatan ?? 0, kualitas: saya?.kualitas ?? 0, sikap: saya?.sikap ?? 0, catatan: saya?.catatan ?? '' });
  }
  if (!baris && untuk !== null) setUntuk(null);
  const segarkanNilai = () => queryClient.invalidateQueries({ queryKey: ['progres'] }).then(() => queryClient.invalidateQueries({ queryKey: ['kandidat'] }));
  const simpan = useAksi(() => api.put(`/progres/kegiatan/${kegiatanId}/nilai/${baris!.mitra_id}`, isi), { sukses: 'Penilaian tersimpan', setelah: () => { segarkanNilai(); tutup(); } });
  const hapus = useAksi(() => api.del(`/progres/kegiatan/${kegiatanId}/nilai/${baris!.mitra_id}`), { sukses: 'Penilaian Anda dihapus', setelah: () => { segarkanNilai(); tutup(); } });
  const lengkap = !!isi && isi.ketepatan > 0 && isi.kualitas > 0 && isi.sikap > 0;
  const lain = baris?.penilaian.filter((x) => !x.milikSaya) ?? [];
  return (
    <Jendela buka={!!baris} tutup={tutup} judul={boleh ? `Nilai ${baris?.nama ?? ''}` : `Penilaian ${baris?.nama ?? ''}`} sub={[baris?.peran, baris?.sobat_id].filter(Boolean).join(' · ')}
      kaki={boleh ? <>
        {saya && <Tombol varian="kedua" memuat={hapus.isPending} onClick={() => hapus.mutate(undefined)}>Hapus nilai saya</Tombol>}
        <Tombol disabled={!lengkap} memuat={simpan.isPending} onClick={() => simpan.mutate(undefined)}>Simpan penilaian</Tombol>
      </> : <Tombol onClick={tutup}>Tutup</Tombol>}>
      {baris && isi && (
        <div className="space-y-4">
          {boleh && (
            <>
              {ASPEK.map((a) => (
                <div key={a.kunci} className="flex flex-wrap items-center justify-between gap-2">
                  <div><div className="font-semibold text-stone-800">{a.label}</div><div className="text-xs text-stone-400">{a.ket}</div></div>
                  <Bintang nilai={isi[a.kunci]} ubah={(n) => setIsi({ ...isi, [a.kunci]: n })} />
                </div>
              ))}
              <Kolom label="Catatan (opsional)">
                <textarea value={isi.catatan} maxLength={500} rows={3} onChange={(e) => setIsi({ ...isi, catatan: e.target.value })}
                  placeholder="Mis. cepat tanggap, data rapi; perlu diingatkan soal jadwal setor…" className="w-full rounded-xl border border-stone-200 p-3 text-sm outline-none focus:border-brand-400" />
              </Kolom>
            </>
          )}
          {lain.length > 0 && (
            <div>
              <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-stone-500">{boleh ? 'Penilai lain' : 'Penilaian'}</div>
              <ul className="space-y-2">
                {lain.map((x) => (
                  <li key={x.penilai_id} className="rounded-xl bg-stone-50 p-3 text-sm">
                    <div className="flex items-center justify-between gap-2"><b className="text-stone-700">{x.penilai_nama}</b><span className="flex items-center gap-1.5"><Bintang nilai={x.nilai} kecil /><span className="text-xs text-stone-500">{x.nilai.toLocaleString('id-ID')}</span></span></div>
                    <div className="mt-0.5 text-xs text-stone-500">Tepat waktu {x.ketepatan} · Kualitas {x.kualitas} · Sikap {x.sikap} · {tanggal(x.diubah.slice(0, 10))}</div>
                    {x.catatan && <p className="mt-1 text-stone-600">{x.catatan}</p>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Jendela>
  );
}
