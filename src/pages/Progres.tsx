/**
 * PROGRES — halaman luar.
 * Tab "Per kegiatan": semua kegiatan tahun terpilih, dikelompokkan per RO (dari kode MAK), dengan progres pendataan & administrasi.
 * Tab "Per petugas": capaian setiap petugas (pegawai/mitra, PCL/PML disamakan) lintas kegiatan.
 */
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { ChartLineUp, ClipboardText, CloudArrowDown, UserList } from '@phosphor-icons/react';
import { ChevronDown, ChevronLeft, ChevronRight, FileSignature, Upload } from 'lucide-react';
import { api } from '../lib/api';
import { useAnggaranPok, useSaya, useStatusPok } from '../lib/hooks';
import { cocok, rentang, tanggal } from '../lib/format';
import { fmtPersen, kosongKategori, persenAdministrasi, persenSelesai, persenTerkirim, type KegiatanProgres, type PetaKategori } from '../lib/progres';
import { BatangKategori, Cincin, JendelaImpor, LegendaKategori } from '../components/Progres';
import { Avatar, KepalaHalaman, Kartu, Kerangka, Kosong, KotakCari, Lencana, Paginasi, Segmen, Tombol, cx } from '../components/ui';

type DataLuar = { tahun: string; fasihAktif: boolean; kegiatan: KegiatanProgres[] };
type PetugasLintas = { kunci: string; nama: string; email: string; mitra_id: number | null; peran: string[]; total: number; kategori: PetaKategori; kegiatan: { id: number; nama: string; total: number; kategori: PetaKategori }[] };

export function Progres() {
  const [param, setParam] = useSearchParams();
  const tahunIni = new Date().getFullYear();
  const tahun = Number(param.get('tahun')) || tahunIni;
  const tab = param.get('tab') === 'petugas' ? 'petugas' : 'kegiatan';
  const atur = (k: string, v: string | null) => { const p = new URLSearchParams(param); if (v === null) p.delete(k); else p.set(k, v); setParam(p, { replace: true }); };

  return (
    <div>
      <KepalaHalaman judul="Progres" sub="Pantau capaian pendataan & administrasi (SPK/BAST) setiap kegiatan, sampai ke wilayah dan petugas."
        aksi={<>
          <Segmen id="tab-progres" nilai={tab} ubah={(v) => atur('tab', v === 'kegiatan' ? null : v)} opsi={[{ nilai: 'kegiatan', label: 'Per kegiatan' }, { nilai: 'petugas', label: 'Per petugas' }]} />
          <div className="flex items-center gap-1 rounded-2xl bg-white p-1 shadow-lembut">
            <button onClick={() => atur('tahun', String(tahun - 1))} className="rounded-xl p-2 text-stone-500 hover:bg-stone-100" aria-label="Tahun sebelumnya"><ChevronLeft className="size-4" /></button>
            <span className="min-w-14 text-center text-sm font-bold text-stone-800">{tahun}</span>
            <button onClick={() => atur('tahun', String(tahun + 1))} className="rounded-xl p-2 text-stone-500 hover:bg-stone-100" aria-label="Tahun berikutnya"><ChevronRight className="size-4" /></button>
          </div>
        </>} />
      {tab === 'kegiatan' ? <TabKegiatan tahun={tahun} /> : <TabPetugas tahun={tahun} />}
    </div>
  );
}

