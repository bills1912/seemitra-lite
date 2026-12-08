/**
 * PROGRES — halaman luar: semua kegiatan tahun terpilih, dikelompokkan per RO, dengan progres pendataan & administrasi.
 * RO kegiatan: dipilih manual → dari kode MAK → (bila belum ada) saran dari nama kegiatan yang tinggal dikonfirmasi.
 * Acuan nama RO: POK TA 2026 (server/data/ro-pok-2026.json). Progres per petugas ada DI DALAM tiap kegiatan.
 * (Nanti: lapisan Kedeputian di atas RO.)
 */
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { ChartLineUp, CloudArrowDown } from '@phosphor-icons/react';
import { ChevronDown, ChevronLeft, ChevronRight, FileSignature, Upload } from 'lucide-react';
import { api, queryClient } from '../lib/api';
import { useAksi, useAnggaranPok, useSaya, useStatusPok } from '../lib/hooks';
import { Pilihan } from '../components/pemilih';
import { cocok, rentang, tanggal } from '../lib/format';
import { fmtPersen, kosongKategori, persenAdministrasi, persenSelesai, persenTerkirim, type KegiatanProgres, type PetaKategori } from '../lib/progres';
import { BatangKategori, Cincin, JendelaImpor, LegendaKategori } from '../components/Progres';
import { KepalaHalaman, Kartu, Kerangka, Kosong, KotakCari, Lencana, Tombol, cx } from '../components/ui';

type DataLuar = { tahun: string; fasihAktif: boolean; daftarRo: { kode: string; uraian: string; kegiatan: string }[]; kegiatan: KegiatanProgres[] };

export function Progres() {
  const [param, setParam] = useSearchParams();
  const tahunIni = new Date().getFullYear();
  const tahun = Number(param.get('tahun')) || tahunIni;
  const atur = (k: string, v: string | null) => { const p = new URLSearchParams(param); if (v === null) p.delete(k); else p.set(k, v); setParam(p, { replace: true }); };

  return (
    <div>
      <KepalaHalaman judul="Progres" sub="Capaian pendataan & administrasi (SPK/BAST) setiap kegiatan per RO. Buka kegiatan untuk melihat wilayah dan petugasnya."
        aksi={<>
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

  const daftar = (data?.kegiatan ?? []).filter((k) => !cari || cocok(`${k.nama} ${k.singkatan ?? ''} ${k.mak ?? ''}`, cari));
  const kelompok = useMemo(() => {
    const m = new Map<string, KegiatanProgres[]>();
    for (const k of daftar) { const r = k.ro ?? ''; m.set(r, [...(m.get(r) ?? []), k]); }
    // "belum dikelompokkan" tampil paling atas supaya segera diberi RO
    return [...m.entries()].sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)));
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
              <span className={cx('rounded-lg px-2 py-0.5 font-mono text-xs font-bold', ro ? 'bg-brand-50 text-brand-700' : 'bg-amber-50 text-amber-700')}>{ro || 'Belum ada RO'}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-bold text-stone-800">{ro ? judulRo(namaRo.get(ro)?.uraian ?? 'Rincian Output') : 'Belum dikelompokkan — pilih RO pada kartu kegiatan'}</span>
                {ro && namaRo.get(ro)?.kegiatan && <span className="block truncate text-xs text-stone-400">{namaRo.get(ro)!.kegiatan}</span>}
              </span>
              <span className="hidden text-xs text-stone-400 sm:inline">{isi.length} kegiatan{subTotal ? ` · ${fmtPersen(persenTerkirim(subKat, subTotal))} terkirim` : ''}</span>
            </button>
            <AnimatePresence initial={false}>
              {!tertutup && (
                <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
                  <div className="grid gap-3 pb-2 md:grid-cols-2">
                    {isi.map((k, i) => <KartuKegiatan key={k.id} k={k} urut={i} bolehImpor={bolehImpor} impor={() => setImpor({ id: k.id, nama: k.nama })}
                      opsiRo={opsiRo} namaRo={namaRo} aturRo={(ro) => aturRo.mutate({ id: k.id, ro })} />)}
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

/** "PUBLIKASI/LAPORAN SURVEI SOSIAL EKONOMI NASIONAL" → "Survei Sosial Ekonomi Nasional" */
const judulRo = (u: string) => {
  const t = u.replace(/^publikasi\s*\/\s*laporan\s*/i, '').replace(/^dokumen\s*\/\s*laporan\s*/i, '').trim();
  return t === t.toUpperCase() ? t.toLowerCase().replace(/(^|[\s/(-])\S/g, (m) => m.toUpperCase()).replace(/\b(Dan|Di|Ke)\b/g, (m) => m.toLowerCase()) : t;
};

function KartuKegiatan({ k, urut, bolehImpor, impor, opsiRo, namaRo, aturRo }: {
  k: KegiatanProgres; urut: number; bolehImpor: boolean; impor: () => void;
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
