/**
 * PROGRES — detail satu kegiatan.
 * Ringkasan status (bisa diklik: siapa saja & di mana), per wilayah (kecamatan → desa → SLS), per petugas,
 * administrasi (SPK/BAST per mitra), riwayat impor + tren. Plus pengaturan tarikan Fasih SM (prototipe).
 */
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { CloudArrowDown, MapTrifold, UsersThree } from '@phosphor-icons/react';
import { ArrowLeft, CheckCircle2, ChevronRight, Circle, Download, FileSignature, History, RefreshCw, Trash2, Upload } from 'lucide-react';
import { api, queryClient, unduhFile } from '../lib/api';
import { useAksi, useSaya } from '../lib/hooks';
import { cocok, rentang, rupiah, tanggal } from '../lib/format';
import {
  bukaBaris, fmtPersen, kelompokkan, META_KATEGORI, namaPetugas, persenSelesai, persenTerkirim,
  type Baris, type DetailProgres, type Kategori, type Kelompok,
} from '../lib/progres';
import { BatangKategori, Cincin, JendelaImpor, LegendaKategori, TitikKategori } from '../components/Progres';
import { useUmpan } from '../components/umpan';
import { TabNilai, TabTren } from '../components/TrenPetugas';
import { Kartu, Kolom, Kosong, KotakCari, Laci, Lencana, Masukan, Memuat, Paginasi, Saklar, Segmen, Tombol, cx } from '../components/ui';

type Tab = 'ringkasan' | 'wilayah' | 'petugas' | 'tren' | 'nilai' | 'administrasi' | 'riwayat';
/** Pilihan untuk melihat rincian: satu status asli dari file, atau satu kategori */
type Sorot = { jenis: 'status'; indeks: number } | { jenis: 'kategori'; kategori: Kategori } | null;

export const useDetailProgres = (id: string | undefined) =>
  useQuery({ queryKey: ['progres', 'kegiatan', id], queryFn: () => api.get<DetailProgres>(`/progres/kegiatan/${id}`), enabled: Boolean(id) });

/** Jumlah yang disorot pada satu baris/kelompok */
const nilaiSorot = (s: Sorot, x: { status: number[]; kategori: Record<Kategori, number> }) =>
  !s ? 0 : s.jenis === 'status' ? x.status[s.indeks] ?? 0 : x.kategori[s.kategori];