/* ============================ Per kegiatan (dikelompokkan per RO) ============================ */
function TabKegiatan({ tahun }: { tahun: number }) {
  const { data, isLoading } = useQuery({ queryKey: ['progres', 'luar', tahun], queryFn: () => api.get<DataLuar>(`/progres?tahun=${tahun}`), placeholderData: (p) => p });
  const { data: saya } = useSaya();
  const pokSiap = useStatusPok().data;
  const anggaran = useAnggaranPok(tahun, Boolean(pokSiap?.terhubung && !pokSiap.galat));
  const namaRo = useMemo(() => new Map((anggaran.data?.baris ?? []).filter((b) => b.level === 'ro').map((b) => [b.kode, b.uraian])), [anggaran.data]);
  const [cari, setCari] = useState('');
  const [impor, setImpor] = useState<{ id: number; nama: string } | null>(null);
  const [tutupRo, setTutupRo] = useState<Set<string>>(new Set());
  const bolehImpor = saya?.pengguna?.peran !== 'pengamat';

  const daftar = (data?.kegiatan ?? []).filter((k) => !cari || cocok(`${k.nama} ${k.singkatan ?? ''} ${k.mak ?? ''}`, cari));
  const kelompok = useMemo(() => {
    const m = new Map<string, KegiatanProgres[]>();
    for (const k of daftar) { const r = k.ro ?? ''; m.set(r, [...(m.get(r) ?? []), k]); }
    return [...m.entries()].sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)));
  }, [daftar]);

  const adaData = (data?.kegiatan ?? []).filter((k) => k.progres);
  const totalPenugasan = adaData.reduce((s, k) => s + (k.progres?.total ?? 0), 0);
  const gabung = adaData.reduce((acc, k) => { for (const [kk, n] of Object.entries(k.progres!.kategori)) acc[kk as keyof PetaKategori] += n; return acc; }, kosongKategori());
  const adm = (data?.kegiatan ?? []).reduce((a, k) => ({ petugas: a.petugas + k.administrasi.petugas, spk: a.spk + k.administrasi.spk, bast: a.bast + k.administrasi.bast }), { petugas: 0, spk: 0, bast: 0 });

  if (isLoading) return <div className="grid gap-3 md:grid-cols-2">{[0, 1, 2, 3].map((i) => <Kerangka key={i} className="h-44" />)}</div>;
  if (!data?.kegiatan.length) return <Kosong ikon={<ChartLineUp className="size-7" weight="duotone" />} judul={`Belum ada kegiatan di ${tahun}`} pesan="Tambahkan kegiatan dulu di menu Kegiatan, lalu impor data progresnya di sini." aksi={<Link to="/kegiatan"><Tombol>Ke menu Kegiatan</Tombol></Link>} />;

  return (
    <div className="space-y-5">
      <div className="grid gap-3 lg:grid-cols-[1.4fr_1fr]">
        <Kartu className="flex items-center gap-5 p-5">
          <Cincin persen={persenTerkirim(gabung, totalPenugasan)} ukuran={92} label="terkirim" />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-stone-500">Progres pendataan · {adaData.length} dari {data.kegiatan.length} kegiatan berdata</div>
            <div className="mt-0.5 text-xl font-extrabold text-stone-900">{totalPenugasan.toLocaleString('id-ID')} <span className="text-sm font-semibold text-stone-400">penugasan · {fmtPersen(persenSelesai(gabung, totalPenugasan))} selesai</span></div>
            <div className="mt-2"><BatangKategori kategori={gabung} total={totalPenugasan} tebal /></div>
            <div className="mt-2"><LegendaKategori kategori={gabung} total={totalPenugasan} ringkas /></div>
          </div>
        </Kartu>
        <Kartu className="flex items-center gap-5 p-5">
          <Cincin persen={persenAdministrasi(adm)} ukuran={92} warna="stroke-violet-500" label="administrasi" />
          <div className="min-w-0 flex-1 text-sm">
            <div className="font-semibold text-stone-500">Progres administrasi (mitra kegiatan)</div>
            <div className="mt-2 space-y-2">
              <BarisAdm label="SPK dibuat" n={adm.spk} dari={adm.petugas} />
              <BarisAdm label="BAST dibuat" n={adm.bast} dari={adm.petugas} />
            </div>
          </div>
        </Kartu>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <KotakCari nilai={cari} ubah={setCari} placeholder="Cari kegiatan atau kode MAK…" className="min-w-0 flex-1 sm:max-w-sm" />
        {data.fasihAktif ? <Lencana warna="hijau" titik>Fasih SM otomatis aktif</Lencana> : <Lencana warna="abu"><CloudArrowDown className="size-3.5" />Fasih SM otomatis: prototipe</Lencana>}
      </div>

      {kelompok.map(([ro, isi]) => {
        const tertutup = tutupRo.has(ro);
        const sub = isi.filter((k) => k.progres);
        const subTotal = sub.reduce((s, k) => s + k.progres!.total, 0);
        const subKat = sub.reduce((acc, k) => { for (const [kk, n] of Object.entries(k.progres!.kategori)) acc[kk as keyof PetaKategori] += n; return acc; }, kosongKategori());
        return (
          <section key={ro || 'tanpa'}>
            <button type="button" onClick={() => setTutupRo((s) => { const n = new Set(s); if (n.has(ro)) n.delete(ro); else n.add(ro); return n; })}
              className="mb-2 flex w-full items-center gap-3 rounded-2xl px-1 py-1 text-left">
              <motion.span animate={{ rotate: tertutup ? -90 : 0 }}><ChevronDown className="size-4 text-stone-400" /></motion.span>
              <span className="rounded-lg bg-brand-50 px-2 py-0.5 font-mono text-xs font-bold text-brand-700">{ro || 'Tanpa RO'}</span>
              <span className="min-w-0 flex-1 truncate text-sm font-bold text-stone-800">{ro ? namaRo.get(ro) ?? 'Rincian Output' : 'Kegiatan tanpa kode MAK / RO'}</span>
              <span className="hidden text-xs text-stone-400 sm:inline">{isi.length} kegiatan{subTotal ? ` · ${fmtPersen(persenTerkirim(subKat, subTotal))} terkirim` : ''}</span>
            </button>
            <AnimatePresence initial={false}>
              {!tertutup && (
                <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
                  <div className="grid gap-3 pb-2 md:grid-cols-2">
                    {isi.map((k, i) => <KartuKegiatan key={k.id} k={k} urut={i} bolehImpor={bolehImpor} impor={() => setImpor({ id: k.id, nama: k.nama })} />)}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </section>
        );
      })}
      <JendelaImpor kegiatan={impor} tutup={() => setImpor(null)} />
    </div>
  );
}

function BarisAdm({ label, n, dari }: { label: string; n: number; dari: number }) {
  return (
    <div>
      <div className="flex justify-between text-xs"><span className="text-stone-500">{label}</span><b className="text-stone-800">{n} / {dari} mitra</b></div>
      <div className="mt-1 h-2 overflow-hidden rounded-full bg-stone-100"><motion.div className="h-full rounded-full bg-violet-500" initial={{ width: 0 }} animate={{ width: `${dari ? (n / dari) * 100 : 0}%` }} transition={{ duration: 0.7 }} /></div>
    </div>
  );
}

function KartuKegiatan({ k, urut, bolehImpor, impor }: { k: KegiatanProgres; urut: number; bolehImpor: boolean; impor: () => void }) {
  const navigasi = useNavigate();
  const p = k.progres;
  const a = k.administrasi;
  return (
    <Kartu initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(urut, 8) * 0.04 }}
      className="group cursor-pointer p-4 transition hover:shadow-lg" onClick={() => navigasi(`/progres/${k.id}`)}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-bold text-stone-900 group-hover:text-brand-700">{k.nama}</h3>
          <p className="truncate text-xs text-stone-400">{k.jenis} · {rentang(k.tanggal_mulai, k.tanggal_selesai)}{k.mak ? ` · ${k.mak}` : ''}</p>
        </div>
        {p && <Cincin persen={persenTerkirim(p.kategori, p.total)} ukuran={56} />}
      </div>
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
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-stone-100 pt-2.5 text-xs">
        <FileSignature className="size-3.5 text-violet-500" />
        <span className="text-stone-500">SPK <b className={a.petugas && a.spk >= a.petugas ? 'text-emerald-600' : 'text-stone-800'}>{a.spk}/{a.petugas}</b></span>
        <span className="text-stone-500">BAST <b className={a.petugas && a.bast >= a.petugas ? 'text-emerald-600' : 'text-stone-800'}>{a.bast}/{a.petugas}</b></span>
        <span className="ml-auto text-stone-400">{p ? `${p.sumber === 'fasih' ? 'Fasih SM' : 'Impor'} · ${tanggal(p.waktu.slice(0, 10))} ${p.waktu.slice(11, 16)}` : ''}</span>
      </div>
    </Kartu>
  );
}

