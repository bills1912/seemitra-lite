/**
 * Tren progres per petugas (time series) & penilaian mitra — dipakai di detail kegiatan menu Progres.
 *  - TabTren   : deteksi petugas yang terindikasi belum turun lapangan (belum mulai / stagnan / lambat / lonjakan)
 *  - TabNilai  : peringkat mitra kegiatan ini (kecepatan, frekuensi, jumlah kiriman di waktu cepat)
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Info, Star, TrendingUp } from 'lucide-react';
import { api } from '../lib/api';
import { cocok, tanggal } from '../lib/format';
import { Kartu, KotakCari, Memuat, Paginasi, Segmen, cx } from './ui';

export type Indikasi = 'belum_mulai' | 'stagnan' | 'lambat' | 'wajar' | 'selesai';
type Titik = { tanggal: string; kirim: number; tersentuh: number; selesai: number; ditolak: number; total: number };
type PetugasTren = {
  kunci: string; nama: string; email: string | null; peran: string; mitra_id: number | null;
  total: number; kirim: number; persen: number; harapan: number; seri: Titik[]; tambahHarian: number[];
  hariTanpaKemajuan: number; lajuPerHari: number; indikasi: Indikasi; alasan: string; lonjakan: string | null;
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
  const daftarPeran = useMemo(() => [...new Set((data?.petugas ?? []).map((p) => p.peran).filter(Boolean))], [data]);
  if (isLoading) return <Memuat />;
  if (error || !data) return <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{(error as Error)?.message ?? 'Gagal memuat tren.'}</p>;
  const tampil = data.petugas.filter((p) => (saring === 'semua' || (saring === 'lonjakan' ? p.lonjakan : p.indikasi === saring))
    && (peran === 'semua' || p.peran === peran) && (!q || cocok(`${p.nama} ${p.email ?? ''}`, q)));
  const PER = 25;
  const isiHal = tampil.slice((hal - 1) * PER, hal * PER);
  const hariTampil = data.tanggal.slice(-14);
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
              <th className="px-2 py-2 text-right">Diam</th><th className="px-4 py-2">Indikasi</th>
            </tr>
          </thead>
          <tbody>
            {!isiHal.length && <tr><td colSpan={6} className="p-6 text-center text-stone-400">Tidak ada petugas.</td></tr>}
            {isiHal.map((p) => {
              const tambah = p.tambahHarian.slice(-hariTampil.length);
              const maks = Math.max(1, ...p.tambahHarian);
              return (
                <tr key={`${p.kunci}-${p.peran}`} className="border-t border-stone-100 align-top hover:bg-stone-50/60" onMouseEnter={() => setSorot(`${p.kunci}-${p.peran}`)} onMouseLeave={() => setSorot(null)}>
                  <td className="px-4 py-2.5">
                    {p.mitra_id ? <Link to={`/mitra?lihat=${p.mitra_id}`} className="font-semibold text-stone-800 hover:text-brand-700">{p.nama}</Link> : <span className="font-semibold text-stone-800">{p.nama}</span>}
                    <div className="text-xs text-stone-400">{[p.peran, p.email].filter(Boolean).join(' · ')}</div>
                  </td>
                  <td className="px-2 py-2.5 text-right tabular-nums"><b className="text-stone-900">{p.kirim}</b><span className="text-stone-400">/{p.total}</span><div className="text-xs text-stone-500">{Math.round(p.persen)}%</div></td>
                  <td className="px-2 py-2.5"><Sparkline seri={p.seri.map((x) => (x.total ? x.kirim / x.total : 0))} kelas={META_INDIKASI[p.indikasi].garis} /></td>
                  <td className="px-2 py-2.5">
                    <div className="flex gap-0.5">
                      {tambah.map((n, i) => (
                        <span key={i} title={`${hariTampil[i] ?? ''}: +${n}`} className={cx('grid size-5 place-items-center rounded text-[9px] font-bold', n === 0 ? 'bg-stone-100 text-stone-300' : 'text-white')}
                          style={n ? { backgroundColor: `rgba(13,148,136,${0.3 + 0.7 * (n / maks)})` } : undefined}>{n || ''}</span>
                      ))}
                    </div>
                  </td>
                  <td className="px-2 py-2.5 text-right tabular-nums text-stone-600">{p.indikasi === 'selesai' ? '—' : `${p.hariTanpaKemajuan} hr`}</td>
                  <td className="max-w-xs px-4 py-2.5">
                    <span className={cx('rounded-md px-2 py-0.5 text-xs font-bold', META_INDIKASI[p.indikasi].kelas)}>{META_INDIKASI[p.indikasi].label}</span>
                    <p className="mt-1 text-xs text-stone-500">{p.alasan}</p>
                    {p.lonjakan && <p className="mt-1 text-xs font-medium text-violet-700">{p.lonjakan}</p>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Kartu>
      <Paginasi halaman={hal} total={tampil.length} perHalaman={PER} ubah={setHal} />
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

/* ---------------- Penilaian mitra kegiatan ini ---------------- */
type BarisNilai = {
  mitra_id: number; nama: string; sobat_id: string | null; kecamatan: string | null; peran: string; skor: number; peringkat: number; dihitung: string;
  komponen: { kecepatan: number; frekuensi: number; volumeCepat: number; mutu: number; hariSelesai: number | null; hariAktif: number; hariAmatan: number; kirimCepat: number; total: number; kirim: number; ditolak: number };
};
export function TabNilai({ kegiatanId }: { kegiatanId: number }) {
  const { data, isLoading, error } = useQuery({ queryKey: ['progres', 'nilai', kegiatanId], queryFn: () => api.get<{ nilai: BarisNilai[] }>(`/progres/kegiatan/${kegiatanId}/nilai`) });
  const [q, setQ] = useState('');
  if (isLoading) return <Memuat />;
  if (error || !data) return <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{(error as Error)?.message ?? 'Gagal memuat penilaian.'}</p>;
  const tampil = data.nilai.filter((n) => !q || cocok(`${n.nama} ${n.sobat_id ?? ''}`, q));
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  return (
    <div className="space-y-4">
      <Kartu className="p-4 text-sm text-stone-600">
        <h3 className="mb-1 flex items-center gap-2 font-bold text-stone-900"><Star className="size-4 text-amber-500" />Penilaian mitra kegiatan ini</h3>
        <p>Skor 0–100 dari progres harian: <b>kecepatan</b> menuntaskan semua assignment (40%), <b>frekuensi</b> hari yang ada kirimannya (30%), dan <b>jumlah assignment terkirim di paruh pertama periode</b> dibanding petugas terbanyak (30%); dikurangi hingga 10 poin bila banyak yang ditolak. Dihitung ulang otomatis setiap impor progres. Hanya petugas yang tercocok dengan daftar mitra (email/nama).</p>
        <Link to="/progres/unggulan" className="mt-2 inline-block font-semibold text-brand-700 hover:underline">Lihat mitra unggulan dari semua kegiatan →</Link>
      </Kartu>
      <KotakCari nilai={q} ubah={setQ} placeholder="Cari mitra…" className="sm:max-w-xs" />
      <Kartu className="overflow-x-auto">
        <table className="w-full min-w-[820px] text-sm">
          <thead className="bg-stone-50 text-left text-[11px] font-semibold uppercase tracking-wide text-stone-500">
            <tr><th className="px-4 py-2">#</th><th className="px-2 py-2">Mitra</th><th className="px-2 py-2">Skor</th><th className="px-2 py-2 text-right">Kecepatan</th><th className="px-2 py-2 text-right">Frekuensi</th><th className="px-2 py-2 text-right">Kirim cepat</th><th className="px-4 py-2 text-right">Terkirim / ditolak</th></tr>
          </thead>
          <tbody>
            {!tampil.length && <tr><td colSpan={7} className="p-6 text-center text-stone-400">Belum ada penilaian — impor progres (sebaiknya beberapa kali selama pendataan) untuk menghitungnya.</td></tr>}
            {tampil.map((n) => (
              <tr key={`${n.mitra_id}-${n.peran}`} className="border-t border-stone-100">
                <td className="px-4 py-2.5 font-bold text-stone-400">{n.peringkat}</td>
                <td className="px-2 py-2.5"><Link to={`/mitra?lihat=${n.mitra_id}`} className="font-semibold text-stone-800 hover:text-brand-700">{n.nama}</Link><div className="text-xs text-stone-400">{[n.peran, n.sobat_id, n.kecamatan].filter(Boolean).join(' · ')}</div></td>
                <td className="px-2 py-2.5">
                  <div className="flex items-center gap-2">
                    <b className={cx('w-10 tabular-nums', n.skor >= 75 ? 'text-amber-600' : 'text-stone-800')}>{n.skor.toLocaleString('id-ID')}</b>
                    <span className="h-1.5 w-24 overflow-hidden rounded-full bg-stone-100"><span className={cx('block h-full rounded-full', n.skor >= 75 ? 'bg-amber-400' : 'bg-brand-500')} style={{ width: `${n.skor}%` }} /></span>
                  </div>
                </td>
                <td className="px-2 py-2.5 text-right tabular-nums">{pct(n.komponen.kecepatan)}<div className="text-xs text-stone-400">{n.komponen.hariSelesai ? `tuntas hari ke-${n.komponen.hariSelesai}` : 'belum tuntas'}</div></td>
                <td className="px-2 py-2.5 text-right tabular-nums">{pct(n.komponen.frekuensi)}<div className="text-xs text-stone-400">{n.komponen.hariAktif}/{n.komponen.hariAmatan} hari</div></td>
                <td className="px-2 py-2.5 text-right tabular-nums">{n.komponen.kirimCepat}<div className="text-xs text-stone-400">{pct(n.komponen.volumeCepat)} dari terbanyak</div></td>
                <td className="px-4 py-2.5 text-right tabular-nums">{n.komponen.kirim}/{n.komponen.total}{n.komponen.ditolak ? <div className="text-xs text-rose-500">{n.komponen.ditolak} ditolak</div> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Kartu>
    </div>
  );
}