export function ProgresKegiatan() {
  const { id } = useParams();
  const [param, setParam] = useSearchParams();
  const tab = (param.get('tab') as Tab) || 'ringkasan';
  const setTab = (t: Tab) => { const p = new URLSearchParams(param); if (t === 'ringkasan') p.delete('tab'); else p.set('tab', t); setParam(p, { replace: true }); };
  const { data: d, isLoading, isError, error } = useDetailProgres(id);
  const { data: saya } = useSaya();
  const { beritahu } = useUmpan();
  const [impor, setImpor] = useState(false);
  const [sorot, setSorot] = useState<Sorot>(null);
  const baris = useMemo(() => (d ? bukaBaris(d) : []), [d]);

  if (isLoading) return <Memuat />;
  if (isError || !d) return <Kosong ikon={<MapTrifold className="size-7" />} judul="Tidak dapat memuat progres" pesan={(error as Error)?.message} aksi={<Link to="/progres"><Tombol>Kembali</Tombol></Link>} />;
  const k = d.kegiatan;
  const r = d.impor?.ringkasan;
  const bolehImpor = saya?.pengguna?.peran !== 'pengamat';

  return (
    <div>
      <Link to="/progres" className="mb-3 inline-flex items-center gap-1.5 text-sm font-semibold text-stone-500 hover:text-brand-700"><ArrowLeft className="size-4" />Semua kegiatan</Link>
      <div className="mb-5 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-extrabold tracking-tight text-stone-900 sm:text-[28px]">{k.nama}</h1>
          <p className="mt-1 text-[15px] text-stone-500">{k.jenis} · {rentang(k.tanggal_mulai, k.tanggal_selesai)}{k.mak ? <> · <span className="font-mono text-sm">{k.mak}</span></> : ''}</p>
          {d.seri.length > 1 && (
            <div className="mt-3 flex flex-wrap gap-1.5" aria-label="Periode">
              {d.seri.map((s) => (
                <Link key={s.id} to={`/progres/${s.id}`} replace
                  className={s.id === k.id ? 'rounded-lg bg-brand-600 px-2.5 py-1 text-xs font-bold text-white' : 'rounded-lg bg-white px-2.5 py-1 text-xs font-semibold text-stone-500 shadow-lembut hover:text-brand-700'}>
                  {s.periode}
                </Link>
              ))}
            </div>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to={`/kegiatan/${k.id}`}><Tombol varian="kedua">Detail kegiatan</Tombol></Link>
          {d.impor && <Tombol varian="kedua" ikon={<Download className="size-4" />} onClick={() => unduhFile(`/progres/kegiatan/${k.id}/excel`).catch((e) => beritahu('galat', e.message))}>Excel</Tombol>}
          {bolehImpor && <Tombol ikon={<Upload className="size-4" />} onClick={() => setImpor(true)}>Impor progres</Tombol>}
        </div>
      </div>

      {!r ? (
        <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
          <Kosong ikon={<MapTrifold className="size-7" weight="duotone" />} judul="Belum ada data progres" pesan="Impor rekap dari Fasih SM atau file ketua tim untuk melihat progres per status, wilayah, dan petugas." aksi={bolehImpor ? <Tombol ikon={<Upload className="size-4" />} onClick={() => setImpor(true)}>Impor progres</Tombol> : undefined} />
          <KartuFasih d={d} />
        </div>
      ) : (
        <>
          <div className="mb-4 grid gap-3 md:grid-cols-[auto_1fr]">
            <Kartu className="flex items-center gap-4 p-4">
              <Cincin persen={persenTerkirim(r.kategori, r.total)} ukuran={88} label="terkirim" />
              <Cincin persen={persenSelesai(r.kategori, r.total)} ukuran={88} warna="stroke-emerald-500" label="selesai" />
            </Kartu>
            <Kartu className="p-4">
              <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                <div className="text-sm text-stone-500"><b className="text-lg text-stone-900">{r.total.toLocaleString('id-ID')}</b> penugasan · {r.petugas} petugas · {r.wilayah.toLocaleString('id-ID')} wilayah{r.peranUtama ? ` · dihitung dari ${r.peranUtama}` : ''}</div>
                <div className="text-xs text-stone-400">Data {d.impor!.sumber === 'fasih' ? 'Fasih SM' : `impor ${d.impor!.oleh}`} · {tanggal(d.impor!.waktu.slice(0, 10))} {d.impor!.waktu.slice(11, 16)}</div>
              </div>
              <BatangKategori kategori={r.kategori} total={r.total} tebal onPilih={(kat) => setSorot({ jenis: 'kategori', kategori: kat })} />
              <div className="mt-2"><LegendaKategori kategori={r.kategori} total={r.total} onPilih={(kat) => setSorot({ jenis: 'kategori', kategori: kat })} /></div>
            </Kartu>
          </div>

          <div className="mb-4 overflow-x-auto">
            <Segmen id="tab-progres-kegiatan" nilai={tab} ubah={setTab} opsi={[
              { nilai: 'ringkasan', label: 'Status' }, { nilai: 'petugas', label: 'Per petugas' }, { nilai: 'tren', label: 'Tren & deteksi' },
              { nilai: 'nilai', label: 'Penilaian' }, { nilai: 'wilayah', label: 'Per wilayah' },
              { nilai: 'administrasi', label: 'Administrasi' }, { nilai: 'riwayat', label: 'Riwayat' }]} />
          </div>

          {tab === 'ringkasan' && <TabStatus d={d} baris={baris} pilih={setSorot} />}
          {tab === 'wilayah' && <TabWilayah d={d} baris={baris} sorot={sorot} setSorot={setSorot} />}
          {tab === 'petugas' && <TabPetugasKegiatan d={d} baris={baris} sorot={sorot} setSorot={setSorot} />}
          {tab === 'tren' && <TabTren kegiatanId={k.id} />}
          {tab === 'nilai' && <TabNilai kegiatanId={k.id} />}
          {tab === 'administrasi' && <TabAdministrasi d={d} />}
          {tab === 'riwayat' && <TabRiwayat d={d} />}
        </>
      )}
      {!['administrasi', 'riwayat', 'tren', 'nilai'].includes(tab) && <LaciSorot d={d} baris={baris} sorot={sorot} tutup={() => setSorot(null)} />}
      <JendelaImpor kegiatan={impor ? { id: k.id, nama: k.nama } : null} tutup={() => setImpor(false)} />
    </div>
  );
}

/* ---------- Tab Status: setiap status asli dari file (bisa diklik) ---------- */
function TabStatus({ d, baris, pilih }: { d: DetailProgres; baris: Baris[]; pilih: (s: Sorot) => void }) {
  const r = d.impor!.ringkasan;
  const perKec = useMemo(() => kelompokkan(baris, (b) => b.kode_kec || b.nama_kec, (b) => ({ label: b.nama_kec || b.kode_kec || '(tanpa kecamatan)' }), d.kolom.length)
    .sort((a, b) => persenTerkirim(a.kategori, a.total) - persenTerkirim(b.kategori, b.total)), [baris, d.kolom.length]);
  const maksStatus = Math.max(1, ...d.kolom.map((k) => r.status[k.nama] ?? 0));
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_380px]">
      <Kartu className="p-4">
        <h3 className="mb-1 font-bold text-stone-900">Status pendataan</h3>
        <p className="mb-3 text-xs text-stone-500">Klik sebuah status untuk melihat <b>siapa saja</b> petugasnya dan <b>di mana</b> wilayahnya.</p>
        <div className="space-y-1.5">
          {d.kolom.map((kol, i) => {
            const n = r.status[kol.nama] ?? 0;
            return (
              <button key={kol.nama} type="button" onClick={() => pilih({ jenis: 'status', indeks: i })} disabled={!n}
                className="group flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition hover:bg-stone-50 disabled:opacity-50">
                <TitikKategori k={kol.kategori} />
                <span className="w-36 shrink-0 truncate text-[13px] font-semibold text-stone-700 sm:w-72">{kol.nama}</span>
                <div className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-stone-100">
                  <motion.div className={cx('h-full rounded-full', META_KATEGORI[kol.kategori].warna)} initial={{ width: 0 }} animate={{ width: `${(n / maksStatus) * 100}%` }} transition={{ duration: 0.6 }} />
                </div>
                <b className="w-20 shrink-0 text-right text-sm text-stone-800">{n.toLocaleString('id-ID')}</b>
                <span className="hidden w-14 shrink-0 text-right text-xs text-stone-400 sm:inline">{fmtPersen(r.total ? (n / r.total) * 100 : 0)}</span>
                <ChevronRight className="size-4 shrink-0 text-stone-300 group-hover:text-brand-600" />
              </button>
            );
          })}
          {r.kategori.belum > 0 && (
            <button type="button" onClick={() => pilih({ jenis: 'kategori', kategori: 'belum' })} className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-stone-50">
              <TitikKategori k="belum" /><span className="w-36 shrink-0 text-[13px] font-semibold text-stone-500 sm:w-72">BELUM ADA STATUS</span>
              <div className="flex-1" /><b className="w-20 text-right text-sm text-stone-800">{r.kategori.belum.toLocaleString('id-ID')}</b><span className="w-14" /><ChevronRight className="size-4 text-stone-300" />
            </button>
          )}
        </div>
      </Kartu>
      <div className="space-y-4">
        <Kartu className="p-4">
          <h3 className="mb-3 font-bold text-stone-900">Kecamatan (terendah dulu)</h3>
          <div className="space-y-2.5">
            {perKec.slice(0, 12).map((g) => (
              <div key={g.kunci}>
                <div className="mb-1 flex justify-between text-xs"><span className="truncate font-semibold text-stone-700">{g.label}</span><b className="text-stone-800">{fmtPersen(persenTerkirim(g.kategori, g.total))}</b></div>
                <BatangKategori kategori={g.kategori} total={g.total} />
              </div>
            ))}
          </div>
        </Kartu>
        <KartuFasih d={d} />
      </div>
    </div>
  );
}

