import { useEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertOctagon, Building2, Check, Copy, Link2, MessageCircle, ShieldCheck, DatabaseBackup, Download, FileText, Hash, History, KeyRound, ListChecks, Pencil, Plus, RotateCcw, Scale, Trash2, Upload, UserCog, Wallet, X, RefreshCw, Unplug,
} from 'lucide-react';
import { api, ApiError, kirimFile, queryClient, segarkan, unduhFile } from '../lib/api';
import type { Pengaturan, Pengguna } from '../lib/types';
import { useAksi, usePengaturan, useSaya, useStatusPok } from '../lib/hooks';
import { useUmpan } from '../components/umpan';
import { Pilihan } from '../components/pemilih';
import { AreaUnggah, Avatar, Jendela, KepalaHalaman, Kartu, Kolom, Kotak, Lencana, Masukan, MasukanRupiah, Memuat, Paginasi, Saklar, Tombol, TombolIkon, cx, pegas } from '../components/ui';
import { rupiah, tanggal } from '../lib/format';

const TAB = [
  { id: 'kantor', label: 'Kantor, PPK & bayar', ikon: Building2, admin: true },
  { id: 'nomor', label: 'Format nomor', ikon: Hash, admin: true },
  { id: 'batas', label: 'Batas honor (SBML)', ikon: Scale, admin: false },
  { id: 'daftar', label: 'Peran & satuan', ikon: ListChecks, admin: true },
  { id: 'template', label: 'Template dokumen', ikon: FileText, admin: false },
  { id: 'pengguna', label: 'Pengguna', ikon: UserCog, admin: true },
  { id: 'pok', label: 'Integrasi POK', ikon: Wallet, admin: true },
  { id: 'cadangan', label: 'Cadangan data', ikon: DatabaseBackup, admin: true },
  { id: 'reset', label: 'Reset data', ikon: AlertOctagon, admin: true },
  { id: 'keamanan', label: 'Keamanan', ikon: ShieldCheck, admin: true },
  { id: 'riwayat', label: 'Riwayat aktivitas', ikon: History, admin: false },
  { id: 'akun', label: 'Akun saya', ikon: KeyRound, admin: false },
] as const;

export function HalamanPengaturan() {
  const [param, setParam] = useSearchParams();
  const { data: saya } = useSaya();
  const admin = saya?.pengguna?.peran === 'admin';
  // Master yang masuk ke satker: akunnya dikelola dari konsol Master, jadi tab "Akun saya" disembunyikan
  const tabs = TAB.filter((t) => (admin || !t.admin) && !(saya?.pengguna?.master && t.id === 'akun'));
  const tab = tabs.find((t) => t.id === param.get('tab'))?.id ?? tabs[0].id;

  return (
    <div>
      <KepalaHalaman judul="Pengaturan" sub={admin ? 'Semua yang biasanya berubah dari waktu ke waktu bisa diatur di sini — tanpa mengubah kode.' : 'Beberapa pengaturan hanya bisa diubah oleh admin.'} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[230px_minmax(0,1fr)] lg:gap-6">
        <nav className="scroll-tipis -mx-4 flex gap-1 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:px-6 lg:mx-0 lg:flex-col lg:self-start lg:px-0 lg:pb-0 lg:sticky lg:top-8">
          {tabs.map((t) => (
            <button key={t.id} onClick={() => setParam({ tab: t.id }, { replace: true })}
              className={cx('relative flex shrink-0 items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-semibold transition-colors', tab === t.id ? 'text-brand-800' : 'text-stone-500 hover:bg-stone-100 hover:text-stone-800')}>
              {tab === t.id && <motion.span layoutId="tab-atur" transition={pegas} className="absolute inset-0 rounded-xl bg-white shadow-lembut" />}
              <t.ikon className="relative size-4" /><span className="relative">{t.label}</span>
            </button>
          ))}
        </nav>
        <AnimatePresence mode="wait">
          <motion.div key={tab} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -8 }} transition={{ duration: 0.18 }}>
            {tab === 'kantor' && <div className="space-y-5"><TabKantor /><PanelPembayaran /></div>}
            {tab === 'nomor' && <TabNomor />}
            {tab === 'batas' && <TabBatas admin={admin} />}
            {tab === 'daftar' && <TabDaftar />}
            {tab === 'template' && <TabTemplate admin={admin} />}
            {tab === 'pengguna' && <div className="space-y-5"><TabPengguna saya={saya?.pengguna?.id} /><PanelUndangan /><PanelKeamananAkses /></div>}
            {tab === 'pok' && <TabPok />}
            {tab === 'cadangan' && <TabCadangan />}
            {tab === 'reset' && <TabReset />}
            {tab === 'riwayat' && <TabRiwayat />}
            {tab === 'akun' && <div className="space-y-5"><TabAkun /><PanelSesiSaya /><Panel2Langkah /></div>}
            {tab === 'keamanan' && <TabKeamanan />}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}

function Panel({ judul, ket, children, kaki }: { judul: string; ket?: ReactNode; children: ReactNode; kaki?: ReactNode }) {
  return (
    <Kartu className="overflow-hidden">
      <div className="border-b border-stone-100 px-4 py-4 sm:px-6 sm:py-5"><h2 className="font-bold text-stone-900">{judul}</h2>{ket && <p className="mt-0.5 text-sm text-stone-500">{ket}</p>}</div>
      <div className="p-4 sm:p-6">{children}</div>
      {kaki && <div className="flex flex-wrap justify-end gap-2 border-t border-stone-100 bg-stone-50/60 px-4 py-3 sm:px-6 sm:py-4">{kaki}</div>}
    </Kartu>
  );
}

function useFormPengaturan() {
  const { data } = usePengaturan();
  const [f, setF] = useState<Partial<Pengaturan>>({});
  useEffect(() => { if (data) setF(data); }, [data]);
  const simpan = useAksi((v: Partial<Pengaturan>) => api.put('/pengaturan', v), { sukses: 'Pengaturan disimpan.' });
  return { data, f, setF, simpan };
}

function TabKantor() {
  const { data, f, setF, simpan } = useFormPengaturan();
  if (!data) return <Memuat />;
  const isi = (k: keyof Pengaturan) => ({ value: (f[k] as string) ?? '', onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) });
  return (
    <Panel judul="Kantor & Pejabat Pembuat Komitmen" ket="Data ini otomatis dipakai di SPK & BAST. Ganti di sini bila PPK berganti — tidak perlu mengedit template."
      kaki={<Tombol memuat={simpan.isPending} onClick={() => simpan.mutate(f)}>Simpan perubahan</Tombol>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Kolom label="Nama kantor" petunjuk="${nama_kantor}"><Masukan {...isi('nama_kantor')} /></Kolom>
        <Kolom label="Wilayah" petunjuk="${wilayah}"><Masukan {...isi('wilayah')} /></Kolom>
        <Kolom label="Alamat kantor" className="sm:col-span-2" petunjuk="${alamat_kantor}"><Masukan {...isi('alamat_kantor')} /></Kolom>
        <Kolom label="Nama PPK (beserta gelar)" petunjuk="${ppk_nama}"><Masukan {...isi('ppk_nama')} /></Kolom>
        <Kolom label="NIP PPK" petunjuk="${ppk_nip}"><Masukan {...isi('ppk_nip')} /></Kolom>
        <Kolom label="Jabatan" petunjuk="${ppk_jabatan}"><Masukan {...isi('ppk_jabatan')} /></Kolom>
      </div>
    </Panel>
  );
}

function PanelPembayaran() {
  const { data, f, setF, simpan } = useFormPengaturan();
  if (!data) return null;
  return (
    <Panel judul="Bulan pembayaran honor" ket="Bulan pembayaran setiap kegiatan diisi otomatis dari bulan kegiatan (tanggal selesai) ditambah jeda ini. Tetap bisa diubah per kegiatan."
      kaki={<Tombol memuat={simpan.isPending} onClick={() => simpan.mutate({ jeda_pembayaran: f.jeda_pembayaran })}>Simpan</Tombol>}>
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm text-stone-600">Honor dibayar</span>
        <Pilihan nilai={String(f.jeda_pembayaran ?? 1)} ubah={(v) => setF({ ...f, jeda_pembayaran: Number(v) })} className="w-64"
          opsi={[{ nilai: '0', label: 'pada bulan yang sama' }, { nilai: '1', label: '1 bulan setelah kegiatan (n+1)' }, { nilai: '2', label: '2 bulan setelah kegiatan' }, { nilai: '3', label: '3 bulan setelah kegiatan' }]} />
        <span className="text-xs text-stone-400">Berlaku untuk kegiatan yang dibuat setelahnya.</span>
      </div>
    </Panel>
  );
}

