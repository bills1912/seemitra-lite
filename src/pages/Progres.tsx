/**
 * PROGRES — halaman luar: semua kegiatan tahun terpilih, dikelompokkan per RO. Tanpa ringkasan gabungan: semua progres dibuka per kegiatan.
 * RO kegiatan: dipilih manual → dari kode MAK → (bila belum ada) saran dari nama kegiatan yang tinggal dikonfirmasi.
 * Acuan nama RO: POK TA 2026 (server/data/ro-pok-2026.json). Progres per petugas ada DI DALAM tiap kegiatan.
 * (Nanti: lapisan Kedeputian di atas RO.)
 */
import { useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { ChartLineUp, CloudArrowDown } from '@phosphor-icons/react';
import { ChevronDown, ChevronLeft, ChevronRight, FileSignature, Star, Upload } from 'lucide-react';
import { api, queryClient } from '../lib/api';
import { useAksi, useAnggaranPok, useSaya, useStatusPok } from '../lib/hooks';
import { Pilihan } from '../components/pemilih';
import { cocok, rentang, tanggal } from '../lib/format';
import { fmtPersen, persenSelesai, persenTerkirim, type KegiatanProgres } from '../lib/progres';
import { BatangKategori, Cincin, JendelaImpor } from '../components/Progres';
import { KepalaHalaman, Kartu, Kerangka, Kosong, KotakCari, Lencana, Paginasi, Tombol, cx } from '../components/ui';

type DataLuar = { tahun: string; fasihAktif: boolean; daftarRo: { kode: string; uraian: string; kegiatan: string }[]; kegiatan: KegiatanProgres[] };

export function Progres() {
  const [param, setParam] = useSearchParams();
  const tahunIni = new Date().getFullYear();
  const tahun = Number(param.get('tahun')) || tahunIni;
  const atur = (k: string, v: string | null) => { const p = new URLSearchParams(param); if (v === null) p.delete(k); else p.set(k, v); setParam(p, { replace: true }); };

  return (
    <div>
      <KepalaHalaman judul="Progres" sub="Daftar kegiatan per RO. Buka kegiatan untuk melihat progres pendataan, wilayah, petugas, dan administrasinya."
        aksi={<>
          <Link to="/progres/unggulan"><Tombol varian="kedua" ikon={<Star className="size-4 text-amber-500" />}>Mitra unggulan</Tombol></Link>
          <div className="flex items-center gap-1 rounded-2xl bg-white p-1 shadow-lembut">
            <button onClick={() => atur('tahun', String(tahun - 1))} className="rounded-xl p-2 text-stone-500 hover:bg-stone-100" aria-label="Tahun sebelumnya"><ChevronLeft className="size-4" /></button>
            <span className="min-w-14 text-center text-sm font-bold text-stone-800">{tahun}</span>
            <button onClick={() => atur('tahun', String(tahun + 1))} className="rounded-xl p-2 text-stone-500 hover:bg-stone-100" aria-label="Tahun berikutnya"><ChevronRight className="size-4" /></button>
          </div>
        </>} />
      <TabKegiatan tahun={tahun} />
    </div>
  );
}

/* ============================ Per kegiatan (dikelompokkan per RO) ============================ */
function TabKegiatan({ tahun }: { tahun: number }) {
  const { data, isLoading } = useQuery({ queryKey: ['progres', 'luar', tahun], queryFn: () => api.get<DataLuar>(`/progres?tahun=${tahun}`), placeholderData: (p) => p });
  const { data: saya } = useSaya();
  const pokSiap = useStatusPok().data;
  const anggaran = useAnggaranPok(tahun, Boolean(pokSiap?.terhubung && !pokSiap.galat));
  const namaRo = useMemo(() => {
    const m = new Map<string, { uraian: string; kegiatan?: string }>((data?.daftarRo ?? []).map((r) => [r.kode, { uraian: r.uraian, kegiatan: r.kegiatan }]));
    for (const b of anggaran.data?.baris ?? []) if (b.level === 'ro' && !m.has(b.kode)) m.set(b.kode, { uraian: b.uraian });
    return m;
  }, [anggaran.data, data?.daftarRo]);
  const opsiRo = useMemo(() => [...namaRo.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([kode, v]) => ({ nilai: kode, label: `${kode} — ${judulRo(v.uraian)}` })), [namaRo]);
  const aturRo = useAksi((a: { id: number; ro: string | null }) => api.put(`/progres/kegiatan/${a.id}/ro`, { ro: a.ro }), {
    sukses: (_r, a) => (a.ro ? `Dikelompokkan ke RO ${a.ro}.` : 'RO dikembalikan otomatis (dari kode MAK).'),
    setelah: () => queryClient.invalidateQueries({ queryKey: ['progres', 'luar'] }),
  });
  const [cari, setCari] = useState('');
  const [impor, setImpor] = useState<{ id: number; nama: string } | null>(null);
  const [tutupRo, setTutupRo] = useState<Set<string>>(new Set());
  const bolehImpor = saya?.pengguna?.peran !== 'pengamat';

  const [halaman, setHalaman] = useState(1);

  // satu "unit" = satu kartu: kegiatan biasa, atau semua periode kegiatan berulang (urut periode)
  const unit = useMemo(() => {
    const m = new Map<string, KegiatanProgres[]>();
    for (const k of data?.kegiatan ?? []) { const kunci = k.seri ?? `k${k.id}`; m.set(kunci, [...(m.get(kunci) ?? []), k]); }
    return [...m.entries()].map(([kunci, anggota]) => {
      anggota.sort((a, b) => a.tanggal_mulai.localeCompare(b.tanggal_mulai) || a.id - b.id);
      return { kunci, anggota, ro: anggota.find((k) => k.ro)?.ro ?? '' };
    });
  }, [data]);
  const tersaring = unit.filter((u) => !cari || u.anggota.some((k) => cocok(`${k.nama} ${k.singkatan ?? ''} ${k.mak ?? ''}`, cari)));
  // urutan: "belum ada RO" paling atas (supaya segera diberi RO), lalu kode RO; kartu dipaginasi PER_HALAMAN
  const urut = [...tersaring].sort((a, b) => (a.ro === b.ro ? 0 : a.ro === '' ? -1 : b.ro === '' ? 1 : a.ro.localeCompare(b.ro)));
  const jumlahHal = Math.max(1, Math.ceil(urut.length / PER_HALAMAN));
  const hal = Math.min(halaman, jumlahHal);
  const isiHal = urut.slice((hal - 1) * PER_HALAMAN, hal * PER_HALAMAN);
  const kelompok: [string, typeof isiHal][] = [];
  for (const u of isiHal) { const g = kelompok.at(-1); if (g && g[0] === u.ro) g[1].push(u); else kelompok.push([u.ro, [u]]); }
  const jumlahPerRo = new Map<string, number>();
  for (const u of tersaring) jumlahPerRo.set(u.ro, (jumlahPerRo.get(u.ro) ?? 0) + 1);

  if (isLoading) return <div className="grid gap-3 md:grid-cols-2">{[0, 1, 2, 3].map((i) => <Kerangka key={i} className="h-44" />)}</div>;
  if (!data?.kegiatan.length) return <Kosong ikon={<ChartLineUp className="size-7" weight="duotone" />} judul={`Belum ada kegiatan di ${tahun}`} pesan="Tambahkan kegiatan dulu di menu Kegiatan, lalu impor data progresnya di sini." aksi={<Link to="/kegiatan"><Tombol>Ke menu Kegiatan</Tombol></Link>} />;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <KotakCari nilai={cari} ubah={(v) => { setCari(v); setHalaman(1); }} placeholder="Cari kegiatan atau kode MAK…" className="w-full min-w-0 sm:w-auto sm:max-w-sm sm:flex-1" />
        {data.fasihAktif ? <Lencana warna="hijau" titik>Fasih SM otomatis aktif</Lencana> : <Lencana warna="abu"><CloudArrowDown className="size-3.5" />Fasih SM otomatis: prototipe</Lencana>}
      </div>

      {kelompok.map(([ro, isi]) => {
        const tertutup = tutupRo.has(ro);
        return (
          <section key={ro || 'tanpa'}>
            <button type="button" onClick={() => setTutupRo((s) => { const n = new Set(s); if (n.has(ro)) n.delete(ro); else n.add(ro); return n; })}
              className="mb-2 flex w-full items-center gap-3 rounded-2xl px-1 py-1 text-left">
              <motion.span animate={{ rotate: tertutup ? -90 : 0 }}><ChevronDown className="size-4 text-stone-400" /></motion.span>
              <span className={cx('rounded-lg px-2 py-0.5 font-mono text-xs font-bold', ro ? 'bg-brand-50 text-brand-700' : 'bg-amber-50 text-amber-700')}>{ro || 'Belum ada RO'}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-bold text-stone-800">{ro ? judulRo(namaRo.get(ro)?.uraian ?? 'Rincian Output') : 'Belum dikelompokkan — pilih RO pada kartu kegiatan'}</span>
                {ro && namaRo.get(ro)?.kegiatan && <span className="block truncate text-xs text-stone-400">{namaRo.get(ro)!.kegiatan}</span>}
              </span>
              <span className="hidden text-xs text-stone-400 sm:inline">{jumlahPerRo.get(ro)} kegiatan</span>
            </button>
            <AnimatePresence initial={false}>
              {!tertutup && (
                <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
                  <div className="grid gap-3 pb-2 md:grid-cols-2">
                    {isi.map((u, i) => u.anggota.length > 1
                      ? <KartuSeri key={u.kunci} anggota={u.anggota} urut={i} bolehImpor={bolehImpor} impor={(k) => setImpor({ id: k.id, nama: k.nama })}
                          opsiRo={opsiRo} namaRo={namaRo} aturRo={(ro) => u.anggota.forEach((k) => aturRo.mutate({ id: k.id, ro }))} />
                      : <KartuKegiatan key={u.kunci} k={u.anggota[0]} urut={i} bolehImpor={bolehImpor} impor={() => setImpor({ id: u.anggota[0].id, nama: u.anggota[0].nama })}
                          opsiRo={opsiRo} namaRo={namaRo} aturRo={(ro) => aturRo.mutate({ id: u.anggota[0].id, ro })} />)}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </section>
        );
      })}
      {!tersaring.length && <p className="py-10 text-center text-sm text-stone-400">Tidak ada kegiatan yang cocok.</p>}
      <Paginasi halaman={hal} total={urut.length} perHalaman={PER_HALAMAN} ubah={(h) => { setHalaman(h); window.scrollTo({ top: 0, behavior: 'smooth' }); }} />
      <JendelaImpor kegiatan={impor} tutup={() => setImpor(null)} />
    </div>
  );
}

const PER_HALAMAN = 6;
const JENIS_SELANG: Record<number, string> = { 1: 'Bulanan', 2: '2 bulanan', 3: 'Triwulanan', 6: 'Semesteran' };

/** Kegiatan berulang: satu kartu, di dalamnya pilihan periode (bulan / triwulan / …) */
function KartuSeri({ anggota, ...lain }: { anggota: KegiatanProgres[]; urut: number; bolehImpor: boolean; impor: (k: KegiatanProgres) => void;
  opsiRo: { nilai: string; label: string }[]; namaRo: Map<string, { uraian: string }>; aturRo: (ro: string | null) => void }) {
  const awal = useMemo(() => {
    const kini = new Date().toISOString().slice(0, 10);
    let i = anggota.findLastIndex((k) => k.progres);
    if (i < 0) i = anggota.findIndex((k) => k.tanggal_mulai <= kini && kini <= k.tanggal_selesai);
    if (i < 0) i = anggota.findIndex((k) => k.tanggal_mulai > kini);
    return i < 0 ? anggota.length - 1 : i;
  }, [anggota]);
  const [pilih, setPilih] = useState<number | null>(null);
  const k = anggota[Math.min(pilih ?? awal, anggota.length - 1)];
  // selang antar periode → jenis seri
  const bln = anggota.map((a) => Number((a.bulan_kegiatan ?? a.tanggal_selesai).slice(0, 4)) * 12 + Number((a.bulan_kegiatan ?? a.tanggal_selesai).slice(5, 7)));
  const selang = bln.length > 1 ? Math.round((bln.at(-1)! - bln[0]) / (bln.length - 1)) : 1;
  const berdata = anggota.filter((a) => a.progres).length;
  return (
    <KartuKegiatan {...lain} k={k} impor={() => lain.impor(k)}
      judul={anggota[0].namaSeri}
      sub={<>{JENIS_SELANG[selang] ?? 'Berulang'} · {anggota.length} periode · {berdata} berdata · <b className="text-stone-600">{k.periode}</b>: {rentang(k.tanggal_mulai, k.tanggal_selesai)}</>}
      sisipan={
        <div className={cx('mt-3 grid gap-1', anggota.length > 6 ? 'grid-cols-6 sm:grid-cols-12' : '')}
          style={anggota.length > 6 ? undefined : { gridTemplateColumns: `repeat(${anggota.length}, minmax(0, 1fr))` }} onClick={(e) => e.stopPropagation()}>
          {anggota.map((a, i) => {
            const p = a.progres;
            const persen = p ? persenTerkirim(p.kategori, p.total) : null;
            const aktif = a.id === k.id;
            return (
              <button key={a.id} type="button" onClick={() => setPilih(i)} title={`${a.nama}${persen !== null ? ` · ${fmtPersen(persen)} terkirim` : ' · belum ada data'}`}
                className={cx('flex min-w-0 flex-col items-center gap-1 rounded-lg px-1 pb-1.5 pt-1 text-[11px] font-semibold transition',
                  aktif ? 'bg-brand-600 text-white' : 'bg-stone-50 text-stone-500 hover:bg-stone-100')}>
                {a.periode}
                <span className={cx('h-1 w-full overflow-hidden rounded-full', aktif ? 'bg-white/30' : 'bg-stone-200')}>
                  <span className={cx('block h-full rounded-full', aktif ? 'bg-white' : 'bg-brand-500')} style={{ width: `${persen ?? 0}%` }} />
                </span>
              </button>
            );
          })}
        </div>
      } />
  );
}

/** "PUBLIKASI/LAPORAN SURVEI SOSIAL EKONOMI NASIONAL" → "Survei Sosial Ekonomi Nasional" */
const judulRo = (u: string) => {
  const t = u.replace(/^publikasi\s*\/\s*laporan\s*/i, '').replace(/^dokumen\s*\/\s*laporan\s*/i, '').trim();
  return t === t.toUpperCase() ? t.toLowerCase().replace(/(^|[\s/(-])\S/g, (m) => m.toUpperCase()).replace(/\b(Dan|Di|Ke)\b/g, (m) => m.toLowerCase()) : t;
};

function KartuKegiatan({ k, urut, bolehImpor, impor, opsiRo, namaRo, aturRo, judul, sub, sisipan }: {
  k: KegiatanProgres; urut: number; bolehImpor: boolean; impor: () => void; judul?: string; sub?: ReactNode; sisipan?: ReactNode;
  opsiRo: { nilai: string; label: string }[]; namaRo: Map<string, { uraian: string }>; aturRo: (ro: string | null) => void;
}) {
  const navigasi = useNavigate();
  const p = k.progres;
  const a = k.administrasi;
  return (
    <Kartu initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(urut, 8) * 0.04 }}
      className="group cursor-pointer p-4 transition hover:shadow-lg" onClick={() => navigasi(`/progres/${k.id}`)}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-bold text-stone-900 group-hover:text-brand-700">{judul ?? k.nama}</h3>
          <p className="truncate text-xs text-stone-400">{sub ?? <>{k.jenis} · {rentang(k.tanggal_mulai, k.tanggal_selesai)}{k.mak ? ` · ${k.mak}` : ''}</>}</p>
        </div>
        {p && <Cincin persen={persenTerkirim(p.kategori, p.total)} ukuran={56} />}
      </div>
      {sisipan}
      {p ? (
        <div className="mt-3 space-y-2">
          <BatangKategori kategori={p.kategori} total={p.total} />
          <div className="flex flex-wrap justify-between gap-2 text-xs text-stone-500">
            <span><b className="text-stone-800">{p.total.toLocaleString('id-ID')}</b> penugasan · {p.petugas} petugas · {fmtPersen(persenSelesai(p.kategori, p.total))} selesai</span>
            {p.kategori.ditolak > 0 && <span className="font-semibold text-rose-600">{p.kategori.ditolak} ditolak</span>}
          </div>
        </div>
      ) : (
        <div className="mt-3 flex items-center justify-between gap-2 rounded-xl bg-stone-50 px-3 py-2 text-xs text-stone-500">
          <span>Belum ada data progres.</span>
          {bolehImpor && <Tombol kecil varian="lembut" ikon={<Upload className="size-3.5" />} onClick={(e) => { e.stopPropagation(); impor(); }}>Impor</Tombol>}
        </div>
      )}
      {!k.ro && k.saranRo && bolehImpor && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900" onClick={(e) => e.stopPropagation()}>
          <span className="min-w-0 flex-1">Saran RO: <b className="font-mono">{k.saranRo.kode}</b> {judulRo(namaRo.get(k.saranRo.kode)?.uraian ?? '')} <span className="text-amber-700/70">(cocok: {k.saranRo.alasan})</span></span>
          <Tombol kecil onClick={() => aturRo(k.saranRo!.kode)}>Pakai</Tombol>
        </div>
      )}
      {bolehImpor && (
        <div className="mt-2" onClick={(e) => e.stopPropagation()}>
          <Pilihan nilai={k.roSumber === 'manual' ? k.ro ?? '' : ''} ubah={(v) => aturRo(v || null)} opsi={opsiRo} className="text-xs"
            kosong={k.roSumber === 'mak' ? `Otomatis dari MAK (${k.ro})` : 'Pilih RO…'} />
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-stone-100 pt-2.5 text-xs">
        <FileSignature className="size-3.5 text-violet-500" />
        <span className="text-stone-500">SPK <b className={a.petugas && a.spk >= a.petugas ? 'text-emerald-600' : 'text-stone-800'}>{a.spk}/{a.petugas}</b></span>
        <span className="text-stone-500">BAST <b className={a.petugas && a.bast >= a.petugas ? 'text-emerald-600' : 'text-stone-800'}>{a.bast}/{a.petugas}</b></span>
        <span className="ml-auto text-stone-400">{p ? `${p.sumber === 'fasih' ? 'Fasih SM' : 'Impor'} · ${tanggal(p.waktu.slice(0, 10))} ${p.waktu.slice(11, 16)}` : ''}</span>
      </div>
    </Kartu>
  );
}