/* ---------- Tab Wilayah: kecamatan → desa → SLS ---------- */
function TabWilayah({ d, baris, sorot, setSorot }: { d: DetailProgres; baris: Baris[]; sorot: Sorot; setSorot: (s: Sorot) => void }) {
  const [jalur, setJalur] = useState<{ kec?: { kode: string; nama: string }; desa?: { kode: string; nama: string } }>({});
  const [cari, setCari] = useState('');
  const navigasi = useNavigate();
  const tingkat = !jalur.kec ? 'kec' : !jalur.desa ? 'desa' : 'sls';
  const pilihan = baris.filter((b) => (!jalur.kec || (b.kode_kec || b.nama_kec) === jalur.kec.kode) && (!jalur.desa || (b.kode_desa || b.nama_desa) === jalur.desa.kode));
  const kelompok = useMemo(() => {
    const g = tingkat === 'kec'
      ? kelompokkan(pilihan, (b) => b.kode_kec || b.nama_kec, (b) => ({ label: b.nama_kec || '(tanpa kecamatan)', sub: b.kode_kec }), d.kolom.length)
      : tingkat === 'desa'
        ? kelompokkan(pilihan, (b) => b.kode_desa || b.nama_desa, (b) => ({ label: b.nama_desa || '(tanpa desa)', sub: b.kode_desa }), d.kolom.length)
        : kelompokkan(pilihan, (b) => `${b.kode_sls}|${b.sub_sls}|${b.kunci}`, (b) => ({ label: `${b.nama_sls || b.kode_sls || 'SLS'}${b.sub_sls && b.sub_sls !== '00' ? ` (sub ${b.sub_sls})` : ''}`, sub: `${b.kode_sls} · ${namaPetugas(b, d.petugasMitra)}` }), d.kolom.length);
    return g.filter((x) => !cari || cocok(`${x.label} ${x.sub ?? ''}`, cari)).sort((a, b) => (sorot ? nilaiSorot(sorot, b) - nilaiSorot(sorot, a) : a.label.localeCompare(b.label, 'id')));
  }, [pilihan, tingkat, cari, sorot, d]);
  const masuk = (g: Kelompok) => {
    if (tingkat === 'kec') setJalur({ kec: { kode: g.kunci, nama: g.label } });
    else if (tingkat === 'desa') setJalur({ ...jalur, desa: { kode: g.kunci, nama: g.label } });
    else navigasi(`/progres/${d.kegiatan.id}/petugas/${encodeURIComponent(g.baris[0].kunci)}`);
    setCari('');
  };
  return (
    <Kartu className="overflow-hidden">
      <div className="flex flex-col gap-2 border-b border-stone-100 p-4 lg:flex-row lg:items-center">
        <nav className="flex min-w-0 flex-1 flex-wrap items-center gap-1 text-sm">
          <button onClick={() => setJalur({})} className={cx('rounded-lg px-2 py-1 font-semibold', !jalur.kec ? 'text-stone-900' : 'text-brand-700 hover:bg-brand-50')}>Semua kecamatan</button>
          {jalur.kec && <><ChevronRight className="size-4 text-stone-300" /><button onClick={() => setJalur({ kec: jalur.kec })} className={cx('rounded-lg px-2 py-1 font-semibold', !jalur.desa ? 'text-stone-900' : 'text-brand-700 hover:bg-brand-50')}>{jalur.kec.nama}</button></>}
          {jalur.desa && <><ChevronRight className="size-4 text-stone-300" /><span className="px-2 py-1 font-semibold text-stone-900">{jalur.desa.nama}</span></>}
        </nav>
        <KotakCari nilai={cari} ubah={setCari} placeholder={`Cari ${tingkat === 'kec' ? 'kecamatan' : tingkat === 'desa' ? 'desa' : 'SLS / petugas'}…`} className="lg:w-64" />
      </div>
      <PilihSorot d={d} sorot={sorot} setSorot={setSorot} />
      <TabelKelompok d={d} kelompok={kelompok} sorot={sorot} judul={tingkat === 'kec' ? 'Kecamatan' : tingkat === 'desa' ? 'Desa/Kelurahan' : 'SLS · petugas'} klik={masuk} />
    </Kartu>
  );
}