function TabNomor() {
  const { data, f, setF, simpan } = useFormPengaturan();
  if (!data) return <Memuat />;
  const contoh = (fmt = '') => fmt.replaceAll('{urut}', '7').replaceAll('{urut3}', '007').replaceAll('{bulan}', '3').replaceAll('{bulan2}', '03').replaceAll('{romawi}', 'III').replaceAll('{tahun}', '2026');
  const Token = ({ t, k }: { t: string; k: 'format_nomor_spk' | 'format_nomor_bast' }) => (
    <button type="button" onClick={() => setF({ ...f, [k]: (f[k] ?? '') + t })} className="rounded-lg bg-stone-100 px-2 py-1 font-mono text-xs font-semibold text-stone-600 hover:bg-brand-100 hover:text-brand-800">{t}</button>
  );
  return (
    <Panel judul="Format nomor surat" ket="Nomor urut diberikan per mitra per bulan, dan tidak berubah walaupun dokumen dibuat ulang."
      kaki={<Tombol memuat={simpan.isPending} onClick={() => simpan.mutate(f)}>Simpan</Tombol>}>
      <div className="space-y-6">
        {(['format_nomor_spk', 'format_nomor_bast'] as const).map((k) => (
          <div key={k}>
            <Kolom label={k === 'format_nomor_spk' ? 'Nomor SPK' : 'Nomor BAST'}><Masukan className="font-mono" value={f[k] ?? ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Kolom>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {['{urut}', '{urut3}', '{bulan}', '{bulan2}', '{romawi}', '{tahun}'].map((t) => <Token key={t} t={t} k={k} />)}
              <span className="ml-auto text-sm text-stone-500">Contoh: <motion.b key={f[k]} initial={{ opacity: 0.3 }} animate={{ opacity: 1 }} className="font-mono text-stone-800">{contoh(f[k])}</motion.b></span>
            </div>
          </div>
        ))}
        <p className="rounded-xl bg-stone-50 p-3 text-xs text-stone-500">{'{urut}'} = nomor urut · {'{urut3}'} = 007 · {'{bulan}'} = 3 · {'{bulan2}'} = 03 · {'{romawi}'} = III · {'{tahun}'} = 2026</p>
      </div>
    </Panel>
  );
}

function TabBatas({ admin }: { admin: boolean }) {
  const { data: daftar } = useQuery({ queryKey: ['sbml'], queryFn: () => api.get<{ tahun: number; peran: string; nominal: number }[]>('/sbml') });
  const { data: atur } = usePengaturan();
  const tahunIni = new Date().getFullYear();
  const [tahun, setTahun] = useState(tahunIni);
  const [nilai, setNilai] = useState<Record<string, number>>({});
  const [ambang, setAmbang] = useState(80);
  useEffect(() => {
    if (!daftar) return;
    setNilai(Object.fromEntries(daftar.filter((d) => d.tahun === tahun).map((d) => [d.peran, d.nominal])));
  }, [daftar, tahun]);
  useEffect(() => { if (atur) setAmbang(atur.ambang_sbml); }, [atur]);
  const simpan = useAksi(() => api.put('/sbml', { tahun, nilai }), { sukses: `SBML ${tahun} disimpan.` });
  const { konfirmasi, beritahu } = useUmpan();
  const tersimpanTahun = (t: number) => (daftar ?? []).filter((d) => d.tahun === t);
  /** Hapus SBML satu tahun — dengan popup persetujuan dan tombol Urungkan */
  const hapusTahun = async (t: number) => {
    const lama = tersimpanTahun(t);
    if (!lama.length) return;
    const ok = await konfirmasi({
      judul: `Hapus SBML ${t}?`,
      pesan: (
        <div className="space-y-2">
          <p>SBML berikut akan dihapus. Selama belum diisi lagi, aplikasi <b>tidak memberi peringatan SBML</b> untuk kegiatan tahun {t}.</p>
          <ul className="rounded-xl bg-rose-50 p-3 text-rose-800">{lama.map((d) => <li key={d.peran} className="flex justify-between"><span>{d.peran}</span><b className="angka">{rupiah(d.nominal)}</b></li>)}</ul>
        </div>
      ),
      tombol: `Hapus SBML ${t}`, bahaya: true,
    });
    if (!ok) return;
    try {
      await api.del(`/sbml/${t}`);
      segarkan();
      if (t === tahun) setNilai({});
      beritahu('sukses', `SBML ${t} dihapus. Silakan isi ulang bila perlu.`, {
        urungkan: async () => { await api.put('/sbml', { tahun: t, nilai: Object.fromEntries(lama.map((d) => [d.peran, d.nominal])) }); segarkan(); },
      });
    } catch (e) { beritahu('galat', (e as Error).message); }
  };
  const simpanAmbang = useAksi(() => api.put('/pengaturan', { ambang_sbml: ambang }), { sukses: 'Ambang peringatan disimpan.' });
  const peran = [...new Set([...(atur?.daftar_peran ?? []), ...(daftar ?? []).filter((d) => d.tahun === tahun).map((d) => d.peran)])];
  const tahunAda = [...new Set([tahunIni, tahunIni + 1, ...(daftar ?? []).map((d) => d.tahun)])].sort((a, b) => b - a);
  const perTahun = tahunAda.map((t) => ({ t, isi: (daftar ?? []).filter((d) => d.tahun === t) })).filter((x) => x.isi.length);

  return (
    <div className="space-y-5">
      <Panel judul="SBML honor mitra per bulan, per peran"
        ket={<>Batas honor <b>berbeda untuk setiap peran</b> dan dicek <b>per bulan kegiatan</b>: honor seorang mitra untuk satu peran di satu bulan (dari semua kegiatan) dibandingkan dengan SBML peran tersebut. Penugasan tetap bisa disimpan setelah peringatan dikonfirmasi.</>}
        kaki={admin ? <>
          {tersimpanTahun(tahun).length > 0 && <Tombol varian="hantu" className="mr-auto text-rose-600 hover:bg-rose-50 hover:text-rose-700" ikon={<Trash2 className="size-4" />} onClick={() => hapusTahun(tahun)}>Hapus SBML {tahun}</Tombol>}
          <Tombol varian="kedua" ikon={<RotateCcw className="size-4" />} onClick={() => setNilai(Object.fromEntries(tersimpanTahun(tahun).map((d) => [d.peran, d.nominal])))}>Kembalikan isian</Tombol>
          <Tombol memuat={simpan.isPending} onClick={() => simpan.mutate(undefined)}>Simpan SBML {tahun}</Tombol>
        </> : undefined}>
        <div className="mb-5 flex flex-wrap items-center gap-3">
          <span className="text-sm font-semibold text-stone-600">Tahun</span>
          <Pilihan nilai={String(tahun)} ubah={(v) => setTahun(Number(v))} opsi={tahunAda.map(String)} className="w-36" />
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {peran.map((p) => (
            <Kolom key={p} label={`SBML ${p}`} petunjuk="per mitra per bulan · kosongkan bila tidak dibatasi">
              <MasukanRupiah nilai={nilai[p]} ubah={(n) => setNilai({ ...nilai, [p]: n })} disabled={!admin} placeholder="belum diatur" />
            </Kolom>
          ))}
        </div>
        <p className="mt-4 text-xs text-stone-400">Daftar peran mengikuti <b>Pengaturan → Peran &amp; satuan</b>.</p>
      </Panel>

      <Panel judul="Ambang peringatan dini" ket="Saat memilih petugas, aplikasi menampilkan popup bila honor mitra sudah mencapai persentase ini dari SBML perannya."
        kaki={admin ? <Tombol memuat={simpanAmbang.isPending} onClick={() => simpanAmbang.mutate(undefined)}>Simpan ambang</Tombol> : undefined}>
        <div className="flex items-center gap-4">
          <input type="range" min={50} max={100} step={5} value={ambang} disabled={!admin} onChange={(e) => setAmbang(Number(e.target.value))} className="w-64 accent-brand-600" />
          <span className="text-2xl font-extrabold text-stone-900">{ambang}%</span>
          <span className="text-sm text-stone-500">mis. SBML Rp3.000.000 → peringatan mulai {rupiah((3000000 * ambang) / 100)}</span>
        </div>
      </Panel>

      {perTahun.length > 0 && (
        <Panel judul="Ringkasan SBML tersimpan">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs font-bold uppercase tracking-wide text-stone-400"><th className="pb-2">Tahun</th>{peran.map((p) => <th key={p} className="pb-2 text-right">{p}</th>)}{admin && <th className="pb-2 text-right">Aksi</th>}</tr></thead>
              <tbody className="divide-y divide-stone-100">
                {perTahun.map(({ t, isi }) => (
                  <tr key={t} className="cursor-pointer hover:bg-stone-50" onClick={() => setTahun(t)}>
                    <td className="py-2.5 font-bold text-stone-800">{t}</td>
                    {peran.map((p) => { const v = isi.find((x) => x.peran === p)?.nominal; return <td key={p} className="angka py-2.5 text-right text-stone-700">{v ? rupiah(v) : <span className="text-stone-300">—</span>}</td>; })}
                    {admin && (
                      <td className="py-1.5 text-right" onClick={(e) => e.stopPropagation()}>
                        <span className="inline-flex">
                          <TombolIkon label={`Ubah SBML ${t}`} onClick={() => { setTahun(t); window.scrollTo({ top: 0, behavior: 'smooth' }); }}><Pencil className="size-4" /></TombolIkon>
                          <TombolIkon label={`Hapus SBML ${t}`} onClick={() => hapusTahun(t)} className="hover:bg-rose-50 hover:text-rose-600"><Trash2 className="size-4" /></TombolIkon>
                        </span>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </div>
  );
}

function EditorDaftar({ label, nilai, ubah }: { label: string; nilai: string[]; ubah: (v: string[]) => void }) {
  const [baru, setBaru] = useState('');
  const tambah = () => { const v = baru.trim(); if (v && !nilai.includes(v)) ubah([...nilai, v]); setBaru(''); };
  return (
    <div>
      <div className="mb-2 text-[13px] font-semibold text-stone-600">{label}</div>
      <div className="flex flex-wrap gap-2 rounded-2xl border border-stone-200 p-3">
        <AnimatePresence>
          {nilai.map((n) => (
            <motion.span key={n} layout initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.5, opacity: 0 }}
              className="inline-flex items-center gap-1 rounded-xl bg-brand-50 py-1 pl-3 pr-1 text-sm font-semibold text-brand-800">
              {n}<button onClick={() => ubah(nilai.filter((x) => x !== n))} className="rounded-lg p-1 hover:bg-brand-100"><X className="size-3.5" /></button>
            </motion.span>
          ))}
        </AnimatePresence>
        <input value={baru} onChange={(e) => setBaru(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); tambah(); } }} onBlur={tambah}
          placeholder="+ tambah, tekan Enter" className="min-w-40 flex-1 bg-transparent px-2 text-sm outline-none" />
      </div>
    </div>
  );
}

function TabDaftar() {
  const { data, f, setF, simpan } = useFormPengaturan();
  if (!data) return <Memuat />;
  return (
    <Panel judul="Pilihan peran, satuan, dan jenis kegiatan" ket="Muncul sebagai pilihan saat mengisi kegiatan dan penugasan."
      kaki={<Tombol memuat={simpan.isPending} onClick={() => simpan.mutate(f)}>Simpan</Tombol>}>
      <div className="space-y-5">
        <EditorDaftar label="Peran petugas" nilai={f.daftar_peran ?? []} ubah={(v) => setF({ ...f, daftar_peran: v })} />
        <EditorDaftar label="Satuan beban kerja" nilai={f.daftar_satuan ?? []} ubah={(v) => setF({ ...f, daftar_satuan: v })} />
        <EditorDaftar label="Jenis kegiatan" nilai={f.daftar_jenis ?? []} ubah={(v) => setF({ ...f, daftar_jenis: v })} />
      </div>
    </Panel>
  );
}

type InfoTemplate = { penanda: Record<'umum' | 'spk' | 'bast', Record<string, string>>; status: Record<'spk' | 'bast', { khusus: boolean; diubah?: string }> };
function TabTemplate({ admin }: { admin: boolean }) {
  const { data } = useQuery({ queryKey: ['template'], queryFn: () => api.get<InfoTemplate>('/template') });
  const [unggah, setUnggah] = useState<'spk' | 'bast' | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [lihat, setLihat] = useState<'spk' | 'bast'>('spk');
  const { beritahu, konfirmasi } = useUmpan();
  const kirim = useAksi((v: { j: string; f: File }) => kirimFile(`/template/${v.j}`, v.f), { sukses: 'Template baru dipasang dan sudah diuji.', setelah: () => { setUnggah(null); setFile(null); } });
  const reset = async (j: string) => {
    if (!(await konfirmasi({ judul: `Kembalikan template ${j.toUpperCase()} bawaan?`, pesan: 'Template yang Anda unggah akan diganti dengan template bawaan aplikasi.', tombol: 'Kembalikan' }))) return;
    await api.del(`/template/${j}`); segarkan(); beritahu('sukses', 'Template bawaan dipakai kembali.');
  };
  if (!data) return <Memuat />;
  return (
    <div className="space-y-5">
      <Panel judul="Template dokumen Word" ket="Isi surat diambil dari file Word. Ubah kalimat, tata letak, atau kop surat langsung di Microsoft Word, lalu unggah kembali.">
        <ol className="mb-6 grid gap-3 text-sm sm:grid-cols-3">
          {['Unduh template yang sedang dipakai', 'Edit di Microsoft Word. Biarkan penanda seperti ${nama_mitra} tetap utuh', 'Unggah kembali — aplikasi menguji template sebelum dipakai'].map((t, i) => (
            <li key={i} className="flex gap-3 rounded-2xl bg-stone-50 p-3"><span className="grid size-6 shrink-0 place-items-center rounded-full bg-brand-600 text-xs font-bold text-white">{i + 1}</span><span className="text-stone-600">{t}</span></li>
          ))}
        </ol>
        <div className="grid gap-4 md:grid-cols-2">
          {(['spk', 'bast'] as const).map((j) => (
            <div key={j} className="rounded-2xl border border-stone-200 p-4">
              <div className="mb-3 flex items-center justify-between">
                <span className="text-lg font-extrabold text-stone-900">{j.toUpperCase()}</span>
                {data.status[j].khusus ? <Lencana warna="brand">Template unggahan · {tanggal(data.status[j].diubah)}</Lencana> : <Lencana>Template bawaan</Lencana>}
              </div>
              <div className="flex flex-wrap gap-2">
                <Tombol kecil varian="kedua" ikon={<Download className="size-3.5" />} onClick={() => unduhFile(`/template/${j}`).catch((e) => beritahu('galat', e.message))}>Unduh</Tombol>
                {admin && <Tombol kecil varian="lembut" ikon={<Upload className="size-3.5" />} onClick={() => setUnggah(j)}>Unggah baru</Tombol>}
                {admin && data.status[j].khusus && <Tombol kecil varian="hantu" ikon={<RotateCcw className="size-3.5" />} onClick={() => reset(j)}>Bawaan</Tombol>}
              </div>
            </div>
          ))}
        </div>
      </Panel>
      <Panel judul="Daftar penanda" ket="Klik untuk menyalin, lalu tempel di dokumen Word. Penanda diawali $ dan diapit kurung kurawal.">
        <div className="mb-4 inline-flex gap-1 rounded-xl bg-stone-100 p-1">
          {(['spk', 'bast'] as const).map((j) => <button key={j} onClick={() => setLihat(j)} className={cx('rounded-lg px-4 py-1.5 text-sm font-bold', lihat === j ? 'bg-white shadow-sm' : 'text-stone-500')}>{j.toUpperCase()}</button>)}
        </div>
        <div className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
          {Object.entries({ ...data.penanda[lihat], ...data.penanda.umum }).map(([k, v]) => {
            const teks = k.includes('…') ? k.split(' … ').map((x) => '${' + x + '}').join(' … ') : '${' + k + '}';
            return (
              <button key={k} onClick={() => { navigator.clipboard?.writeText(teks); beritahu('info', <>Disalin: <code>{teks}</code></>); }}
                className="group flex items-center justify-between gap-3 rounded-xl px-3 py-2 text-left hover:bg-stone-50">
                <span className="min-w-0"><code className="text-[13px] font-semibold text-brand-700">{teks}</code><span className="block truncate text-xs text-stone-400">{v}</span></span>
                <Copy className="size-3.5 shrink-0 text-stone-300 group-hover:text-brand-600" />
              </button>
            );
          })}
        </div>
      </Panel>
      <Jendela buka={!!unggah} tutup={() => { setUnggah(null); setFile(null); }} judul={`Unggah template ${unggah?.toUpperCase()}`}
        kaki={<><Tombol varian="kedua" onClick={() => setUnggah(null)}>Batal</Tombol><Tombol disabled={!file} memuat={kirim.isPending} onClick={() => file && unggah && kirim.mutate({ j: unggah, f: file })}>Uji & pasang</Tombol></>}>
        <AreaUnggah terima=".docx" file={file} pilih={setFile} teks="Pilih file Word (.docx)" />
        <p className="mt-3 text-xs text-stone-400">Jika ada penanda yang rusak (mis. kurung kurawal terhapus), aplikasi akan menolak dan menjelaskan letak kesalahannya — template lama tetap dipakai.</p>
      </Jendela>
    </div>
  );
}

const OPSI_PERAN = [
  { nilai: 'operator', label: 'Operator — mengelola mitra, kegiatan, honor, dokumen' },
  { nilai: 'pengamat', label: 'Pengamat — hanya melihat, tanpa data pribadi & ekspor' },
  { nilai: 'admin', label: 'Admin — semua akses termasuk pengaturan' },
];

function TabPengguna({ saya }: { saya?: number }) {
  const { data } = useQuery({ queryKey: ['pengguna'], queryFn: () => api.get<Pengguna[]>('/pengguna') });
  const [form, setForm] = useState<(Partial<Pengguna> & { sandi?: string; matikan_2fa?: boolean }) | null>(null);
  const { konfirmasi } = useUmpan();
  const simpan = useAksi((v: Partial<Pengguna> & { sandi?: string; matikan_2fa?: boolean }) => (v.id ? api.put(`/pengguna/${v.id}`, v) : api.post('/pengguna', v)), { sukses: 'Pengguna disimpan.', setelah: () => setForm(null) });
  const hapus = useAksi((u: Pengguna) => api.del(`/pengguna/${u.id}`), { sukses: 'Pengguna dihapus.' });
  const setujui = useAksi((u: Pengguna) => api.post(`/pengguna/${u.id}/setujui`), { sukses: (_, u) => `${u.nama} kini dapat masuk ke aplikasi.` });
  return (
    <Panel judul="Pengguna aplikasi" ket={<><b>Admin</b> dapat mengubah semua pengaturan. <b>Operator</b> dapat mengelola mitra, kegiatan, honor, dan dokumen. <b>Pengamat</b> hanya bisa melihat. Cara termudah menambah pengguna: buat <b>tautan undangan</b> di bawah lalu kirim lewat WhatsApp.</>}>
      <div className="mb-4 flex justify-end"><Tombol kecil ikon={<Plus className="size-4" />} onClick={() => setForm({ peran: 'operator' })}>Tambah pengguna</Tombol></div>
      <ul className="divide-y divide-stone-100">
        {data?.map((u) => (
          <li key={u.id} className="flex items-center gap-3 py-3">
            <Avatar nama={u.nama} />
            <div className="min-w-0 flex-1"><div className="font-semibold text-stone-800">{u.nama} {u.id === saya && <span className="text-xs text-stone-400">(Anda)</span>}</div><div className="text-xs text-stone-400">@{u.username}</div></div>
            {u.status === 'menunggu' ? <>
              <Lencana warna="kuning" titik>Menunggu persetujuan</Lencana>
              <Tombol kecil onClick={() => setujui.mutate(u)}>Setujui</Tombol>
              <Tombol kecil varian="hantu" onClick={async () => (await konfirmasi({ judul: `Tolak pendaftaran ${u.nama}?`, pesan: 'Akun pendaftar akan dihapus.', bahaya: true, tombol: 'Tolak' })) && hapus.mutate(u)}>Tolak</Tombol>
            </> : <>
              {!!u.totp_aktif && <Lencana warna="hijau">2 langkah</Lencana>}
              {!!u.perlu_sandi && <Lencana warna="kuning" titik>perlu kata sandi</Lencana>}
              {u.peran === 'operator' && !u.boleh_ekspor && <Lencana>tanpa ekspor</Lencana>}
              <Lencana warna={u.peran === 'admin' ? 'brand' : 'abu'}>{u.peran}</Lencana>
              <TombolIkon label="Ubah" onClick={() => setForm(u)}><Pencil className="size-4" /></TombolIkon>
              {u.id !== saya && <TombolIkon label="Hapus" onClick={async () => (await konfirmasi({ judul: `Hapus ${u.nama}?`, bahaya: true, tombol: 'Hapus' })) && hapus.mutate(u)}><Trash2 className="size-4" /></TombolIkon>}
            </>}
          </li>
        ))}
      </ul>
      <Jendela buka={!!form} tutup={() => setForm(null)} judul={form?.id ? 'Ubah pengguna' : 'Tambah pengguna'}
        kaki={<><Tombol varian="kedua" onClick={() => setForm(null)}>Batal</Tombol><Tombol memuat={simpan.isPending} onClick={() => form && simpan.mutate(form)}>Simpan</Tombol></>}>
        {form && (
          <div className="space-y-4">
            <Kolom label="Nama" wajib><Masukan value={form.nama ?? ''} onChange={(e) => setForm({ ...form, nama: e.target.value })} /></Kolom>
            <Kolom label="Username" wajib><Masukan disabled={!!form.id} value={form.username ?? ''} onChange={(e) => setForm({ ...form, username: e.target.value })} /></Kolom>
            <Kolom label="Peran"><Pilihan nilai={form.peran ?? 'operator'} ubah={(v) => setForm({ ...form, peran: v as Pengguna['peran'] })} opsi={OPSI_PERAN} /></Kolom>
            <Kolom label={form.id ? 'Kata sandi baru' : 'Kata sandi'} wajib={!form.id} petunjuk={`${form.id ? 'Kosongkan jika tidak diganti. ' : ''}Minimal ${form.peran === 'admin' ? 10 : 6} karakter, bukan kata umum.`}><Masukan type="text" value={form.sandi ?? ''} onChange={(e) => setForm({ ...form, sandi: e.target.value })} /></Kolom>
            {form.peran === 'operator' && <Kotak aktif={form.boleh_ekspor !== 0} ubah={(v) => setForm({ ...form, boleh_ekspor: v ? 1 : 0 })} label={<span className="text-sm">Boleh mengekspor Excel & membuat SPK/BAST</span>} />}
            {!!form.totp_aktif && <Kotak aktif={!!form.matikan_2fa} ubah={(v) => setForm({ ...form, matikan_2fa: v })} label={<span className="text-sm">Reset verifikasi 2 langkah (bila HP pengguna hilang/ganti)</span>} />}
          </div>
        )}
      </Jendela>
    </Panel>
  );
}

/* ---------------------------- Undangan pendaftaran ---------------------------- */
type Undangan = { id: number; peran: string; untuk: string | null; username: string | null; dibuat_oleh: string; dibuat: string; kedaluwarsa: string };

function PanelUndangan() {
  const { data } = useQuery({ queryKey: ['undangan'], queryFn: () => api.get<Undangan[]>('/undangan') });
  const [buka, setBuka] = useState(false);
  const [isian, setIsian] = useState({ untuk: '', username: '', peran: 'operator' });
  const [tautan, setTautan] = useState('');
  const [tersalin, setTersalin] = useState(false);
  const { beritahu, konfirmasi } = useUmpan();
  const buat = useAksi(() => api.post<{ token: string }>('/undangan', isian), {
    setelah: (r) => setTautan(`${window.location.origin}/?undangan=${r.token}`),
  });
  const batalkan = useAksi((u: Undangan) => api.del(`/undangan/${u.id}`), { sukses: 'Undangan dibatalkan.' });
  const batalSemua = useAksi(() => api.del<{ jumlah: number }>('/undangan'), { sukses: (r) => `${r.jumlah} undangan dibatalkan.` });
  const [massal, setMassal] = useState(false);
  const tutup = () => { setBuka(false); setTautan(''); setTersalin(false); setIsian({ untuk: '', username: '', peran: 'operator' }); };
  const salin = async () => {
    try { await navigator.clipboard.writeText(tautan); setTersalin(true); beritahu('sukses', 'Tautan disalin.'); }
    catch { beritahu('galat', 'Tidak bisa menyalin otomatis. Tekan lama pada tautan lalu pilih Salin.'); }
  };
  const pesanWa = `Halo${isian.untuk ? ' ' + isian.untuk : ''}, berikut tautan untuk membuat akun Seemitra Lite (berlaku 72 jam, hanya bisa dipakai sekali):\n${tautan}`;
  const sisa = (k: string) => {
    const jam = Math.max(0, Math.round((new Date(k.replace(' ', 'T')).getTime() - Date.now()) / 3600e3));
    return jam >= 24 ? `${Math.floor(jam / 24)} hari ${jam % 24} jam` : `${jam} jam`;
  };
  return (
    <Panel judul="Undang pengguna baru" ket="Buat tautan undangan, lalu kirim ke orang yang ingin ditambahkan. Ia membuat username & kata sandinya sendiri, dan akunnya langsung aktif. Tautan hanya bisa dipakai sekali dan berlaku 72 jam."
      kaki={<>
        {(data?.length ?? 0) > 1 && <Tombol varian="hantu" onClick={async () => (await konfirmasi({ judul: `Batalkan ${data!.length} undangan?`, pesan: 'Semua tautan yang belum dipakai tidak bisa dipakai lagi.', tombol: 'Batalkan semua', bahaya: true })) && batalSemua.mutate(undefined)}>Batalkan semua</Tombol>}
        <Tombol varian="kedua" ikon={<Upload className="size-4" />} onClick={() => setMassal(true)}>Undang banyak (Excel)</Tombol>
        <Tombol ikon={<Link2 className="size-4" />} onClick={() => setBuka(true)}>Buat tautan undangan</Tombol>
      </>}>
      {!data?.length ? <p className="text-sm text-stone-400">Tidak ada undangan yang masih berlaku.</p> : (
        <ul className="divide-y divide-stone-100">
          {data.map((u) => (
            <li key={u.id} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
              <Link2 className="size-4 text-brand-600" />
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-stone-800">{u.untuk || 'Tanpa nama'} {u.username && <span className="font-mono text-xs font-normal text-stone-500">({u.username})</span>} <Lencana warna={u.peran === 'admin' ? 'brand' : 'abu'}>{u.peran}</Lencana></div>
                <div className="text-xs text-stone-400">dibuat {u.dibuat_oleh} · berlaku {sisa(u.kedaluwarsa)} lagi</div>
              </div>
              <Tombol kecil varian="hantu" onClick={async () => (await konfirmasi({ judul: 'Batalkan undangan ini?', pesan: 'Tautan tidak bisa dipakai lagi.', tombol: 'Batalkan', bahaya: true })) && batalkan.mutate(u)}>Batalkan</Tombol>
            </li>
          ))}
        </ul>
      )}
      <JendelaUndanganMassal buka={massal} tutup={() => setMassal(false)} />
      <Jendela buka={buka} tutup={tutup} judul={tautan ? 'Tautan undangan siap' : 'Buat tautan undangan'}
        kaki={tautan ? <Tombol onClick={tutup}>Selesai</Tombol> : <><Tombol varian="kedua" onClick={tutup}>Batal</Tombol><Tombol memuat={buat.isPending} onClick={() => buat.mutate(undefined)}>Buat tautan</Tombol></>}>
        {tautan ? (
          <div className="space-y-4">
            <p className="text-sm text-stone-600">Kirim tautan ini ke <b>{isian.untuk || 'pengguna baru'}</b>. Tautan hanya ditampilkan <b>sekali ini</b>, jadi salin atau kirim sekarang.</p>
            <div className="break-all rounded-xl bg-stone-50 p-3 font-mono text-xs text-stone-700">{tautan}</div>
            <div className="flex flex-wrap gap-2">
              <Tombol varian="kedua" ikon={tersalin ? <Check className="size-4" /> : <Copy className="size-4" />} onClick={salin}>{tersalin ? 'Tersalin' : 'Salin tautan'}</Tombol>
              <a href={`https://wa.me/?text=${encodeURIComponent(pesanWa)}`} target="_blank" rel="noreferrer"><Tombol ikon={<MessageCircle className="size-4" />}>Kirim lewat WhatsApp</Tombol></a>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <Kolom label="Untuk siapa?" petunjuk="Opsional — nama ini otomatis terisi di formulir pendaftaran."><Masukan value={isian.untuk} onChange={(e) => setIsian({ ...isian, untuk: e.target.value })} placeholder="mis. Siti Harahap" /></Kolom>
            <Kolom label="Username" petunjuk="Opsional — bila diisi, penerima wajib memakai username ini untuk masuk."><Masukan value={isian.username} onChange={(e) => setIsian({ ...isian, username: e.target.value.replace(/\s/g, '') })} placeholder="mis. siti.harahap" className="font-mono" /></Kolom>
            <Kolom label="Peran"><Pilihan nilai={isian.peran} ubah={(v) => setIsian({ ...isian, peran: v })} opsi={OPSI_PERAN} /></Kolom>
          </div>
        )}
      </Jendela>
    </Panel>
  );
}

type HasilMassal = { jumlah: number; kedaluwarsa: string; unduhan: string; daftar: { nama: string; username: string; peran: string; no_wa: string | null; token: string }[] };
type KolomUndangan = 'nama' | 'username' | 'peran' | 'no_wa';
type BarisPratinjau = { id: number; nama: string; username: string; peran: string; no_wa: string; masalah: Partial<Record<KolomUndangan, string>> };
const POLA_USERNAME = /^[A-Za-z0-9._-]{3,30}$/;
let nomorBaris = 0;

/** Pemeriksaan cepat di browser (tanpa server): isian kosong, format username, username ganda. */
function periksaKlien(daftar: BarisPratinjau[]) {
  const hitung = new Map<string, number>();
  for (const b of daftar) if (b.username) hitung.set(b.username.toLowerCase(), (hitung.get(b.username.toLowerCase()) ?? 0) + 1);
  return new Map(daftar.map((b) => {
    const m: Partial<Record<KolomUndangan, string>> = {};
    if (!b.nama.trim()) m.nama = 'Nama wajib diisi.';
    if (!b.username.trim()) m.username = 'Username wajib diisi.';
    else if (!POLA_USERNAME.test(b.username.trim())) m.username = '3–30 karakter: huruf, angka, titik, _ atau - (tanpa spasi).';
    else if ((hitung.get(b.username.trim().toLowerCase()) ?? 0) > 1) m.username = 'Username ganda di daftar ini.';
    return [b.id, m];
  }));
}

/** Undangan massal: unggah daftar pegawai → pratinjau yang bisa diedit → tautan untuk setiap orang. */
function JendelaUndanganMassal({ buka, tutup }: { buka: boolean; tutup: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [daftar, setDaftar] = useState<BarisPratinjau[] | null>(null);
  const [hasil, setHasil] = useState<HasilMassal | null>(null);
  const [sudahUnduh, setSudahUnduh] = useState(false);
  const [halaman, setHalaman] = useState(1);
  const [cari, setCari] = useState('');
  const [hanyaMasalah, setHanyaMasalah] = useState(false);
  const [memeriksa, setMemeriksa] = useState(false);
  const [versi, setVersi] = useState(0);
  const { beritahu, konfirmasi } = useUmpan();
  useEffect(() => { if (buka) { setFile(null); setDaftar(null); setHasil(null); setSudahUnduh(false); setHalaman(1); setCari(''); setHanyaMasalah(false); } }, [buka]);
  const keBaris = (rows: Omit<BarisPratinjau, 'id'>[]) => rows.map((r) => ({ ...r, no_wa: r.no_wa ?? '', id: ++nomorBaris }));

  const pratinjau = useAksi(() => kirimFile<{ baris: Omit<BarisPratinjau, 'id'>[] }>('/undangan/massal/pratinjau', file!), {
    setelah: (r) => { setDaftar(keBaris(r.baris)); setHalaman(1); },
  });
  // pemeriksaan ke server (username sudah dipakai, dsb.) dijalankan 0,8 detik setelah berhenti mengedit
  useEffect(() => {
    if (!daftar || !versi) return;
    const t = setTimeout(async () => {
      setMemeriksa(true);
      try {
        const r = await api.post<{ baris: { masalah: BarisPratinjau['masalah'] }[] }>('/undangan/massal/periksa', { baris: daftar });
        setDaftar((d) => d && d.length === r.baris.length ? d.map((b, i) => ({ ...b, masalah: r.baris[i].masalah })) : d);
      } catch { /* abaikan; diperiksa lagi saat dikirim */ } finally { setMemeriksa(false); }
    }, 800);
    return () => clearTimeout(t);
  }, [versi]); // eslint-disable-line react-hooks/exhaustive-deps

  const ubahBaris = (id: number, k: KolomUndangan, v: string) => { setDaftar((d) => d!.map((b) => (b.id === id ? { ...b, [k]: v, masalah: { ...b.masalah, [k]: undefined } } : b))); setVersi((x) => x + 1); };
  const hapusBaris = (id: number) => { setDaftar((d) => d!.filter((b) => b.id !== id)); setVersi((x) => x + 1); };
  const tambahBaris = () => { setDaftar((d) => [...(d ?? []), { id: ++nomorBaris, nama: '', username: '', peran: 'operator', no_wa: '', masalah: {} }]); setCari(''); setHanyaMasalah(false); setHalaman(Math.ceil(((daftar?.length ?? 0) + 1) / PER)); };

  const klien = daftar ? periksaKlien(daftar) : new Map();
  const masalahDari = (b: BarisPratinjau) => ({ ...b.masalah, ...Object.fromEntries(Object.entries(klien.get(b.id) ?? {}).filter(([, v]) => v)) }) as BarisPratinjau['masalah'];
  const jumlahMasalah = (daftar ?? []).filter((b) => Object.values(masalahDari(b)).some(Boolean)).length;

  const kirim = useAksi(() => api.post<HasilMassal>('/undangan/massal', { alamat: window.location.origin, baris: daftar!.map(({ nama, username, peran, no_wa }) => ({ nama, username, peran, no_wa })) }), {
    setelah: (r) => { setHasil(r); segarkan(); },
    gagal: (e) => {
      const rows = (e as ApiError).data?.baris as { masalah: BarisPratinjau['masalah'] }[] | undefined;
      if (rows && daftar && rows.length === daftar.length) { setDaftar(daftar.map((b, i) => ({ ...b, masalah: rows[i].masalah }))); setHanyaMasalah(true); setHalaman(1); }
    },
  });

  const tautanDari = (t: string) => `${window.location.origin}/?undangan=${t}`;
  const pesanWa = (nama: string, username: string, t: string) => `Halo ${nama}, berikut tautan untuk membuat akun Seemitra Lite dengan username *${username}* (berlaku 72 jam, hanya bisa dipakai sekali):\n${tautanDari(t)}`;
  const unduhDaftar = () => {
    if (!hasil) return;
    const a = document.createElement('a'); a.href = hasil.unduhan; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove();
    setSudahUnduh(true);
  };
  const salin = async (t: string) => {
    try { await navigator.clipboard.writeText(t); beritahu('sukses', 'Tautan disalin.'); }
    catch { beritahu('galat', 'Tidak bisa menyalin otomatis.'); }
  };
  const tutupAman = async () => {
    if (hasil && !sudahUnduh && !(await konfirmasi({ judul: 'Tutup tanpa mengunduh daftar tautan?', pesan: 'Tautan hanya ditampilkan sekali. Setelah ditutup, tautan tidak bisa dilihat lagi (harus dibuat ulang).', tombol: 'Tutup saja', bahaya: true }))) return;
    if (!hasil && daftar?.length && !(await konfirmasi({ judul: 'Batalkan undangan massal?', pesan: 'Perubahan pada pratinjau akan hilang. Belum ada tautan yang dibuat.', tombol: 'Batalkan', bahaya: true }))) return;
    tutup();
  };

  const PER = hasil ? 8 : 10;
  const tersaring = (daftar ?? []).filter((b) => (!hanyaMasalah || Object.values(masalahDari(b)).some(Boolean))
    && (!cari || `${b.nama} ${b.username}`.toLowerCase().includes(cari.toLowerCase())));
  const tampilPratinjau = tersaring.slice((halaman - 1) * PER, halaman * PER);
  const tampilHasil = hasil?.daftar.slice((halaman - 1) * PER, halaman * PER) ?? [];
  const isian = (b: BarisPratinjau, k: KolomUndangan, ph: string, m?: string, extra?: string) => (
    <div className="min-w-0">
      <Masukan value={b[k]} placeholder={ph} onChange={(e) => ubahBaris(b.id, k, e.target.value)} aria-invalid={!!m}
        className={cx('h-9 px-2.5 text-sm', m && 'border-rose-300 bg-rose-50/40', extra)} />
      {m && <p className="mt-0.5 text-[11px] leading-tight text-rose-600">{m}</p>}
    </div>
  );

  return (
    <Jendela buka={buka} tutup={tutupAman} lebar={daftar && !hasil ? 'max-w-5xl' : 'max-w-3xl'}
      judul={hasil ? `${hasil.jumlah} tautan undangan siap` : daftar ? `Pratinjau ${daftar.length} pegawai` : 'Undang banyak pegawai sekaligus'}
      sub={daftar && !hasil ? 'Periksa dan perbaiki langsung di sini. Belum ada yang disimpan sampai Anda menekan "Buat tautan".' : undefined}
      kaki={hasil
        ? <><Tombol varian="kedua" ikon={<Download className="size-4" />} onClick={unduhDaftar}>Unduh daftar tautan (Excel)</Tombol><Tombol onClick={tutupAman}>Selesai</Tombol></>
        : daftar
          ? <>
              <Tombol varian="hantu" onClick={() => { setDaftar(null); setFile(null); }}>Ganti file</Tombol>
              <Tombol disabled={!daftar.length || jumlahMasalah > 0 || memeriksa} memuat={kirim.isPending} ikon={<Link2 className="size-4" />} onClick={() => kirim.mutate(undefined)}>
                {jumlahMasalah > 0 ? `Perbaiki ${jumlahMasalah} baris dulu` : memeriksa ? 'Memeriksa…' : `Buat ${daftar.length} tautan`}
              </Tombol>
            </>
          : <><Tombol varian="kedua" onClick={tutup}>Batal</Tombol><Tombol disabled={!file} memuat={pratinjau.isPending} ikon={<Upload className="size-4" />} onClick={() => pratinjau.mutate(undefined)}>Lihat pratinjau</Tombol></>}>
      {hasil ? (
        <div className="space-y-4">
          <p className="rounded-2xl bg-amber-50 p-4 text-sm text-amber-900">Tautan hanya ditampilkan <b>sekali ini</b> dan berlaku sampai <b>{hasil.kedaluwarsa}</b>. Kirim sekarang atau <b>unduh daftar tautan</b> untuk disimpan sementara (rahasiakan — siapa pun yang memegang tautan bisa membuat akun).</p>
          <ul className="divide-y divide-stone-100 rounded-2xl border border-stone-200">
            {tampilHasil.map((d) => (
              <li key={d.token} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold text-stone-800">{d.nama}</div>
                  <div className="text-xs text-stone-400"><span className="font-mono">{d.username}</span> · {d.peran}{d.no_wa ? ` · +${d.no_wa}` : ''}</div>
                </div>
                <Tombol kecil varian="hantu" ikon={<Copy className="size-3.5" />} onClick={() => salin(tautanDari(d.token))}>Salin</Tombol>
                <a href={`https://wa.me/${d.no_wa ?? ''}?text=${encodeURIComponent(pesanWa(d.nama, d.username, d.token))}`} target="_blank" rel="noreferrer">
                  <Tombol kecil varian="kedua" ikon={<MessageCircle className="size-3.5" />}>WhatsApp</Tombol>
                </a>
              </li>
            ))}
          </ul>
          <Paginasi halaman={halaman} total={hasil.daftar.length} perHalaman={PER} ubah={setHalaman} />
        </div>
      ) : daftar ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-48 flex-1"><Masukan value={cari} onChange={(e) => { setCari(e.target.value); setHalaman(1); }} placeholder="Cari nama atau username…" className="h-9 text-sm" /></div>
            <button type="button" onClick={() => { setHanyaMasalah(!hanyaMasalah); setHalaman(1); }}
              className={cx('rounded-full px-3 py-1.5 text-xs font-semibold transition-colors', jumlahMasalah ? 'bg-rose-50 text-rose-700 hover:bg-rose-100' : 'bg-emerald-50 text-emerald-700', hanyaMasalah && 'ring-2 ring-rose-300')}
              disabled={!jumlahMasalah && !hanyaMasalah}>
              {jumlahMasalah ? `${jumlahMasalah} baris bermasalah${hanyaMasalah ? ' (ditampilkan)' : ' — tampilkan'}` : '✓ Semua baris siap'}
            </button>
            <Tombol kecil varian="kedua" ikon={<Plus className="size-3.5" />} onClick={tambahBaris}>Tambah baris</Tombol>
          </div>
          <div className="hidden grid-cols-[1.5fr_1.1fr_0.9fr_1fr_2rem] gap-2 px-1 text-[11px] font-bold uppercase tracking-wide text-stone-400 md:grid">
            <span>Nama</span><span>Username</span><span>Peran</span><span>No WA</span><span />
          </div>
          <ul className="space-y-2">
            {tampilPratinjau.map((b) => {
              const m = masalahDari(b);
              return (
                <li key={b.id} className={cx('grid grid-cols-2 items-start gap-2 rounded-xl p-2 md:grid-cols-[1.5fr_1.1fr_0.9fr_1fr_2rem] md:p-1', Object.values(m).some(Boolean) ? 'bg-rose-50/50' : 'bg-stone-50/60 md:bg-transparent')}>
                  <div className="col-span-2 md:col-span-1">{isian(b, 'nama', 'Nama lengkap', m.nama)}</div>
                  {isian(b, 'username', 'username', m.username, 'font-mono')}
                  <div className="min-w-0">
                    <Pilihan nilai={b.peran} ubah={(v) => ubahBaris(b.id, 'peran', v)} opsi={[{ nilai: 'operator', label: 'Operator' }, { nilai: 'pengamat', label: 'Pengamat' }, { nilai: 'admin', label: 'Admin' }]} />
                    {m.peran && <p className="mt-0.5 text-[11px] text-rose-600">{m.peran}</p>}
                  </div>
                  {isian(b, 'no_wa', 'opsional', m.no_wa)}
                  <div className="flex justify-end md:pt-1"><TombolIkon label="Hapus baris" onClick={() => hapusBaris(b.id)}><Trash2 className="size-4" /></TombolIkon></div>
                </li>
              );
            })}
            {!tampilPratinjau.length && <li className="py-6 text-center text-sm text-stone-400">Tidak ada baris yang cocok.</li>}
          </ul>
          <Paginasi halaman={halaman} total={tersaring.length} perHalaman={PER} ubah={setHalaman} />
        </div>
      ) : (
        <div className="space-y-4">
          <ol className="space-y-1.5 text-sm text-stone-600">
            <li>1. Unduh <button type="button" onClick={() => unduhFile('/undangan/contoh').catch((e) => beritahu('galat', (e as Error).message))} className="font-semibold text-brand-700 hover:underline">file contoh</button>, isi kolom <b>Nama</b>, <b>Username</b> (untuk masuk; kosong = dibuatkan otomatis dari nama), <b>Peran</b> (<i>operator</i>, <i>pengamat</i>, atau <i>admin</i>; kosong = operator), dan <b>No WA</b> (opsional).</li>
            <li>2. Unggah file (Excel .xlsx atau CSV, maksimal 200 nama), lalu periksa & perbaiki di layar pratinjau.</li>
            <li>3. Kirim tautan ke masing-masing orang lewat WhatsApp, atau unduh daftar tautannya.</li>
          </ol>
          <AreaUnggah terima=".xlsx,.csv" file={file} pilih={setFile} teks="Pilih file daftar pegawai" />
        </div>
      )}
    </Jendela>
  );
}

function PanelKeamananAkses() {
  const { data, f, setF, simpan } = useFormPengaturan();
  const { data: saya } = useSaya();
  if (!data) return null;
  return (
    <Panel judul="Keamanan akses" ket="Pengaturan untuk mencegah orang asing masuk dan mendeteksi pengambilan data yang tidak wajar."
      kaki={<Tombol memuat={simpan.isPending} onClick={() => simpan.mutate({ pendaftaran_terbuka: f.pendaftaran_terbuka, batas_ekspor_harian: f.batas_ekspor_harian })}>Simpan</Tombol>}>
      <div className="space-y-5">
        <div className="flex items-start gap-3">
          <ShieldCheck className="mt-0.5 size-5 shrink-0 text-brand-600" />
          <div className="flex-1">
            <Saklar aktif={!!f.pendaftaran_terbuka} ubah={(v) => setF({ ...f, pendaftaran_terbuka: v })} label={<span className="text-sm font-semibold text-stone-800">Izinkan pendaftaran tanpa undangan</span>} />
            <p className="mt-1 text-xs text-stone-500">{f.pendaftaran_terbuka
              ? 'Siapa pun yang membuka tautan pendaftaran satker ini bisa mendaftar, lalu menunggu persetujuan Anda. Disarankan dimatikan.'
              : 'Mati (disarankan): akun baru hanya bisa dibuat lewat tautan undangan.'}</p>
            {data.pendaftaran_terbuka && saya?.pengguna?.satker && (
              <p className="mt-2 rounded-xl bg-stone-50 px-3 py-2 text-xs text-stone-600">Tautan pendaftaran satker ini: <span className="select-all break-all font-mono font-semibold text-stone-800">{`${window.location.origin}/?daftar=${saya.pengguna.satker.kode}`}</span></p>
            )}
          </div>
        </div>
        <Kolom label="Batas wajar ekspor per pengguna per hari" petunjuk="Bila seseorang mengekspor Excel atau membuat SPK/BAST lebih dari ini dalam sehari, Beranda admin menampilkan peringatan." className="max-w-sm">
          <Masukan type="number" min={1} max={1000} value={f.batas_ekspor_harian ?? 10} onChange={(e) => setF({ ...f, batas_ekspor_harian: Number(e.target.value) })} />
        </Kolom>
      </div>
    </Panel>
  );
}

type InfoCadangan = {
  daftar: { nama: string; ukuran: number; waktu: string; terenkripsi: boolean }[];
  enkripsi_otomatis: boolean; salinan_luar: boolean;
  uji_terakhir: { waktu: string; oleh: string; sumber: string } | null;
};

/** Popup meminta kata sandi cadangan (dua kali saat mengunci, sekali saat membuka). */
function JendelaSandiCadangan({ buka, tutup, judul, kunci, setuju, memuat }: {
  buka: boolean; tutup: () => void; judul: string; kunci: boolean; setuju: (sandi: string) => void; memuat?: boolean;
}) {
  const [a, setA] = useState(''); const [b, setB] = useState(''); const [paham, setPaham] = useState(false);
  useEffect(() => { if (buka) { setA(''); setB(''); setPaham(false); } }, [buka]);
  const siap = kunci ? a.length >= 8 && a === b && paham : a.length > 0;
  return (
    <Jendela buka={buka} tutup={tutup} judul={judul}
      kaki={<><Tombol varian="kedua" onClick={tutup}>Batal</Tombol><Tombol disabled={!siap} memuat={memuat} onClick={() => setuju(a)}>{kunci ? 'Kunci & unduh' : 'Lanjutkan'}</Tombol></>}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (siap) setuju(a); }}>
        {kunci && <p className="rounded-2xl bg-amber-50 p-4 text-sm text-amber-900">File cadangan akan <b>dikunci</b> dengan kata sandi ini. Tanpa kata sandi yang benar, file <b>tidak bisa dibuka siapa pun — termasuk Anda</b>. Catat dan simpan kata sandinya di tempat aman (terpisah dari file).</p>}
        <Kolom label="Kata sandi cadangan" petunjuk={kunci ? 'Minimal 8 karakter' : undefined}><Masukan autoFocus type="password" autoComplete="new-password" value={a} onChange={(e) => setA(e.target.value)} /></Kolom>
        {kunci && <Kolom label="Ulangi kata sandi" galat={b && a !== b ? 'Belum sama' : undefined}><Masukan type="password" autoComplete="new-password" value={b} onChange={(e) => setB(e.target.value)} /></Kolom>}
        {kunci && <div className="rounded-xl border border-stone-200 p-3"><Kotak aktif={paham} ubah={setPaham} label={<span className="text-sm">Saya sudah mencatat kata sandi ini.</span>} /></div>}
      </form>
    </Jendela>
  );
}

function TabCadangan() {
  const { data } = useQuery({ queryKey: ['cadangan'], queryFn: () => api.get<InfoCadangan>('/cadangan') });
  const [file, setFile] = useState<File | null>(null);
  const [sandiFile, setSandiFile] = useState('');
  const [minta, setMinta] = useState<null | { judul: string; kunci: boolean; jalankan: (sandi: string) => Promise<void> }>(null);
  const [memuat, setMemuat] = useState(false);
  const { beritahu, konfirmasi } = useUmpan();
  const fileTerkunci = !!file?.name.endsWith('.seemitra-backup');
  const jalankan = async (sandi: string) => {
    if (!minta) return;
    setMemuat(true);
    try { await minta.jalankan(sandi); setMinta(null); } catch (e) { beritahu('galat', (e as Error).message); } finally { setMemuat(false); }
  };
  const kirimCadangan = (url: string, sumber: { file?: File; nama?: string }, sandi?: string) => {
    const fd = new FormData();
    if (sumber.file) fd.append('file', sumber.file);
    if (sumber.nama) fd.append('nama', sumber.nama);
    if (sandi) fd.append('sandi', sandi);
    return fetch('/api' + url, { method: 'POST', body: fd, credentials: 'same-origin' }).then(async (r) => {
      const j = await r.json();
      if (!r.ok) throw new Error(j.pesan ?? 'Gagal');
      return j;
    });
  };
  const pulihkan = async (sumber: { file?: File; nama?: string }) => {
    if (!(await konfirmasi({ judul: 'Pulihkan data dari cadangan?', pesan: 'Data mitra, kegiatan, honor, dan pengaturan akan diganti dengan isi cadangan. Akun pengguna dan riwayat aktivitas tidak berubah. Data saat ini otomatis dicadangkan dulu.', tombol: 'Pulihkan', bahaya: true }))) return;
    try {
      await kirimCadangan('/cadangan/pulihkan', sumber, sumber.file ? sandiFile : undefined);
      beritahu('sukses', 'Data berhasil dipulihkan.');
      setFile(null); setSandiFile('');
      await queryClient.invalidateQueries();
    } catch (e) { beritahu('galat', (e as Error).message); }
  };
  const uji = async (sumber: { file?: File; nama?: string }) => {
    try {
      const r = await kirimCadangan('/cadangan/uji', sumber, sumber.file ? sandiFile : undefined) as { jumlah: Record<string, number> };
      beritahu('sukses', <>Cadangan bisa dibuka dengan baik: <b>{r.jumlah.mitra}</b> mitra, <b>{r.jumlah.kegiatan}</b> kegiatan, <b>{r.jumlah.penugasan}</b> penugasan. Data tidak diubah.</>);
      segarkan();
    } catch (e) { beritahu('galat', (e as Error).message); }
  };
  return (
    <div className="space-y-5">
      <Panel judul="Cadangan data" ket="Aplikasi membuat cadangan otomatis setiap hari (30 hari terakhir disimpan). Unduh cadangan secara berkala dan simpan di Google Drive kantor (folder dengan akses terbatas).">
        <div className="mb-4 flex flex-wrap gap-2 text-xs">
          <Lencana warna={data?.enkripsi_otomatis ? 'hijau' : 'kuning'} titik>{data?.enkripsi_otomatis ? 'Cadangan otomatis terenkripsi' : 'Cadangan otomatis belum terenkripsi (BACKUP_KEY)'}</Lencana>
          <Lencana warna={data?.salinan_luar ? 'hijau' : 'abu'} titik>{data?.salinan_luar ? 'Salinan harian dikirim ke penyimpanan luar' : 'Tanpa salinan ke penyimpanan luar'}</Lencana>
          <Lencana warna={data?.uji_terakhir ? 'hijau' : 'kuning'} titik>{data?.uji_terakhir ? `Uji pemulihan terakhir: ${tanggal(data.uji_terakhir.waktu.slice(0, 10))}` : 'Belum pernah uji pemulihan'}</Lencana>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-2xl bg-brand-50/60 p-5">
            <h3 className="font-bold text-stone-800">Unduh cadangan sekarang</h3>
            <p className="mb-4 mt-1 text-sm text-stone-500">Satu file terkunci kata sandi berisi mitra, kegiatan, honor, pengaturan, dan template. Kata sandi akun pengguna tidak ikut.</p>
            <Tombol ikon={<Download className="size-4" />} onClick={() => setMinta({ judul: 'Kunci file cadangan', kunci: true, jalankan: async (sandi) => { await unduhFile('/cadangan/unduh', { sandi }); } })}>Unduh cadangan</Tombol>
          </div>
          <div className="rounded-2xl bg-stone-50 p-5">
            <h3 className="font-bold text-stone-800">Pulihkan / uji dari file</h3>
            <div className="my-3"><AreaUnggah terima=".seemitra-backup,.json" file={file} pilih={setFile} teks="Pilih file cadangan (.seemitra-backup)" /></div>
            {fileTerkunci && <Kolom label="Kata sandi cadangan" className="mb-3"><Masukan type="password" value={sandiFile} onChange={(e) => setSandiFile(e.target.value)} /></Kolom>}
            <div className="flex flex-wrap gap-2">
              <Tombol varian="kedua" disabled={!file || (fileTerkunci && !sandiFile)} onClick={() => file && uji({ file })}>Uji saja</Tombol>
              <Tombol varian="bahaya" disabled={!file || (fileTerkunci && !sandiFile)} onClick={() => file && pulihkan({ file })}>Pulihkan</Tombol>
            </div>
          </div>
        </div>
      </Panel>
      <Panel judul="Cadangan otomatis di server" ket={<><b>Uji</b> = membuka & memeriksa cadangan tanpa mengubah data (latihan pemulihan, disarankan setiap 3 bulan). <b>Unduh</b> meminta kata sandi baru untuk mengunci file.</>}>
        {!data?.daftar.length ? <p className="text-sm text-stone-400">Belum ada.</p> : (
          <ul className="divide-y divide-stone-100">
            {data.daftar.map((c) => (
              <li key={c.nama} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
                <span className="min-w-0 flex-1 break-all font-mono text-xs text-stone-600">{c.terenkripsi && <KeyRound className="mr-1 inline size-3 text-brand-600" />}{c.nama}</span>
                <span className="text-xs text-stone-400">{(c.ukuran / 1024).toFixed(0)} KB</span>
                <Tombol kecil varian="hantu" ikon={<ShieldCheck className="size-3.5" />} onClick={() => uji({ nama: c.nama })}>Uji</Tombol>
                <Tombol kecil varian="hantu" ikon={<Download className="size-3.5" />} onClick={() => setMinta({ judul: 'Kunci file cadangan', kunci: true, jalankan: async (sandi) => { await unduhFile(`/cadangan/file/${encodeURIComponent(c.nama)}`, { sandi }); } })}>Unduh</Tombol>
                <Tombol kecil varian="hantu" ikon={<RotateCcw className="size-3.5" />} onClick={() => pulihkan({ nama: c.nama })}>Pulihkan</Tombol>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <JendelaSandiCadangan buka={!!minta} tutup={() => setMinta(null)} judul={minta?.judul ?? ''} kunci={!!minta?.kunci} memuat={memuat} setuju={jalankan} />
    </div>
  );
}

function TabReset() {
  const { data: ringkas } = useQuery({ queryKey: ['reset-ringkasan'], queryFn: () => api.get<{ mitra: number; kegiatan: number; penugasan: number; sbml: number }>('/reset/ringkasan') });
  const [pilih, setPilih] = useState({ mitra: false, kegiatan: false, sbml: false });
  const [buka, setBuka] = useState(false);
  const [paham, setPaham] = useState(false);
  const [paham2, setPaham2] = useState(false);
  const [ketik, setKetik] = useState('');
  const [, setParam] = useSearchParams();
  const { beritahu } = useUmpan();
  const reset = useAksi(() => api.post<{ mitra?: number; kegiatan?: number; sbml?: number; penugasan?: number; cadangan: string }>('/reset', { ...pilih, konfirmasi: ketik }), {
    setelah: (r) => {
      setBuka(false);
      beritahu('sukses', <>Reset selesai: {[r.mitra !== undefined && `${r.mitra} mitra`, r.kegiatan !== undefined && `${r.kegiatan} kegiatan`, r.penugasan !== undefined && `${r.penugasan} penugasan`, r.sbml !== undefined && `${r.sbml} isian SBML`].filter(Boolean).join(', ')} dihapus. Cadangan otomatis: <b>{r.cadangan}</b></>);
      setPilih({ mitra: false, kegiatan: false, sbml: false });
    },
  });
  const bukaJendela = () => { setPaham(false); setPaham2(false); setKetik(''); setBuka(true); };
  const siap = paham && paham2 && ketik.trim().toUpperCase() === 'HAPUS SEMUA';
  const yangDihapus = [
    pilih.mitra && `${ringkas?.mitra ?? 0} mitra (termasuk yang di tempat sampah)`,
    pilih.kegiatan && `${ringkas?.kegiatan ?? 0} kegiatan (termasuk yang di tempat sampah)`,
    (pilih.mitra || pilih.kegiatan) && `${ringkas?.penugasan ?? 0} penugasan petugas beserta nomor SPK/BAST yang sudah diberikan`,
    pilih.sbml && `SBML semua tahun (${ringkas?.sbml ?? 0} tahun) — peringatan SBML berhenti sampai diisi ulang`,
  ].filter(Boolean) as string[];
  const adaPilihan = pilih.mitra || pilih.kegiatan || pilih.sbml;

  return (
    <Panel judul="Reset data" ket="Menghapus PERMANEN data yang dipilih, mis. untuk memulai tahun baru, setelah uji coba, atau bila SBML salah isi. Pengaturan kantor, pengguna, dan template tidak ikut terhapus.">
      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        {([['mitra', 'Semua mitra', ringkas?.mitra, 'data · penugasannya ikut terhapus'], ['kegiatan', 'Semua kegiatan', ringkas?.kegiatan, 'data · penugasannya ikut terhapus'], ['sbml', 'Semua SBML', ringkas?.sbml, 'tahun · mitra & kegiatan tidak disentuh']] as const).map(([k, l, n, ket]) => (
          <button key={k} type="button" onClick={() => setPilih({ ...pilih, [k]: !pilih[k] })}
            className={cx('flex items-center gap-3 rounded-2xl border-2 p-4 text-left transition', pilih[k] ? 'border-rose-400 bg-rose-50' : 'border-stone-200 hover:border-stone-300')}>
            <Kotak aktif={pilih[k]} ubah={() => setPilih({ ...pilih, [k]: !pilih[k] })} />
            <div><div className="font-bold text-stone-800">{l}</div><div className="text-xs text-stone-500">{n ?? 0} {ket}</div></div>
          </button>
        ))}
      </div>
      <div className="mb-5 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
        Sebelum menghapus, aplikasi otomatis membuat <b>file cadangan</b>. Bila salah, data bisa dikembalikan dari{' '}
        <button className="font-bold underline" onClick={() => setParam({ tab: 'cadangan' }, { replace: true })}>Cadangan data</button>.
      </div>
      <p className="mb-4 text-xs text-stone-500">Hanya ingin menghapus SBML satu tahun? Gunakan tombol hapus di tab <button className="font-semibold text-brand-700 underline" onClick={() => setParam({ tab: 'batas' }, { replace: true })}>Batas honor (SBML)</button>.</p>
      <Tombol varian="bahaya" disabled={!adaPilihan} ikon={<AlertOctagon className="size-4" />} onClick={bukaJendela}>Reset data terpilih…</Tombol>

      <Jendela buka={buka} tutup={() => setBuka(false)} judul="Konfirmasi reset data" sub="Tindakan ini menghapus data secara permanen."
        kaki={<>
          <Tombol varian="kedua" onClick={() => setBuka(false)}>Batal</Tombol>
          <Tombol varian="bahaya" disabled={!siap} memuat={reset.isPending} ikon={<Trash2 className="size-4" />} onClick={() => reset.mutate(undefined)}>Hapus permanen</Tombol>
        </>}>
        <div className="space-y-4">
          <div className="rounded-2xl bg-rose-50 p-4 text-sm text-rose-900">
            <p className="mb-2 font-bold">Yang akan dihapus permanen:</p>
            <ul className="list-disc space-y-1 pl-5">{yangDihapus.map((t) => <li key={t}>{t}</li>)}</ul>
          </div>
          <div className="space-y-3 rounded-xl border border-stone-200 p-3 text-sm">
            <Kotak aktif={paham} ubah={setPaham} label="Saya mengerti data di atas akan dihapus permanen dan tidak bisa dipulihkan dari tempat sampah." />
            <Kotak aktif={paham2} ubah={setPaham2} label="Saya mengerti pemulihan hanya bisa dilakukan dari file cadangan yang dibuat otomatis sebelum reset." />
          </div>
          <Kolom label='Ketik "HAPUS SEMUA" untuk melanjutkan'>
            <Masukan value={ketik} onChange={(e) => setKetik(e.target.value)} placeholder="HAPUS SEMUA" className={cx('font-mono', ketik && !siap && ketik.trim().toUpperCase() !== 'HAPUS SEMUA' && 'border-rose-300')} />
          </Kolom>
        </div>
      </Jendela>
    </Panel>
  );
}

function TabRiwayat() {
  const { data } = useQuery({ queryKey: ['riwayat'], queryFn: () => api.get<{ id: number; waktu: string; pengguna: string; aksi: string; detail: string | null }[]>('/riwayat') });
  return (
    <Panel judul="Riwayat aktivitas" ket="300 aktivitas terakhir — berguna untuk menelusuri siapa mengubah apa.">
      {!data ? <Memuat /> : (
        <ol className="relative space-y-4 border-l-2 border-stone-100 pl-5">
          {data.map((r, i) => (
            <motion.li key={r.id} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0, transition: { delay: Math.min(i, 20) * 0.015 } }} className="relative">
              <span className="absolute -left-[27px] top-1.5 size-3 rounded-full border-2 border-white bg-brand-400" />
              <div className="text-sm"><b className="text-stone-800">{r.aksi}</b>{r.detail && <span className="text-stone-500"> — {r.detail}</span>}</div>
              <div className="text-xs text-stone-400">{r.pengguna} · {r.waktu}</div>
            </motion.li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

function TabAkun() {
  const admin = useSaya().data?.pengguna?.peran === 'admin';
  const [lama, setLama] = useState('');
  const [sandi, setSandi] = useState('');
  const [ulang, setUlang] = useState('');
  const ganti = useAksi(() => api.post('/ganti-sandi', { sandi_lama: lama, sandi }), {
    sukses: 'Kata sandi diganti. Perangkat lain yang memakai akun ini otomatis keluar.',
    setelah: () => { setLama(''); setSandi(''); setUlang(''); },
  });
  return (
    <Panel judul="Ganti kata sandi" kaki={<Tombol disabled={!lama || !sandi || sandi !== ulang} memuat={ganti.isPending} onClick={() => ganti.mutate(undefined)}>Simpan</Tombol>}>
      <div className="grid max-w-md gap-4">
        <Kolom label="Kata sandi saat ini" petunjuk="Untuk memastikan yang mengganti adalah pemilik akun"><Masukan type="password" autoComplete="current-password" value={lama} onChange={(e) => setLama(e.target.value)} /></Kolom>
        <Kolom label="Kata sandi baru" petunjuk={`Minimal ${admin ? 10 : 6} karakter dan bukan kata umum. Contoh mudah diingat: kopi-pagi-gunungtua`}><Masukan type="password" autoComplete="new-password" value={sandi} onChange={(e) => setSandi(e.target.value)} /></Kolom>
        <Kolom label="Ulangi kata sandi" galat={ulang && sandi !== ulang ? 'Kata sandi belum sama' : undefined}><Masukan type="password" value={ulang} onChange={(e) => setUlang(e.target.value)} /></Kolom>
      </div>
    </Panel>
  );
}

/* ---------------------------- Sesi & keamanan ---------------------------- */
type Sesi = { id: string; nama?: string; username?: string; perangkat: string; ip: string | null; masuk: string; terakhir_aktif: string; ini: boolean };
const jamTanggal = (iso: string) => new Date(iso).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function DaftarSesi({ data, cabut, tampilNama }: { data?: Sesi[]; cabut: (s: Sesi) => void; tampilNama?: boolean }) {
  if (!data) return <Memuat />;
  if (!data.length) return <p className="text-sm text-stone-400">Tidak ada sesi aktif.</p>;
  return (
    <ul className="divide-y divide-stone-100">
      {data.map((s) => (
        <li key={s.id} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
          <ShieldCheck className={cx('size-4', s.ini ? 'text-brand-600' : 'text-stone-300')} />
          <div className="min-w-0 flex-1">
            <div className="font-semibold text-stone-800">{tampilNama && <>{s.nama} · </>}{s.perangkat} {s.ini && <Lencana warna="brand">perangkat ini</Lencana>}</div>
            <div className="text-xs text-stone-400">masuk {jamTanggal(s.masuk)} · aktif {jamTanggal(s.terakhir_aktif)}{s.ip ? ` · IP ${s.ip}` : ''}</div>
          </div>
          {!s.ini && <Tombol kecil varian="hantu" onClick={() => cabut(s)}>Keluarkan</Tombol>}
        </li>
      ))}
    </ul>
  );
}

function PanelSesiSaya() {
  const { data } = useQuery({ queryKey: ['sesi-saya'], queryFn: () => api.get<Sesi[]>('/akun/sesi') });
  const cabut = useAksi((s: Sesi) => api.del(`/akun/sesi/${s.id}`), { sukses: 'Perangkat dikeluarkan.' });
  const semua = useAksi(() => api.post('/akun/sesi/keluar-lain'), { sukses: 'Semua perangkat lain sudah dikeluarkan.' });
  const lain = (data ?? []).filter((s) => !s.ini).length;
  return (
    <Panel judul="Perangkat yang sedang masuk" ket="Sesi otomatis berakhir setelah 2 jam tidak dipakai, atau 12 jam sejak masuk. Bila ada perangkat yang tidak Anda kenal, keluarkan lalu ganti kata sandi."
      kaki={lain > 0 && <Tombol varian="kedua" memuat={semua.isPending} onClick={() => semua.mutate(undefined)}>Keluar dari {lain} perangkat lain</Tombol>}>
      <DaftarSesi data={data} cabut={(s) => cabut.mutate(s)} />
    </Panel>
  );
}

function Panel2Langkah() {
  const saya = useSaya().data?.pengguna;
  const [siapkan, setSiapkan] = useState<{ rahasia: string; qr: string } | null>(null);
  const [kode, setKode] = useState('');
  const [sandi, setSandi] = useState('');
  const [matikan, setMatikan] = useState(false);
  const mulai = useAksi(() => api.post<{ rahasia: string; qr: string }>('/akun/2fa/mulai'), { setelah: (r) => { setSiapkan(r); setKode(''); } });
  const aktifkan = useAksi(() => api.post('/akun/2fa/aktifkan', { kode }), { sukses: 'Verifikasi 2 langkah aktif. Mulai sekarang, setelah kata sandi Anda akan diminta kode dari HP.', setelah: () => { setSiapkan(null); queryClient.invalidateQueries({ queryKey: ['saya'] }); } });
  const nonaktif = useAksi(() => api.post('/akun/2fa/matikan', { sandi }), { sukses: 'Verifikasi 2 langkah dimatikan.', setelah: () => { setMatikan(false); setSandi(''); queryClient.invalidateQueries({ queryKey: ['saya'] }); } });
  const aktif = !!saya?.totp_aktif;
  return (
    <Panel judul="Verifikasi 2 langkah" ket={<>Lapisan pengaman tambahan: selain kata sandi, saat masuk diminta 6 angka dari aplikasi <b>Google Authenticator</b> atau <b>Microsoft Authenticator</b> di HP. {saya?.peran === 'admin' && <b>Sangat disarankan untuk admin.</b>}</>}
      kaki={aktif
        ? <Tombol varian="kedua" onClick={() => setMatikan(true)}>Matikan</Tombol>
        : !siapkan && <Tombol ikon={<ShieldCheck className="size-4" />} memuat={mulai.isPending} onClick={() => mulai.mutate(undefined)}>Aktifkan</Tombol>}>
      {aktif ? <p className="flex items-center gap-2 text-sm font-semibold text-emerald-700"><Check className="size-4" /> Aktif — akun Anda terlindungi kode dari HP.</p>
        : siapkan ? (
          <div className="grid items-start gap-5 sm:grid-cols-[auto_1fr]">
            <img src={siapkan.qr} alt="Kode QR verifikasi 2 langkah" className="size-48 rounded-xl border border-stone-200 bg-white p-1" />
            <ol className="space-y-3 text-sm text-stone-600">
              <li>1. Pasang <b>Google Authenticator</b> atau <b>Microsoft Authenticator</b> dari Play Store / App Store.</li>
              <li>2. Di aplikasi itu, pilih <b>Tambah</b> → <b>Pindai kode QR</b>, arahkan kamera ke kode di samping.<br /><span className="text-xs text-stone-400">Tidak bisa memindai? Ketik kode ini: <span className="break-all font-mono">{siapkan.rahasia}</span></span></li>
              <li>3. Ketik 6 angka yang muncul di aplikasi:
                <div className="mt-2 flex gap-2">
                  <Masukan inputMode="numeric" maxLength={6} value={kode} onChange={(e) => setKode(e.target.value.replace(/[^\d]/g, ''))} className="w-40 text-center font-mono text-lg tracking-widest" placeholder="000000" />
                  <Tombol disabled={kode.length !== 6} memuat={aktifkan.isPending} onClick={() => aktifkan.mutate(undefined)}>Aktifkan</Tombol>
                </div>
              </li>
            </ol>
          </div>
        ) : <p className="text-sm text-stone-500">Belum aktif.</p>}
      <Jendela buka={matikan} tutup={() => setMatikan(false)} judul="Matikan verifikasi 2 langkah?"
        kaki={<><Tombol varian="kedua" onClick={() => setMatikan(false)}>Batal</Tombol><Tombol varian="bahaya" disabled={!sandi} memuat={nonaktif.isPending} onClick={() => nonaktif.mutate(undefined)}>Matikan</Tombol></>}>
        <Kolom label="Kata sandi Anda" petunjuk="Untuk memastikan yang mematikan adalah pemilik akun."><Masukan type="password" autoFocus value={sandi} onChange={(e) => setSandi(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && sandi) nonaktif.mutate(undefined); }} /></Kolom>
      </Jendela>
    </Panel>
  );
}

type LogMasuk = { id: number; waktu: string; username: string; ip: string | null; user_agent: string | null; hasil: string };
function TabKeamanan() {
  const { data: sesi } = useQuery({ queryKey: ['sesi-semua'], queryFn: () => api.get<Sesi[]>('/keamanan/sesi') });
  const { data: log } = useQuery({ queryKey: ['log-masuk'], queryFn: () => api.get<LogMasuk[]>('/keamanan/log-masuk') });
  const { konfirmasi, beritahu } = useUmpan();
  const cabut = useAksi((s: Sesi) => api.del(`/keamanan/sesi/${s.id}`), { sukses: (_, s) => `${s.nama} dikeluarkan dari ${s.perangkat}.` });
  const [hasil, setHasil] = useState<{ utuh: boolean; pesan: string } | null>(null);
  const periksa = useAksi(() => api.get<{ utuh: boolean; pesan: string }>('/riwayat/verifikasi'), { setelah: (r) => { setHasil(r); if (!r.utuh) beritahu('galat', r.pesan); } });
  const gagal1jam = (log ?? []).filter((l) => !/^berhasil|^sandi benar/.test(l.hasil) && Date.now() - new Date(l.waktu.replace(' ', 'T')).getTime() < 3600e3).length;
  return (
    <div className="space-y-5">
      <Panel judul="Sesi aktif semua pengguna" ket="Siapa saja yang sedang masuk dan dari perangkat apa. Keluarkan sesi yang mencurigakan.">
        <DaftarSesi data={sesi} tampilNama cabut={async (s) => (await konfirmasi({ judul: `Keluarkan ${s.nama}?`, pesan: `Sesi di ${s.perangkat} langsung berakhir.`, tombol: 'Keluarkan', bahaya: true })) && cabut.mutate(s)} />
      </Panel>
      <Panel judul="Catatan masuk" ket={<>200 percobaan masuk terakhir (disimpan 90 hari). {gagal1jam > 0 && <b className="text-rose-700">{gagal1jam} gagal dalam 1 jam terakhir.</b>}</>}>
        {!log ? <Memuat /> : !log.length ? <p className="text-sm text-stone-400">Belum ada.</p> : (
          <div className="scroll-tipis max-h-96 overflow-auto">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-white text-xs uppercase text-stone-400"><tr><th className="py-2 pr-3">Waktu</th><th className="pr-3">Username</th><th className="pr-3">Hasil</th><th>IP</th></tr></thead>
              <tbody className="divide-y divide-stone-100">
                {log.map((l) => (
                  <tr key={l.id}>
                    <td className="whitespace-nowrap py-1.5 pr-3 text-xs text-stone-500">{l.waktu}</td>
                    <td className="pr-3 font-medium text-stone-700">{l.username}</td>
                    <td className="pr-3"><Lencana warna={l.hasil.startsWith('berhasil') ? 'hijau' : l.hasil.startsWith('sandi benar') ? 'abu' : 'merah'}>{l.hasil}</Lencana></td>
                    <td className="font-mono text-xs text-stone-500">{l.ip}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <Panel judul="Keutuhan riwayat aktivitas" ket="Setiap baris riwayat terkunci berantai. Bila ada yang mengubah atau menghapus riwayat langsung di database, pemeriksaan ini akan mendeteksinya."
        kaki={<Tombol varian="kedua" ikon={<ShieldCheck className="size-4" />} memuat={periksa.isPending} onClick={() => periksa.mutate(undefined)}>Periksa sekarang</Tombol>}>
        {hasil ? <p className={cx('flex items-center gap-2 text-sm font-semibold', hasil.utuh ? 'text-emerald-700' : 'text-rose-700')}>{hasil.utuh ? <Check className="size-4" /> : <AlertOctagon className="size-4" />}{hasil.pesan}</p>
          : <p className="text-sm text-stone-500">Belum diperiksa.</p>}
      </Panel>
    </div>
  );
}

/* ---------------------------- Integrasi Auto POK ---------------------------- */
const LABEL_IZIN = { baca: 'Baca saja', unggah: 'Baca + unggah draf', tetapkan: 'Baca + unggah + tetapkan' } as const;
function TabPok() {
  const q = useStatusPok();
  const { konfirmasi } = useUmpan();
  const [f, setF] = useState({ url: '', kunci: '' });
  const [ubah, setUbah] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [catatan, setCatatan] = useState('');
  const [tetapkan, setTetapkan] = useState(false);
  const [hasil, setHasil] = useState<{ nama: string; ditetapkan: string | null; perubahan?: Record<string, number> } | null>(null);
  const s = q.data;
  useEffect(() => { if (s?.alamat) setF((x) => ({ ...x, url: x.url || s.alamat! })); }, [s?.alamat]);
  const simpan = useAksi(() => api.put<{ info: { satker: { nama: string } | null } }>('/pok/sambungan', f), {
    sukses: (r) => `Terhubung ke Auto POK${r.info?.satker ? ` ${r.info.satker.nama}` : ''}.`,
    setelah: () => { setUbah(false); setF((x) => ({ ...x, kunci: '' })); queryClient.invalidateQueries({ queryKey: ['pok'] }); },
  });
  const putus = useAksi(() => api.del('/pok/sambungan'), { sukses: 'Sambungan Auto POK diputus.', setelah: () => queryClient.invalidateQueries({ queryKey: ['pok'] }) });
  const sinkron = useAksi(() => api.post<{ hasil: { tahun: number; baris: number }[] }>('/pok/sinkron'), {
    sukses: (r) => `Pemakaian honor terkirim (${r.hasil.map((h) => `${h.tahun}: ${h.baris} baris`).join(', ') || 'belum ada kegiatan terhubung'}).`,
    setelah: () => queryClient.invalidateQueries({ queryKey: ['pok', 'status'] }),
  });
  const unggah = useAksi(() => kirimFile<{ nama: string; ditetapkan: string | null; perubahan?: Record<string, number> }>('/pok/impor', file!, { catatan, ...(tetapkan ? { tetapkan: 'ya' } : {}) }), {
    sukses: (r) => (r.ditetapkan ? `${r.ditetapkan} ditetapkan di Auto POK.` : `Terkirim sebagai draf "${r.nama}". Tetapkan di Auto POK agar berlaku.`),
    setelah: (r) => { setHasil(r); setFile(null); setCatatan(''); setTetapkan(false); queryClient.invalidateQueries({ queryKey: ['pok'] }); },
  });
  if (q.isLoading) return <Memuat />;
  const izin = s?.info?.izin;
  const formSambungan = (
    <div className="space-y-4">
      <Kolom label="Alamat Auto POK" wajib petunjuk="Contoh: https://auto-pok-production.up.railway.app">
        <Masukan value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder="https://…" className="font-mono" />
      </Kolom>
      <Kolom label="Kunci API" wajib={!s?.terhubung} petunjuk={s?.terhubung ? 'Kosongkan bila hanya mengganti alamat.' : 'Buat di Auto POK → Pengaturan → Integrasi aplikasi → Buat kunci API.'}>
        <Masukan type="password" autoComplete="off" value={f.kunci} onChange={(e) => setF({ ...f, kunci: e.target.value.trim() })} placeholder="apok_…" className="font-mono" />
      </Kolom>
      <div className="flex flex-wrap gap-2">
        <Tombol memuat={simpan.isPending} disabled={!f.url || (!s?.terhubung && !f.kunci)} onClick={() => simpan.mutate(undefined)}>Uji & simpan sambungan</Tombol>
        {ubah && <Tombol varian="hantu" onClick={() => setUbah(false)}>Batal</Tombol>}
      </div>
    </div>
  );
  return (
    <div className="space-y-5">
      <Kartu className="p-6">
        <h2 className="mb-1 text-lg font-bold text-stone-900">Sambungan ke Auto POK</h2>
        <p className="mb-5 text-sm text-stone-500">Bila terhubung, <b>kode beban anggaran (MAK)</b> di formulir kegiatan bisa dipilih langsung dari POK yang berlaku, lengkap dengan volume, satuan, dan jumlah anggarannya. Setiap revisi POK di Auto POK otomatis terlihat di sini — tidak perlu unggah ulang. Honor mitra per rincian juga dilaporkan balik ke Auto POK (menu RPD & Realisasi).</p>
        {!s?.terhubung ? formSambungan : (
          <div className="space-y-4">
            <div className={cx('flex flex-wrap items-start gap-3 rounded-2xl p-4', s.galat ? 'bg-rose-50 text-rose-900' : 'bg-emerald-50 text-emerald-900')}>
              <span className={cx('mt-1 size-2.5 shrink-0 rounded-full', s.galat ? 'bg-rose-500' : 'bg-emerald-500')} />
              <div className="min-w-0 flex-1 text-sm">
                <div className="font-bold">{s.galat ? 'Sambungan bermasalah' : `Terhubung${s.info?.satker ? ` · ${s.info.satker.kode} ${s.info.satker.nama}` : ''}`}</div>
                <div className="break-all font-mono text-xs opacity-80">{s.alamat}</div>
                {s.galat ? <div className="mt-1">{s.galat}</div> : (
                  <div className="mt-1 text-xs">
                    POK berlaku {s.info?.tahun}: <b>{s.info?.berlaku?.nama ?? 'belum ada'}</b>{s.info?.draf && <> · ada draf <b>{s.info.draf.nama}</b> menunggu ditetapkan</>} · izin kunci: <b>{izin ? LABEL_IZIN[izin] : '-'}</b>
                  </div>
                )}
                <div className="mt-1 text-xs opacity-70">Disimpan {s.disimpan ? tanggal(s.disimpan.slice(0, 10)) : ''} oleh {s.oleh}{s.sinkron?.waktu && <> · pemakaian honor terakhir dikirim {new Date(s.sinkron.waktu).toLocaleString('id-ID')}</>}</div>
              </div>
            </div>
            {ubah ? formSambungan : (
              <div className="flex flex-wrap gap-2">
                <Tombol varian="kedua" ikon={<RefreshCw className="size-4" />} memuat={sinkron.isPending} onClick={() => sinkron.mutate(undefined)}>Kirim pemakaian honor sekarang</Tombol>
                <Tombol varian="kedua" ikon={<Pencil className="size-4" />} onClick={() => setUbah(true)}>Ganti alamat/kunci</Tombol>
                <Tombol varian="hantu" className="text-rose-600 hover:bg-rose-50" ikon={<Unplug className="size-4" />}
                  onClick={async () => (await konfirmasi({ judul: 'Putuskan sambungan Auto POK?', pesan: 'Kegiatan yang sudah terhubung tetap menyimpan kode MAK-nya, tetapi angka POK tidak diperbarui lagi sampai disambungkan kembali.', tombol: 'Putuskan', bahaya: true })) && putus.mutate(undefined)}>Putuskan</Tombol>
              </div>
            )}
          </div>
        )}
      </Kartu>

      {s?.terhubung && !s.galat && (
        <Kartu className="p-6">
          <h2 className="mb-1 text-lg font-bold text-stone-900">Unggah POK (PDF SAKTI) ke Auto POK</h2>
          <p className="mb-4 text-sm text-stone-500">File “Rincian Kertas Kerja Satker” dari SAKTI dikirim ke Auto POK dan dibaca otomatis menjadi revisi baru. {izin === 'baca' && <b className="text-amber-700">Kunci API saat ini hanya boleh membaca — minta admin Auto POK mengubah izinnya menjadi “unggah”.</b>}</p>
          {izin !== 'baca' && (
            <div className="space-y-4">
              <AreaUnggah terima=".pdf,application/pdf" file={file} pilih={setFile} teks="Seret PDF POK ke sini atau klik untuk memilih (maks. 15 MB)" />
              <Kolom label="Catatan revisi (opsional)"><Masukan value={catatan} maxLength={300} onChange={(e) => setCatatan(e.target.value)} placeholder="mis. Revisi pergeseran anggaran honor SE2026" /></Kolom>
              {izin === 'tetapkan' && <Kotak aktif={tetapkan} ubah={setTetapkan} label={<span>Langsung <b>tetapkan</b> sebagai POK berlaku (tanpa menunggu persetujuan di Auto POK)</span>} />}
              {s.info?.draf && <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900">Masih ada draf <b>{s.info.draf.nama}</b> di Auto POK. Tetapkan atau hapus draf itu dulu sebelum mengunggah POK baru.</p>}
              <Tombol ikon={<Upload className="size-4" />} memuat={unggah.isPending} disabled={!file} onClick={() => unggah.mutate(undefined)}>Kirim ke Auto POK</Tombol>
              {hasil && (
                <div className="rounded-2xl bg-stone-50 p-4 text-sm">
                  <b>{hasil.ditetapkan ?? hasil.nama}</b> {hasil.ditetapkan ? 'sudah berlaku.' : 'tersimpan sebagai draf di Auto POK.'}
                  {hasil.perubahan && <div className="mt-1 text-xs text-stone-500">Rincian baru {hasil.perubahan.detailBaru ?? 0} · berubah {hasil.perubahan.detailUbah ?? 0} · dihapus {hasil.perubahan.detailHapus ?? 0} · total {rupiah(hasil.perubahan.totalSemula ?? 0)} → {rupiah(hasil.perubahan.totalMenjadi ?? 0)}</div>}
                </div>
              )}
            </div>
          )}
        </Kartu>
      )}
    </div>
  );
}