/* ============================ Per petugas (lintas kegiatan) ============================ */
const PER_HALAMAN = 25;
function TabPetugas({ tahun }: { tahun: number }) {
  const { data, isLoading } = useQuery({ queryKey: ['progres', 'petugas', tahun], queryFn: () => api.get<{ petugas: PetugasLintas[] }>(`/progres/petugas?tahun=${tahun}`), placeholderData: (p) => p });
  const [cari, setCari] = useState('');
  const [urut, setUrut] = useState<'nama' | 'terkirim' | 'total' | 'ditolak'>('terkirim');
  const [halaman, setHalaman] = useState(1);
  const [buka, setBuka] = useState<string | null>(null);
  const daftar = useMemo(() => {
    const d = (data?.petugas ?? []).filter((p) => !cari || cocok(`${p.nama} ${p.email}`, cari));
    const kunci = (p: PetugasLintas) => (urut === 'terkirim' ? persenTerkirim(p.kategori, p.total) : urut === 'total' ? p.total : urut === 'ditolak' ? p.kategori.ditolak : 0);
    return urut === 'nama' ? d : [...d].sort((a, b) => (urut === 'terkirim' ? kunci(a) - kunci(b) : kunci(b) - kunci(a)));
  }, [data, cari, urut]);
  if (isLoading) return <Kerangka className="h-96" />;
  if (!data?.petugas.length) return <Kosong ikon={<UserList className="size-7" weight="duotone" />} judul="Belum ada data petugas" pesan="Data petugas muncul setelah progres kegiatan diimpor (rekap per petugas dari Fasih SM atau file ketua tim)." />;
  const tampil = daftar.slice((halaman - 1) * PER_HALAMAN, halaman * PER_HALAMAN);
  return (
    <Kartu className="overflow-hidden">
      <div className="flex flex-col gap-2 border-b border-stone-100 p-4 sm:flex-row sm:items-center">
        <KotakCari nilai={cari} ubah={(v) => { setCari(v); setHalaman(1); }} placeholder="Cari nama atau email petugas…" className="min-w-0 flex-1" />
        <Segmen id="urut-petugas" kecil nilai={urut} ubah={(v) => { setUrut(v); setHalaman(1); }} opsi={[
          { nilai: 'terkirim', label: 'Terendah dulu' }, { nilai: 'total', label: 'Beban terbesar' }, { nilai: 'ditolak', label: 'Ditolak' }, { nilai: 'nama', label: 'Nama' }]} />
      </div>
      <div className="divide-y divide-stone-100">
        {tampil.map((p) => {
          const terbuka = buka === p.kunci;
          return (
            <div key={p.kunci}>
              <button type="button" onClick={() => setBuka(terbuka ? null : p.kunci)} className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-stone-50">
                <Avatar nama={p.nama} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-semibold text-stone-800">{p.nama}</span>
                    {p.mitra_id ? <Lencana warna="brand">Mitra</Lencana> : null}
                    <span className="hidden text-xs text-stone-400 sm:inline">{p.peran.join(', ')}</span>
                  </div>
                  <div className="mt-1.5 max-w-md"><BatangKategori kategori={p.kategori} total={p.total} /></div>
                </div>
                <div className="hidden shrink-0 text-right text-xs sm:block">
                  <div className="text-stone-400">{p.kegiatan.length} kegiatan · {p.total.toLocaleString('id-ID')} tugas</div>
                  {p.kategori.ditolak > 0 && <div className="font-semibold text-rose-600">{p.kategori.ditolak} ditolak</div>}
                </div>
                <div className="w-16 shrink-0 text-right text-lg font-extrabold text-stone-900">{fmtPersen(persenTerkirim(p.kategori, p.total))}</div>
                <motion.span animate={{ rotate: terbuka ? 180 : 0 }}><ChevronDown className="size-4 text-stone-400" /></motion.span>
              </button>
              <AnimatePresence initial={false}>
                {terbuka && (
                  <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden bg-stone-50/70">
                    <div className="space-y-2 px-4 py-3 sm:pl-16">
                      {p.email && p.email !== p.nama && <div className="text-xs text-stone-400">{p.email}</div>}
                      {p.kegiatan.map((g) => (
                        <Link key={g.id} to={`/progres/${g.id}/petugas/${encodeURIComponent(p.kunci)}`} className="flex items-center gap-3 rounded-xl bg-white px-3 py-2 shadow-sm transition hover:shadow">
                          <ClipboardText className="size-4 shrink-0 text-brand-600" weight="duotone" />
                          <span className="min-w-0 flex-1 truncate text-sm font-medium text-stone-700">{g.nama}</span>
                          <div className="hidden w-40 sm:block"><BatangKategori kategori={g.kategori} total={g.total} /></div>
                          <span className="w-24 text-right text-xs text-stone-500">{g.total.toLocaleString('id-ID')} tugas</span>
                          <b className="w-14 text-right text-sm text-stone-800">{fmtPersen(persenTerkirim(g.kategori, g.total))}</b>
                        </Link>
                      ))}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          );
        })}
      </div>
      <div className={cx('border-t border-stone-100 p-3')}>
        <Paginasi halaman={halaman} total={daftar.length} perHalaman={PER_HALAMAN} ubah={setHalaman} />
      </div>
    </Kartu>
  );
}