/** Baris pilihan "sorot status" di atas tabel wilayah/petugas */
function PilihSorot({ d, sorot, setSorot }: { d: DetailProgres; sorot: Sorot; setSorot: (s: Sorot) => void }) {
  return (
    <div className="flex items-center gap-2 overflow-x-auto border-b border-stone-100 px-4 py-2 text-xs">
      <span className="shrink-0 font-semibold text-stone-500">Urutkan menurut status:</span>
      <button onClick={() => setSorot(null)} className={cx('shrink-0 rounded-full px-2.5 py-1', !sorot ? 'bg-stone-800 text-white' : 'bg-stone-100 text-stone-600')}>Nama</button>
      {d.kolom.map((k, i) => (d.impor!.ringkasan.status[k.nama] ?? 0) > 0 && (
        <button key={k.nama} onClick={() => setSorot({ jenis: 'status', indeks: i })}
          className={cx('inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1', sorot?.jenis === 'status' && sorot.indeks === i ? 'bg-stone-800 text-white' : 'bg-stone-100 text-stone-600')}>
          <TitikKategori k={k.kategori} />{k.nama}
        </button>
      ))}
    </div>
  );
}

const PER_HALAMAN = 30;
function TabelKelompok({ d, kelompok, sorot, judul, klik }: { d: DetailProgres; kelompok: Kelompok[]; sorot: Sorot; judul: string; klik: (g: Kelompok) => void }) {
  const [halaman, setHalaman] = useState(1);
  const tampil = kelompok.slice((halaman - 1) * PER_HALAMAN, halaman * PER_HALAMAN);
  const labelSorot = sorot ? (sorot.jenis === 'status' ? d.kolom[sorot.indeks]?.nama : META_KATEGORI[sorot.kategori].label) : null;
  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="bg-stone-50 text-left text-xs text-stone-500">
            <tr><th className="px-4 py-2">{judul}</th><th className="px-2 py-2 text-right">Petugas</th><th className="px-2 py-2 text-right">Total</th>
              {labelSorot && <th className="px-2 py-2 text-right">{labelSorot}</th>}
              <th className="w-56 px-2 py-2">Komposisi status</th><th className="px-2 py-2 text-right">Terkirim</th><th className="px-4 py-2 text-right">Selesai</th></tr>
          </thead>
          <tbody>
            {tampil.map((g) => (
              <tr key={g.kunci} onClick={() => klik(g)} className="cursor-pointer border-t border-stone-100 transition hover:bg-brand-50/40">
                <td className="px-4 py-2.5"><div className="font-semibold text-stone-800">{g.label}</div>{g.sub && <div className="text-xs text-stone-400">{g.sub}</div>}</td>
                <td className="px-2 py-2.5 text-right text-stone-600">{g.petugas.size}</td>
                <td className="px-2 py-2.5 text-right text-stone-600">{g.total.toLocaleString('id-ID')}</td>
                {labelSorot && <td className="px-2 py-2.5 text-right font-bold text-stone-900">{nilaiSorot(sorot, g).toLocaleString('id-ID')}</td>}
                <td className="px-2 py-2.5"><BatangKategori kategori={g.kategori} total={g.total} /></td>
                <td className="px-2 py-2.5 text-right font-bold text-stone-900">{fmtPersen(persenTerkirim(g.kategori, g.total))}</td>
                <td className="px-4 py-2.5 text-right text-stone-600">{fmtPersen(persenSelesai(g.kategori, g.total))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!kelompok.length && <p className="p-6 text-center text-sm text-stone-400">Tidak ada data.</p>}
      <div className="border-t border-stone-100 p-3"><Paginasi halaman={halaman} total={kelompok.length} perHalaman={PER_HALAMAN} ubah={setHalaman} /></div>
    </>
  );
}

/* ---------- Tab Petugas ---------- */
function TabPetugasKegiatan({ d, baris, sorot, setSorot }: { d: DetailProgres; baris: Baris[]; sorot: Sorot; setSorot: (s: Sorot) => void }) {
  const navigasi = useNavigate();
  const [cari, setCari] = useState('');
  const [peran, setPeran] = useState('semua');
  const daftarPeran = useMemo(() => [...new Set(baris.map((b) => b.peran))], [baris]);
  const kelompok = useMemo(() => kelompokkan(baris.filter((b) => peran === 'semua' || b.peran === peran), (b) => b.kunci,
    (b) => ({ label: namaPetugas(b, d.petugasMitra), sub: [b.peran, b.email && b.email !== namaPetugas(b, d.petugasMitra) ? b.email : ''].filter(Boolean).join(' · ') }), d.kolom.length)
    .map((g) => ({ ...g, sub: `${g.sub} · ${g.jumlah} wilayah` }))
    .filter((g) => !cari || cocok(`${g.label} ${g.sub}`, cari))
    .sort((a, b) => (sorot ? nilaiSorot(sorot, b) - nilaiSorot(sorot, a) : persenTerkirim(a.kategori, a.total) - persenTerkirim(b.kategori, b.total))), [baris, peran, cari, sorot, d]);
  return (
    <Kartu className="overflow-hidden">
      <div className="flex flex-col gap-2 border-b border-stone-100 p-4 sm:flex-row sm:items-center">
        <KotakCari nilai={cari} ubah={setCari} placeholder="Cari nama/email petugas…" className="min-w-0 flex-1" />
        {daftarPeran.length > 1 && <Segmen id="peran-progres" kecil nilai={peran} ubah={setPeran} opsi={[{ nilai: 'semua', label: 'Semua' }, ...daftarPeran.map((p) => ({ nilai: p, label: p }))]} />}
      </div>
      <PilihSorot d={d} sorot={sorot} setSorot={setSorot} />
      <TabelKelompok d={d} kelompok={kelompok} sorot={sorot} judul="Petugas (terendah dulu)" klik={(g) => navigasi(`/progres/${d.kegiatan.id}/petugas/${encodeURIComponent(g.kunci)}`)} />
    </Kartu>
  );
}

/* ---------- Laci rincian sebuah status/kategori: siapa saja & di mana ---------- */
function LaciSorot({ d, baris, sorot, tutup }: { d: DetailProgres; baris: Baris[]; sorot: Sorot; tutup: () => void }) {
  const [lihat, setLihat] = useState<'petugas' | 'wilayah'>('petugas');
  const navigasi = useNavigate();
  const judul = !sorot ? '' : sorot.jenis === 'status' ? d.kolom[sorot.indeks]?.nama : `${META_KATEGORI[sorot.kategori].label} — ${META_KATEGORI[sorot.kategori].penjelasan}`;
  const kat: Kategori = !sorot ? 'lainnya' : sorot.jenis === 'status' ? d.kolom[sorot.indeks]?.kategori ?? 'lainnya' : sorot.kategori;
  const isi = useMemo(() => {
    if (!sorot) return { petugas: [], wilayah: [], total: 0 };
    const kena = baris.filter((b) => nilaiSorot(sorot, b) > 0);
    const petugas = kelompokkan(kena, (b) => b.kunci, (b) => ({ label: namaPetugas(b, d.petugasMitra), sub: b.peran }), d.kolom.length).sort((a, b) => nilaiSorot(sorot, b) - nilaiSorot(sorot, a));
    const wilayah = kelompokkan(kena, (b) => `${b.kode_kec}.${b.kode_desa}`, (b) => ({ label: b.nama_desa || b.kode_desa, sub: b.nama_kec }), d.kolom.length).sort((a, b) => nilaiSorot(sorot, b) - nilaiSorot(sorot, a));
    return { petugas, wilayah, total: kena.reduce((s, b) => s + nilaiSorot(sorot, b), 0) };
  }, [sorot, baris, d]);
  const daftar = lihat === 'petugas' ? isi.petugas : isi.wilayah;
  return (
    <Laci buka={!!sorot} tutup={tutup}>
      <div className="flex h-full flex-col">
        <div className="border-b border-stone-100 p-5">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-stone-400"><TitikKategori k={kat} />Rincian status</div>
          <h2 className="mt-1 text-lg font-extrabold text-stone-900">{judul}</h2>
          <p className="text-sm text-stone-500"><b className="text-stone-800">{isi.total.toLocaleString('id-ID')}</b> penugasan · {isi.petugas.length} petugas · {isi.wilayah.length} desa</p>
          <div className="mt-3"><Segmen id="laci-sorot" kecil nilai={lihat} ubah={setLihat} opsi={[{ nilai: 'petugas', label: 'Siapa saja' }, { nilai: 'wilayah', label: 'Di mana' }]} /></div>
        </div>
        <div className="flex-1 space-y-1 overflow-y-auto p-3">
          {daftar.slice(0, 300).map((g) => (
            <button key={g.kunci} type="button" onClick={() => { if (lihat === 'petugas') { tutup(); navigasi(`/progres/${d.kegiatan.id}/petugas/${encodeURIComponent(g.kunci)}`); } }}
              className={cx('flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left', lihat === 'petugas' ? 'hover:bg-stone-50' : 'cursor-default')}>
              {lihat === 'petugas' ? <UsersThree className="size-4 shrink-0 text-stone-400" weight="duotone" /> : <MapTrifold className="size-4 shrink-0 text-stone-400" weight="duotone" />}
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-stone-800">{g.label}</span><span className="block truncate text-xs text-stone-400">{g.sub}{lihat === 'petugas' ? ` · ${g.jumlah} wilayah` : ` · ${g.petugas.size} petugas`}</span></span>
              <b className="text-sm text-stone-900">{nilaiSorot(sorot, g).toLocaleString('id-ID')}</b>
              {lihat === 'petugas' && <ChevronRight className="size-4 text-stone-300" />}
            </button>
          ))}
          {daftar.length > 300 && <p className="p-3 text-center text-xs text-stone-400">Menampilkan 300 teratas dari {daftar.length}.</p>}
        </div>
      </div>
    </Laci>
  );
}

/* ---------- Tab Administrasi: SPK & BAST per mitra ---------- */
function TabAdministrasi({ d }: { d: DetailProgres }) {
  const a = d.administrasi;
  const spk = a.filter((x) => x.spk).length, bast = a.filter((x) => x.bast).length;
  if (!a.length) return <Kosong ikon={<FileSignature className="size-7" />} judul="Belum ada mitra di kegiatan ini" pesan="Progres administrasi dihitung dari mitra yang ditugaskan pada kegiatan (menu Kegiatan → tambah petugas)." />;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        {[['SPK dibuat', spk], ['BAST dibuat', bast]].map(([l, n]) => (
          <Kartu key={l as string} className="p-4">
            <div className="text-sm font-semibold text-stone-500">{l}</div>
            <div className="mt-1 text-2xl font-extrabold text-stone-900">{n} <span className="text-sm font-semibold text-stone-400">/ {a.length} mitra</span></div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-stone-100"><motion.div className="h-full rounded-full bg-violet-500" initial={{ width: 0 }} animate={{ width: `${((n as number) / a.length) * 100}%` }} /></div>
          </Kartu>
        ))}
        <Kartu className="flex items-center justify-between gap-3 p-4">
          <div className="text-sm text-stone-500">SPK & BAST dibuat di menu <b>SPK & BAST</b> (bulan {d.kegiatan.bulan_spk}); tercatat otomatis di sini.</div>
          <Link to={`/dokumen?bulan=${d.kegiatan.bulan_spk}&kegiatan=${d.kegiatan.id}`}><Tombol kecil>Buka</Tombol></Link>
        </Kartu>
      </div>
      <Kartu className="overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-stone-50 text-left text-xs text-stone-500"><tr><th className="px-4 py-2">Mitra</th><th className="px-2 py-2">Peran</th><th className="px-2 py-2 text-right">Honor</th><th className="px-2 py-2 text-center">SPK</th><th className="px-4 py-2 text-center">BAST</th></tr></thead>
          <tbody>{a.map((x) => (
            <tr key={x.mitra_id} className="border-t border-stone-100">
              <td className="px-4 py-2.5 font-semibold text-stone-800">{x.nama}</td>
              <td className="px-2 py-2.5 text-stone-500">{x.peran}</td>
              <td className="px-2 py-2.5 text-right text-stone-600">{rupiah(x.honor)}</td>
              <td className="px-2 py-2.5 text-center"><TandaDok nilai={x.spk} /></td>
              <td className="px-4 py-2.5 text-center"><TandaDok nilai={x.bast} /></td>
            </tr>
          ))}</tbody>
        </table>
      </Kartu>
    </div>
  );
}
const TandaDok = ({ nilai }: { nilai: string | null }) => nilai
  ? <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600" title={nilai === 'bernomor' ? 'Sudah bernomor (dibuat sebelum fitur progres)' : `Dibuat ${nilai}`}><CheckCircle2 className="size-4" />{nilai === 'bernomor' ? 'Ada' : tanggal(nilai.slice(0, 10))}</span>
  : <Circle className="mx-auto size-4 text-stone-300" />;

/* ---------- Tab Riwayat impor + tren ---------- */
function TabRiwayat({ d }: { d: DetailProgres }) {
  const { data: saya } = useSaya();
  const { konfirmasi } = useUmpan();
  const hapus = useAksi((id: number) => api.del(`/progres/impor/${id}`), { sukses: 'Data impor dihapus.', setelah: () => queryClient.invalidateQueries({ queryKey: ['progres'] }) });
  const titik = [...d.riwayat].reverse().map((r) => ({ waktu: r.waktu, terkirim: persenTerkirim(r.ringkasan.kategori, r.ringkasan.total), selesai: persenSelesai(r.ringkasan.kategori, r.ringkasan.total) }));
  const L = 640, T = 160;
  const x = (i: number) => (titik.length <= 1 ? L / 2 : 20 + (i / (titik.length - 1)) * (L - 40));
  const y = (p: number) => T - 16 - (p / 100) * (T - 32);
  const garis = (k: 'terkirim' | 'selesai') => titik.map((t, i) => `${i ? 'L' : 'M'}${x(i)},${y(t[k])}`).join(' ');
  return (
    <div className="space-y-4">
      {titik.length > 1 && (
        <Kartu className="p-4">
          <h3 className="mb-2 flex items-center gap-2 font-bold text-stone-900"><History className="size-4 text-brand-600" />Perkembangan progres</h3>
          <svg viewBox={`0 0 ${L} ${T}`} className="w-full">
            {[0, 50, 100].map((p) => <g key={p}><line x1={20} x2={L - 20} y1={y(p)} y2={y(p)} className="stroke-stone-100" /><text x={0} y={y(p) + 3} className="fill-stone-400 text-[9px]">{p}%</text></g>)}
            <motion.path d={garis('terkirim')} className="fill-none stroke-sky-500" strokeWidth={2.5} initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1 }} />
            <motion.path d={garis('selesai')} className="fill-none stroke-emerald-500" strokeWidth={2.5} initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1 }} />
            {titik.map((t, i) => <g key={i}><circle cx={x(i)} cy={y(t.terkirim)} r={3} className="fill-sky-500"><title>{`${t.waktu}: terkirim ${fmtPersen(t.terkirim)}`}</title></circle><circle cx={x(i)} cy={y(t.selesai)} r={3} className="fill-emerald-500"><title>{`${t.waktu}: selesai ${fmtPersen(t.selesai)}`}</title></circle></g>)}
          </svg>
          <div className="flex gap-4 text-xs text-stone-500"><span className="flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-sky-500" />Terkirim</span><span className="flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-emerald-500" />Selesai</span></div>
        </Kartu>
      )}
      <Kartu className="overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-stone-50 text-left text-xs text-stone-500"><tr><th className="px-4 py-2">Waktu</th><th className="px-2 py-2">Sumber</th><th className="px-2 py-2 text-right">Penugasan</th><th className="px-2 py-2 text-right">Terkirim</th><th className="px-2 py-2 text-right">Selesai</th><th className="px-4 py-2" /></tr></thead>
          <tbody>{d.riwayat.map((r, i) => (
            <tr key={r.id} className="border-t border-stone-100">
              <td className="px-4 py-2.5"><div className="font-semibold text-stone-800">{tanggal(r.waktu.slice(0, 10))} {r.waktu.slice(11, 16)}</div><div className="text-xs text-stone-400">{r.diimpor_oleh}</div></td>
              <td className="px-2 py-2.5 text-stone-500">{r.sumber === 'fasih' ? <Lencana warna="biru">Fasih SM</Lencana> : <span className="text-xs">{r.nama_file}</span>}{i === 0 && <Lencana warna="hijau" className="ml-1">Terbaru</Lencana>}</td>
              <td className="px-2 py-2.5 text-right text-stone-600">{r.ringkasan.total.toLocaleString('id-ID')}</td>
              <td className="px-2 py-2.5 text-right font-bold text-stone-900">{fmtPersen(persenTerkirim(r.ringkasan.kategori, r.ringkasan.total))}</td>
              <td className="px-2 py-2.5 text-right text-stone-600">{fmtPersen(persenSelesai(r.ringkasan.kategori, r.ringkasan.total))}</td>
              <td className="px-4 py-2.5 text-right">
                {(saya?.pengguna?.peran === 'admin' || saya?.pengguna?.nama === r.diimpor_oleh) && (
                  <button onClick={async () => (await konfirmasi({ judul: 'Hapus data impor ini?', pesan: i === 0 ? 'Progres akan kembali ke impor sebelumnya.' : 'Titik ini hilang dari grafik perkembangan.', tombol: 'Hapus', bahaya: true })) && hapus.mutate(r.id)}
                    className="rounded-lg p-1.5 text-stone-400 hover:bg-rose-50 hover:text-rose-600" aria-label="Hapus"><Trash2 className="size-4" /></button>
                )}
              </td>
            </tr>
          ))}</tbody>
        </table>
      </Kartu>
    </div>
  );
}

/* ---------- Fasih SM (prototipe) ---------- */
function KartuFasih({ d }: { d: DetailProgres }) {
  const { data: saya } = useSaya();
  const admin = saya?.pengguna?.peran === 'admin';
  const [f, setF] = useState({ survei: d.fasih?.survei ?? '', periode: d.fasih?.periode ?? '', otomatis: Boolean(d.fasih?.otomatis) });
  const simpan = useAksi(() => api.put(`/progres/kegiatan/${d.kegiatan.id}/fasih`, f), { sukses: 'Pengaturan Fasih SM disimpan.', setelah: () => queryClient.invalidateQueries({ queryKey: ['progres'] }) });
  const tarik = useAksi(() => api.post(`/progres/kegiatan/${d.kegiatan.id}/fasih/tarik`), { sukses: 'Data terbaru dari Fasih SM sudah ditarik.', setelah: () => queryClient.invalidateQueries({ queryKey: ['progres'] }) });
  return (
    <Kartu className="p-4">
      <h3 className="flex items-center gap-2 font-bold text-stone-900"><CloudArrowDown className="size-5 text-brand-600" weight="duotone" />Tarik otomatis dari Fasih SM</h3>
      <p className="mb-3 mt-1 text-xs text-stone-500">{d.fasihAktif ? 'Aktif: data ditarik tiap jam untuk kegiatan yang disetel otomatis.' : <><Lencana warna="kuning">Prototipe</Lencana> Kode penarikan Fasih SM belum dipasang. Pengaturan bisa diisi sekarang dan langsung dipakai begitu aktif.</>}</p>
      <div className="space-y-3">
        <Kolom label="ID / nama survei di Fasih SM"><Masukan value={f.survei} disabled={!admin} maxLength={120} onChange={(e) => setF({ ...f, survei: e.target.value })} placeholder="mis. SUSENAS-2026-MAR" /></Kolom>
        <Kolom label="Periode (opsional)"><Masukan value={f.periode} disabled={!admin} maxLength={60} onChange={(e) => setF({ ...f, periode: e.target.value })} placeholder="mis. Maret 2026" /></Kolom>
        <Saklar aktif={f.otomatis} ubah={(v) => admin && setF({ ...f, otomatis: v })} label="Tarik otomatis tiap jam" />
        {d.fasih?.pesan && <p className="rounded-xl bg-stone-50 p-2.5 text-xs text-stone-600">{d.fasih.terakhir ? `Terakhir ${d.fasih.terakhir}: ` : ''}{d.fasih.pesan}</p>}
        <div className="flex flex-wrap gap-2">
          {admin && <Tombol kecil varian="kedua" memuat={simpan.isPending} onClick={() => simpan.mutate(undefined)}>Simpan</Tombol>}
          {saya?.pengguna?.peran !== 'pengamat' && <Tombol kecil ikon={<RefreshCw className="size-3.5" />} memuat={tarik.isPending} onClick={() => tarik.mutate(undefined)}>Tarik sekarang</Tombol>}
        </div>
      </div>
    </Kartu>
  );
}
