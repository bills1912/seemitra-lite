import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArchiveRestore, CalendarDays, CheckSquare, Download, Eraser, Eye, EyeOff, FileSignature, Mail, MapPin, Pencil, Phone, Plus, Trash2, Upload, Users, Wallet,
} from 'lucide-react';
import { api, kirimFile, segarkan, unduhFile } from '../lib/api';
import type { Mitra } from '../lib/types';
import { useAksi, useFitur, usePengaturan, useSaya } from '../lib/hooks';
import { BilahPilihan, JendelaHapusBanyak, JendelaHapusPenugasan } from '../components/HapusBanyak';
import { jumlahPerPeran, persen, statusSbml, statusTerburuk } from '../lib/sbml';
import { useUmpan } from '../components/umpan';
import { Pilihan, IsianSaran } from '../components/pemilih';
import {
  AreaUnggah, Avatar, Batang, Kotak, Laci as LaciDetail, Paginasi, Jendela, KepalaHalaman, Kartu, Kolom, Kosong, KotakCari, Lencana, Masukan, Memuat, Saklar, Segmen, Tombol, TombolIkon, cx,
} from '../components/ui';
import { bulanIni, cocok, labelBulan, rupiah, tanggal } from '../lib/format';

/** Jumlah mitra per halaman daftar */
const PER_HALAMAN = 10;

export function HalamanMitra() {
  const [param, setParam] = useSearchParams();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'semua' | 'aktif' | 'nonaktif'>('aktif');
  const [kec, setKec] = useState('');
  const [sampah, setSampah] = useState(false);
  const [halaman, setHalaman] = useState(1);
  const [form, setForm] = useState<Partial<Mitra> | null>(null);
  const [impor, setImpor] = useState(false);
  // mode pilih banyak (khusus admin)
  const admin = useSaya().data?.pengguna?.peran === 'admin';
  const fitur = useFitur();
  const [modePilih, setModePilih] = useState(false);
  const [terpilih, setTerpilih] = useState<Set<number>>(new Set());
  const [konfirmHapus, setKonfirmHapus] = useState(false);
  const [menghapus, setMenghapus] = useState(false);
  /** hapus penugasan: daftar mitra terpilih (dibekukan saat popup dibuka) atau 'semua' = seluruh mitra */
  const [bukaTugas, setBukaTugas] = useState(false);
  const [sasaranTugas, setSasaranTugas] = useState<{ id: number; nama: string }[] | 'semua'>('semua');
  const hapusPenugasan = (sasaran: typeof sasaranTugas) => { setSasaranTugas(sasaran); setBukaTugas(true); };
  const balikPilih = (id: number) => setTerpilih((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const selesaiPilih = () => { setModePilih(false); setTerpilih(new Set()); };
  const { beritahu, konfirmasi } = useUmpan();

  const { data, isLoading } = useQuery({ queryKey: ['mitra', sampah], queryFn: () => api.get<Mitra[]>(`/mitra${sampah ? '?terhapus=1' : ''}`) });
  const { data: atur } = usePengaturan();

  const lihatId = Number(param.get('lihat')) || null;
  useEffect(() => {
    if (param.get('baru')) { setForm({ status: 'aktif' }); param.delete('baru'); setParam(param, { replace: true }); }
  }, [param, setParam]);

  const daftarKec = useMemo(() => [...new Set((data ?? []).map((m) => m.kecamatan).filter(Boolean) as string[])].sort(), [data]);
  const tersaring = useMemo(() => (data ?? []).filter((m) =>
    (sampah || status === 'semua' || m.status === status) && (!kec || m.kecamatan === kec) &&
    (!q || cocok(`${m.nama} ${m.sobat_id ?? ''} ${m.nik ?? ''} ${m.desa ?? ''} ${m.no_hp ?? ''}`, q))), [data, status, kec, q, sampah]);
  useEffect(() => setHalaman(1), [q, status, kec, sampah]);
  const jumlahHalaman = Math.max(1, Math.ceil(tersaring.length / PER_HALAMAN));
  const hal = Math.min(halaman, jumlahHalaman);
  const tampil = tersaring.slice((hal - 1) * PER_HALAMAN, hal * PER_HALAMAN);
  const kePuncak = useRef<HTMLDivElement>(null);
  const gantiHalaman = (h: number) => { setHalaman(h); kePuncak.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };

  const hitung = (s: string) => (data ?? []).filter((m) => s === 'semua' || m.status === s).length;

  const hapus = async (m: Mitra) => {
    if (!(await konfirmasi({ judul: `Hapus ${m.nama}?`, pesan: 'Mitra dipindahkan ke tempat sampah dan dapat dipulihkan kapan saja.', tombol: 'Hapus', bahaya: true }))) return;
    try {
      await api.del(`/mitra/${m.id}`);
      segarkan();
      beritahu('sukses', <>Mitra <b>{m.nama}</b> dihapus.</>, { urungkan: async () => { await api.post(`/mitra/${m.id}/pulihkan`); segarkan(); } });
    } catch (e) { beritahu('galat', (e as Error).message); }
  };
  const pulihkan = useAksi((m: Mitra) => api.post(`/mitra/${m.id}/pulihkan`), { sukses: (_, m) => `${m.nama} dipulihkan.` });
  const hapusBanyak = async () => {
    const ids = [...terpilih];
    setMenghapus(true);
    try {
      const r = await api.post<{ jumlah: number }>('/mitra/hapus-banyak', { ids });
      segarkan();
      setKonfirmHapus(false);
      selesaiPilih();
      beritahu('sukses', <><b>{r.jumlah}</b> mitra dipindahkan ke tempat sampah.</>, { urungkan: async () => { await api.post('/mitra/pulihkan-banyak', { ids }); segarkan(); } });
    } catch (e) { beritahu('galat', (e as Error).message); } finally { setMenghapus(false); }
  };

  return (
    <div>
      <KepalaHalaman
        judul={sampah ? 'Mitra terhapus' : 'Daftar Mitra'}
        sub={sampah ? 'Mitra yang dihapus dapat dipulihkan dari sini.' : `${data?.filter((m) => m.status === 'aktif').length ?? 0} mitra aktif terdaftar`}
        aksi={sampah ? <Tombol varian="kedua" onClick={() => setSampah(false)}>Kembali ke daftar</Tombol> : <>
          {admin && <Tombol varian={modePilih ? 'lembut' : 'kedua'} ikon={<CheckSquare className="size-4" />} onClick={() => (modePilih ? selesaiPilih() : setModePilih(true))}>{modePilih ? 'Batal pilih' : 'Pilih'}</Tombol>}
          {admin && <Tombol varian="kedua" ikon={<Eraser className="size-4" />} onClick={() => hapusPenugasan('semua')}>Reset penugasan</Tombol>}
          {fitur('mitra_impor') && <Tombol varian="kedua" ikon={<Upload className="size-4" />} onClick={() => setImpor(true)}>Impor Excel</Tombol>}
          {fitur('mitra_ekspor') && <Tombol varian="kedua" ikon={<Download className="size-4" />} onClick={() => unduhFile('/mitra-ekspor').catch((e) => beritahu('galat', e.message))}>Ekspor</Tombol>}
          {fitur('mitra_ubah') && <Tombol ikon={<Plus className="size-4" />} onClick={() => setForm({ status: 'aktif' })}>Tambah Mitra</Tombol>}
        </>}
      />

      <Kartu className="mb-4 flex flex-col gap-3 p-3 md:flex-row md:items-center">
        <KotakCari nilai={q} ubah={setQ} placeholder="Cari nama, SOBAT ID, NIK, desa, atau no HP…" className="flex-1" />
        {!sampah && <Segmen id="status-mitra" nilai={status} ubah={setStatus} opsi={[
          { nilai: 'aktif', label: 'Aktif', jumlah: hitung('aktif') }, { nilai: 'nonaktif', label: 'Nonaktif', jumlah: hitung('nonaktif') }, { nilai: 'semua', label: 'Semua' },
        ]} />}
        {daftarKec.length > 0 && <Pilihan nilai={kec} ubah={setKec} opsi={daftarKec} kosong="Semua kecamatan" className="md:w-52" />}
      </Kartu>

      {isLoading ? <Memuat /> : tersaring.length === 0 ? (
        <Kartu>
          <Kosong ikon={<Users className="size-7" />} judul={data?.length ? 'Tidak ada mitra yang cocok' : sampah ? 'Tempat sampah kosong' : 'Belum ada mitra'}
            pesan={data?.length ? 'Coba ubah kata kunci atau filter.' : sampah ? undefined : 'Tambahkan mitra satu per satu, atau impor sekaligus dari file Excel.'}
            aksi={!data?.length && !sampah && <div className="flex gap-2"><Tombol varian="kedua" onClick={() => setImpor(true)} ikon={<Upload className="size-4" />}>Impor Excel</Tombol><Tombol onClick={() => setForm({ status: 'aktif' })} ikon={<Plus className="size-4" />}>Tambah Mitra</Tombol></div>} />
        </Kartu>
      ) : (
        <>
        <div ref={kePuncak} className="scroll-mt-24" />
        <Kartu className="overflow-hidden">
          <div className="hidden grid-cols-[minmax(0,2.2fr)_minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1.3fr)_88px] gap-4 border-b border-stone-100 bg-stone-50/70 px-5 py-3 text-xs font-bold uppercase tracking-wide text-stone-400 md:grid">
            <span>Mitra</span><span>Wilayah</span><span>Riwayat</span><span>Honor {labelBulan(bulanIni())}</span><span />
          </div>
          <ul className="divide-y divide-stone-100">
            <AnimatePresence initial={false}>
              {tampil.map((m, i) => (
                <motion.li key={m.id} layout="position" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0, transition: { delay: Math.min(i, 15) * 0.02 } }} exit={{ opacity: 0, x: -30, height: 0 }}
                  onClick={() => (modePilih ? balikPilih(m.id) : !sampah && setParam({ lihat: String(m.id) }))}
                  className={cx(modePilih && terpilih.has(m.id) && 'bg-rose-50/60', 'group grid cursor-pointer grid-cols-[1fr_auto] items-center gap-4 px-5 py-3.5 transition-colors hover:bg-brand-50/40 md:grid-cols-[minmax(0,2.2fr)_minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1.3fr)_88px]', sampah && 'cursor-default')}>
                  <div className="flex min-w-0 items-center gap-3">
                    <AnimatePresence initial={false}>
                      {modePilih && (
                        <motion.span initial={{ width: 0, opacity: 0 }} animate={{ width: 'auto', opacity: 1 }} exit={{ width: 0, opacity: 0 }} className="overflow-hidden">
                          <Kotak aktif={terpilih.has(m.id)} ubah={() => balikPilih(m.id)} />
                        </motion.span>
                      )}
                    </AnimatePresence>
                    <Avatar nama={m.nama} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate font-semibold text-stone-800">{m.nama}</span>
                        {m.status === 'nonaktif' && <Lencana>Nonaktif</Lencana>}
                      </div>
                      <div className="truncate text-xs text-stone-400">{[m.sobat_id && `SOBAT ${m.sobat_id}`, m.no_hp].filter(Boolean).join(' · ') || '—'}</div>
                    </div>
                  </div>
                  <div className="hidden min-w-0 text-sm text-stone-600 md:block"><div className="truncate">{m.kecamatan || '—'}</div><div className="truncate text-xs text-stone-400">{m.desa}</div></div>
                  <div className="hidden text-sm md:block"><div className="font-semibold text-stone-700">{m.jumlah_kegiatan ?? 0} kegiatan</div><div className="text-xs text-stone-400">{m.terakhir_bertugas ? `terakhir ${labelBulan(m.terakhir_bertugas)}` : 'belum pernah'}</div></div>
                  <div className="hidden md:block">
                    <div className="angka text-sm font-semibold text-stone-700">{m.honor_bulan_ini ? rupiah(m.honor_bulan_ini) : <span className="text-stone-300">—</span>}</div>
                    {m.rasio_sbml != null && m.honor_bulan_ini ? <Batang nilai={m.rasio_sbml} maks={1} ambang={atur?.ambang_sbml} className="mt-1.5 max-w-36" /> : null}
                  </div>
                  <div className={cx('flex justify-end gap-0.5 md:opacity-0 md:transition md:group-hover:opacity-100', modePilih && 'invisible')} onClick={(e) => e.stopPropagation()}>
                    {sampah ? <Tombol kecil varian="lembut" ikon={<ArchiveRestore className="size-4" />} onClick={() => pulihkan.mutate(m)}>Pulihkan</Tombol> : <>
                      <TombolIkon label="Ubah" onClick={() => setForm(m)}><Pencil className="size-4" /></TombolIkon>
                      <TombolIkon label="Hapus" onClick={() => hapus(m)} className="hover:bg-rose-50 hover:text-rose-600"><Trash2 className="size-4" /></TombolIkon>
                    </>}
                  </div>
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
          <Paginasi halaman={hal} total={tersaring.length} perHalaman={PER_HALAMAN} ubah={gantiHalaman} className="border-t border-stone-100 px-4 py-3 sm:px-5" />
        </Kartu>
        </>
      )}
      {!sampah && <button onClick={() => setSampah(true)} className="mt-4 flex items-center gap-1.5 text-sm font-medium text-stone-400 hover:text-stone-600"><Trash2 className="size-4" /> Lihat mitra yang terhapus</button>}

      <BilahPilihan aktif={modePilih} jumlah={terpilih.size} totalTampil={tersaring.length}
        pilihSemua={() => setTerpilih(new Set(tersaring.map((m) => m.id)))} kosongkan={() => setTerpilih(new Set())} batal={selesaiPilih} hapus={() => setKonfirmHapus(true)}
        aksiLain={<Tombol kecil varian="kedua" disabled={!terpilih.size} ikon={<Eraser className="size-3.5" />} onClick={() => hapusPenugasan((data ?? []).filter((m) => terpilih.has(m.id)).map((m) => ({ id: m.id, nama: m.nama })))}>Hapus penugasan</Tombol>} />
      <JendelaHapusPenugasan buka={bukaTugas} tutup={() => setBukaTugas(false)} mitra={sasaranTugas}
        selesai={sasaranTugas === 'semua' ? undefined : selesaiPilih} />
      <JendelaHapusBanyak buka={konfirmHapus} tutup={() => setKonfirmHapus(false)} jenis="mitra" memuat={menghapus} setuju={hapusBanyak}
        nama={(data ?? []).filter((m) => terpilih.has(m.id)).map((m) => m.nama)}
        keterangan={<>Mitra dipindahkan ke <b>tempat sampah</b> dan masih bisa dipulihkan. Penugasan mereka tidak dihitung selama di tempat sampah. Untuk mengosongkan seluruh data secara permanen, gunakan <b>Pengaturan → Reset data</b>.</>} />
      <FormMitra data={form} tutup={() => setForm(null)} daftarKec={daftarKec} />
      <ImporMitra buka={impor} tutup={() => setImpor(false)} />
      <DetailMitra id={lihatId} tutup={() => { param.delete('lihat'); setParam(param, { replace: true }); }} ubah={(m) => setForm(m)} />
    </div>
  );
}

/* ---------------------------- Formulir mitra ---------------------------- */
export function FormMitra({ data, tutup, daftarKec }: { data: Partial<Mitra> | null; tutup: () => void; daftarKec: string[] }) {
  const [f, setF] = useState<Partial<Mitra>>({});
  useEffect(() => { if (data) setF(data); }, [data]);
  const set = (k: keyof Mitra) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const simpan = useAksi((v: Partial<Mitra>) => (v.id ? api.put(`/mitra/${v.id}`, v) : api.post('/mitra', v)), {
    sukses: (_, v) => (v.id ? 'Data mitra diperbarui.' : `${v.nama} ditambahkan.`), setelah: tutup,
  });
  // NIK & rekening datang tersamar; nilai penuh diambil hanya bila pengguna ingin mengubahnya (tercatat di riwayat)
  const [ambilSensitif, setAmbilSensitif] = useState(false);
  const bukaSensitif = async () => {
    if (!f.id) return;
    setAmbilSensitif(true);
    try {
      const r = await api.get<{ nik: string | null; no_rekening: string | null }>(`/mitra/${f.id}/sensitif`);
      setF((x) => ({ ...x, nik: r.nik, no_rekening: r.no_rekening }));
    } finally { setAmbilSensitif(false); }
  };
  const isianSensitif = (k: 'nik' | 'no_rekening') => {
    const samar = String(f[k] ?? '').includes('•');
    return samar ? (
      <div className="flex gap-2">
        <Masukan readOnly value={f[k] ?? ''} className="font-mono text-stone-500" />
        <Tombol type="button" varian="kedua" memuat={ambilSensitif} ikon={<Eye className="size-4" />} onClick={bukaSensitif}>Ubah</Tombol>
      </div>
    ) : <Masukan inputMode="numeric" value={f[k] ?? ''} onChange={set(k)} />;
  };
  const Bagian = ({ judul }: { judul: string }) => <h3 className="col-span-full mt-2 text-xs font-bold uppercase tracking-wider text-brand-700">{judul}</h3>;
  return (
    <Jendela buka={!!data} tutup={tutup} lebar="max-w-2xl" judul={data?.id ? 'Ubah data mitra' : 'Tambah mitra'} sub="Hanya nama yang wajib diisi. Data lain boleh dilengkapi nanti."
      kaki={<><Tombol varian="kedua" onClick={tutup}>Batal</Tombol><Tombol memuat={simpan.isPending} onClick={() => simpan.mutate(f)}>Simpan</Tombol></>}>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); simpan.mutate(f); }}>
        <Bagian judul="Identitas" />
        <Kolom label="Nama lengkap" wajib className="sm:col-span-2"><Masukan autoFocus value={f.nama ?? ''} onChange={set('nama')} /></Kolom>
        <Kolom label="SOBAT ID"><Masukan value={f.sobat_id ?? ''} onChange={set('sobat_id')} /></Kolom>
        <Kolom label="NIK">{isianSensitif('nik')}</Kolom>
        <Kolom label="Jenis kelamin">
          <Segmen id="jk" nilai={(f.jenis_kelamin ?? '') as string} ubah={(v) => setF({ ...f, jenis_kelamin: v })} opsi={[{ nilai: 'Laki-laki', label: 'Laki-laki' }, { nilai: 'Perempuan', label: 'Perempuan' }]} />
        </Kolom>
        <Kolom label="Pekerjaan"><Masukan value={f.pekerjaan ?? ''} onChange={set('pekerjaan')} /></Kolom>
        <Bagian judul="Kontak & alamat" />
        <Kolom label="No HP / WhatsApp"><Masukan inputMode="tel" value={f.no_hp ?? ''} onChange={set('no_hp')} /></Kolom>
        <Kolom label="Email"><Masukan type="email" value={f.email ?? ''} onChange={set('email')} /></Kolom>
        <Kolom label="Alamat lengkap" className="sm:col-span-2" petunjuk="Dipakai di SPK & BAST."><Masukan value={f.alamat ?? ''} onChange={set('alamat')} /></Kolom>
        <Kolom label="Kecamatan">
          <IsianSaran nilai={f.kecamatan ?? ''} ubah={(v) => setF((x) => ({ ...x, kecamatan: v }))} saran={daftarKec} />
        </Kolom>
        <Kolom label="Desa / kelurahan"><Masukan value={f.desa ?? ''} onChange={set('desa')} /></Kolom>
        <Bagian judul="Pembayaran" />
        <Kolom label="Bank"><Masukan value={f.bank ?? ''} onChange={set('bank')} placeholder="mis. BRI" /></Kolom>
        <Kolom label="No rekening">{isianSensitif('no_rekening')}</Kolom>
        <Bagian judul="Lainnya" />
        <div className="sm:col-span-2"><Saklar aktif={f.status !== 'nonaktif'} ubah={(v) => setF({ ...f, status: v ? 'aktif' : 'nonaktif' })} label={f.status !== 'nonaktif' ? 'Mitra aktif — muncul saat memilih petugas' : 'Mitra nonaktif — tidak muncul saat memilih petugas'} /></div>
        <Kolom label="Catatan" className="sm:col-span-2"><textarea className="input min-h-20" value={f.catatan ?? ''} onChange={set('catatan')} /></Kolom>
        <button type="submit" className="hidden" />
      </form>
    </Jendela>
  );
}

/* ---------------------------- Impor dari Excel ---------------------------- */
type RincianImpor = { baris: number; aksi: 'baru' | 'ubah' | 'lewati'; nama: string; sobat_id: string | null; perubahan?: { kolom: string; lama: string | null; baru: string | null }[]; kecamatan?: string | null; no_hp?: string | null; catatan?: string };
type PratinjauImpor = { total: number; baru: number; diperbarui: number; tetap: number; dilewati: number; rincian: RincianImpor[] };
const LABEL_KOLOM_MITRA: Record<string, string> = {
  sobat_id: 'SOBAT ID', nama: 'Nama', nik: 'NIK', jenis_kelamin: 'Jenis kelamin', pekerjaan: 'Pekerjaan', alamat: 'Alamat', kecamatan: 'Kecamatan',
  desa: 'Desa', no_hp: 'No HP', email: 'Email', bank: 'Bank', no_rekening: 'No rekening', status: 'Status', catatan: 'Catatan',
};

/** Impor mitra dua langkah: pratinjau (tidak menyimpan apa pun) → terapkan. */
function ImporMitra({ buka, tutup }: { buka: boolean; tutup: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [pratinjau, setPratinjau] = useState<PratinjauImpor | null>(null);
  const [tab, setTab] = useState<'baru' | 'ubah' | 'lewati'>('baru');
  const [cari, setCari] = useState('');
  const [hasil, setHasil] = useState<{ baru: number; diperbarui: number; tetap: number; dilewati: number } | null>(null);
  const { beritahu } = useUmpan();
  const lihat = useAksi((f: File) => kirimFile<PratinjauImpor>('/mitra-impor', f, { pratinjau: '1' }), {
    setelah: (r) => { setPratinjau(r); setTab(r.baru ? 'baru' : r.diperbarui ? 'ubah' : 'lewati'); },
  });
  const terapkan = useAksi((f: File) => kirimFile<{ baru: number; diperbarui: number; tetap: number; dilewati: number }>('/mitra-impor', f), { setelah: (r) => setHasil(r) });
  useEffect(() => { if (!buka) { setFile(null); setPratinjau(null); setHasil(null); setCari(''); } }, [buka]);
  const daftar = (pratinjau?.rincian ?? []).filter((r) => r.aksi === tab && (!cari || cocok(`${r.nama} ${r.sobat_id ?? ''}`, cari)));
  const ganda = (pratinjau?.rincian ?? []).filter((r) => r.catatan?.startsWith('SOBAT ID sama')).length;

  const kaki = hasil ? <Tombol onClick={tutup}>Selesai</Tombol>
    : pratinjau ? <>
        <Tombol varian="kedua" onClick={() => setPratinjau(null)}>Ganti file</Tombol>
        <Tombol memuat={terapkan.isPending} disabled={!pratinjau.baru && !pratinjau.diperbarui} onClick={() => file && terapkan.mutate(file)} ikon={<Upload className="size-4" />}>
          Terapkan ({pratinjau.baru} baru, {pratinjau.diperbarui} diperbarui)
        </Tombol>
      </>
    : <><Tombol varian="kedua" onClick={tutup}>Batal</Tombol><Tombol disabled={!file} memuat={lihat.isPending} onClick={() => file && lihat.mutate(file)}>Lihat pratinjau</Tombol></>;

  return (
    <Jendela buka={buka} tutup={tutup} lebar={pratinjau && !hasil ? 'max-w-5xl' : 'max-w-lg'} judul="Impor mitra dari Excel / CSV"
      sub={pratinjau && !hasil ? 'Pratinjau — belum ada yang disimpan. Periksa dulu, lalu tekan Terapkan.' : 'Mitra dengan SOBAT ID/NIK yang sama diperbarui, sisanya ditambahkan. Nama sama dengan SOBAT ID berbeda dianggap orang lain.'}
      kaki={kaki}>
      <AnimatePresence mode="wait">
        {hasil ? (
          <motion.div key="hasil" initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} className="grid grid-cols-3 gap-3 text-center">
            {[['Mitra baru', hasil.baru, 'text-brand-700'], ['Diperbarui', hasil.diperbarui, 'text-sky-700'], ['Tidak berubah', hasil.tetap, 'text-stone-500']].map(([l, n, w]) => (
              <div key={l as string} className="rounded-2xl bg-stone-50 p-4"><div className={cx('text-3xl font-extrabold', w as string)}>{n}</div><div className="text-sm text-stone-500">{l}</div></div>
            ))}
          </motion.div>
        ) : pratinjau ? (
          <motion.div key="pratinjau" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-4">
            <div className="grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
              {[['Baru', pratinjau.baru, 'text-brand-700'], ['Diperbarui', pratinjau.diperbarui, 'text-sky-700'], ['Tidak berubah', pratinjau.tetap, 'text-stone-500'], ['Dilewati', pratinjau.dilewati, 'text-rose-600']].map(([l, n, w]) => (
                <div key={l as string} className="rounded-2xl bg-stone-50 p-3"><div className={cx('text-2xl font-extrabold', w as string)}>{(n as number).toLocaleString('id-ID')}</div><div className="text-xs text-stone-500">{l}</div></div>
              ))}
            </div>
            <p className="text-xs text-stone-500">{pratinjau.total.toLocaleString('id-ID')} baris terbaca. Kolom kosong di file tidak menghapus data yang sudah ada.
              {ganda > 0 && <b className="text-amber-700"> {ganda} baris memakai SOBAT ID yang sudah muncul di baris lain file ini — baris terakhir yang dipakai.</b>}</p>
            <div className="flex flex-wrap items-center gap-2">
              <Segmen id="tab-impor" kecil nilai={tab} ubah={setTab} opsi={[
                { nilai: 'baru', label: 'Baru', jumlah: pratinjau.baru }, { nilai: 'ubah', label: 'Diperbarui', jumlah: pratinjau.diperbarui }, { nilai: 'lewati', label: 'Dilewati', jumlah: pratinjau.dilewati },
              ]} />
              <KotakCari nilai={cari} ubah={setCari} placeholder="Cari nama / SOBAT ID…" className="min-w-0 flex-1" />
            </div>
            <div className="max-h-96 overflow-auto rounded-2xl border border-stone-100">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="sticky top-0 z-10 bg-stone-50 text-[11px] font-semibold uppercase tracking-wide text-stone-500">
                  <tr>
                    <th className="w-14 px-3 py-2">Baris</th>
                    <th className="px-3 py-2">Nama</th>
                    <th className="px-3 py-2">SOBAT ID</th>
                    {tab === 'baru' && <><th className="px-3 py-2">Kecamatan</th><th className="px-3 py-2">No HP</th></>}
                    {tab === 'ubah' && <><th className="px-3 py-2">Kolom</th><th className="px-3 py-2">Data lama</th><th className="px-3 py-2">Data baru</th></>}
                    {tab === 'lewati' && <th className="px-3 py-2">Alasan</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {!daftar.length && <tr><td colSpan={6} className="p-6 text-center text-stone-400">Tidak ada baris.</td></tr>}
                  {daftar.slice(0, 300).map((r) => {
                    const ubah = r.perubahan?.length ? r.perubahan : [null];
                    return ubah.map((p, j) => (
                      <tr key={`${r.baris}-${j}`} className={cx('align-top', r.catatan && 'bg-amber-50/60')}>
                        {j === 0 && <>
                          <td rowSpan={ubah.length} className="px-3 py-2 tabular-nums text-stone-400">{r.baris}</td>
                          <td rowSpan={ubah.length} className="px-3 py-2 font-semibold text-stone-800">{r.nama || '(tanpa nama)'}
                            {r.catatan && <div className="mt-0.5 text-xs font-normal text-amber-700">{r.catatan}</div>}</td>
                          <td rowSpan={ubah.length} className="px-3 py-2 tabular-nums text-stone-600">{r.sobat_id ?? '—'}</td>
                        </>}
                        {tab === 'baru' && <><td className="px-3 py-2 text-stone-600">{r.kecamatan ?? '—'}</td><td className="px-3 py-2 tabular-nums text-stone-600">{r.no_hp ?? '—'}</td></>}
                        {tab === 'ubah' && p && <>
                          <td className="px-3 py-2 text-stone-600">{LABEL_KOLOM_MITRA[p.kolom] ?? p.kolom}</td>
                          <td className="px-3 py-2 text-rose-600">{p.lama ?? <span className="text-stone-400">kosong</span>}</td>
                          <td className="px-3 py-2 text-emerald-700">{p.baru ?? <span className="text-stone-400">kosong</span>}</td>
                        </>}
                        {tab === 'lewati' && <td className="px-3 py-2 text-stone-600">{r.catatan ?? 'Nama kosong'}</td>}
                      </tr>
                    ));
                  })}
                </tbody>
              </table>
              {daftar.length > 300 && <p className="p-3 text-center text-xs text-stone-400">…dan {daftar.length - 300} mitra lainnya (pakai pencarian).</p>}
            </div>
          </motion.div>
        ) : (
          <motion.div key="form" className="space-y-4">
            <ol className="space-y-1.5 text-sm text-stone-600">
              <li>1. Unduh <button className="font-semibold text-brand-700 underline" onClick={() => unduhFile('/mitra-impor/contoh').catch((e) => beritahu('galat', e.message))}>contoh file Excel</button>, atau pakai file Anda sendiri (Excel .xlsx atau CSV, mis. ekspor mitra dari SOBAT).</li>
              <li>2. Pastikan ada baris judul kolom. Minimal ada kolom <b>Nama</b>; sebaiknya ada <b>SOBAT ID</b>.</li>
              <li>3. Tekan <b>Lihat pratinjau</b> untuk melihat mitra yang akan ditambah dan diperbarui sebelum disimpan.</li>
            </ol>
            <AreaUnggah terima=".xlsx,.csv" file={file} pilih={setFile} teks="Pilih file Excel (.xlsx) atau CSV (.csv)" />
          </motion.div>
        )}
      </AnimatePresence>
    </Jendela>
  );
}

/* ---------------------------- Detail mitra (laci samping) ---------------------------- */
type DataDetail = {
  mitra: Mitra;
  tugas: { id: number; kegiatan_id: number; kegiatan: string; bulan_honor: string; bulan_kegiatan: string; satuan: string; peran: string; volume: number; tarif: number; honor: number; tanggal_mulai: string; tanggal_selesai: string }[];
  sbml: Record<string, Record<string, number>>;
  ambang: number;
};
function DetailMitra({ id, tutup, ubah }: { id: number | null; tutup: () => void; ubah: (m: Mitra) => void }) {
  const { data } = useQuery({ queryKey: ['mitra-detail', id], queryFn: () => api.get<DataDetail>(`/mitra/${id}`), enabled: !!id });
  const perBulan = useMemo(() => {
    const g = new Map<string, DataDetail['tugas']>();
    for (const t of data?.tugas ?? []) g.set(t.bulan_kegiatan, [...(g.get(t.bulan_kegiatan) ?? []), t]);
    return [...g.entries()];
  }, [data]);
  const m = data?.mitra;
  const total = (data?.tugas ?? []).reduce((s, t) => s + t.honor, 0);
  // NIK & rekening lengkap hanya ditampilkan bila diminta (setiap akses tercatat di riwayat)
  const [sensitif, setSensitif] = useState<{ nik: string | null; no_rekening: string | null } | null>(null);
  const [memuatSensitif, setMemuatSensitif] = useState(false);
  useEffect(() => setSensitif(null), [id]);
  const tampilkanSensitif = async () => {
    if (!m) return;
    setMemuatSensitif(true);
    try { setSensitif(await api.get(`/mitra/${m.id}/sensitif`)); } finally { setMemuatSensitif(false); }
  };
  const pengamat = useSaya().data?.pengguna?.peran === 'pengamat';
  const nik = sensitif ? sensitif.nik : m?.nik;
  const rekening = sensitif ? sensitif.no_rekening : m?.no_rekening;

  return (
    <LaciDetail buka={!!id} tutup={tutup}>
      {!m ? <Memuat /> : (
        <div>
          <div className="bg-gradient-to-br from-brand-50 to-amber-50/50 px-6 pb-6 pt-10">
            <div className="flex items-center gap-4">
              <Avatar nama={m.nama} besar />
              <div className="min-w-0">
                <h2 className="text-xl font-extrabold text-stone-900">{m.nama}</h2>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  <Lencana warna={m.status === 'aktif' ? 'hijau' : 'abu'} titik>{m.status === 'aktif' ? 'Aktif' : 'Nonaktif'}</Lencana>
                  {m.sobat_id && <Lencana>SOBAT {m.sobat_id}</Lencana>}
                </div>
              </div>
            </div>
            <div className="mt-5 flex flex-wrap gap-2">
              <Tombol kecil varian="kedua" ikon={<Pencil className="size-3.5" />} onClick={() => ubah(m)}>Ubah data</Tombol>
              <Link to={`/dokumen?bulan=${bulanIni()}&mitra=${m.id}`}><Tombol kecil varian="kedua" ikon={<FileSignature className="size-3.5" />}>Buat SPK/BAST</Tombol></Link>
              {m.no_hp && <a href={`https://wa.me/${m.no_hp.replace(/\D/g, '').replace(/^0/, '62')}`} target="_blank" rel="noreferrer"><Tombol kecil varian="kedua" ikon={<Phone className="size-3.5" />}>WhatsApp</Tombol></a>}
            </div>
          </div>
          <div className="grid gap-x-6 gap-y-3 px-6 py-5 text-sm sm:grid-cols-2">
            {[
              [<MapPin key="a" className="size-4" />, 'Alamat', [m.alamat, m.desa, m.kecamatan].filter(Boolean).join(', ')],
              [<Phone key="b" className="size-4" />, 'No HP', m.no_hp], [<Mail key="c" className="size-4" />, 'Email', m.email],
              [<Wallet key="d" className="size-4" />, 'Rekening', [m.bank, rekening].filter(Boolean).join(' · ')],
              [<Users key="e" className="size-4" />, 'NIK / JK', [nik, m.jenis_kelamin].filter(Boolean).join(' · ')],
              [<CalendarDays key="f" className="size-4" />, 'Pekerjaan', m.pekerjaan],
            ].map(([ik, l, v], i) => (
              <div key={i} className="flex gap-3"><span className="mt-0.5 text-stone-400">{ik}</span><div><div className="text-xs text-stone-400">{l}</div><div className="font-medium text-stone-700">{v || '—'}</div></div></div>
            ))}
            {(m.nik || m.no_rekening) && !pengamat && (
              <div className="sm:col-span-2">
                {sensitif
                  ? <button onClick={() => setSensitif(null)} className="flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-700"><EyeOff className="size-3.5" /> Sembunyikan NIK & rekening</button>
                  : <button onClick={tampilkanSensitif} disabled={memuatSensitif} className="flex items-center gap-1.5 text-xs font-semibold text-brand-700 hover:underline disabled:opacity-50"><Eye className="size-3.5" /> Tampilkan NIK & rekening lengkap</button>}
                <p className="mt-0.5 text-[11px] text-stone-400">Data pribadi ditampilkan tersamar. Setiap kali ditampilkan lengkap, tercatat di riwayat aktivitas.</p>
              </div>
            )}
            {m.catatan && <p className="rounded-xl bg-amber-50 p-3 text-amber-900 sm:col-span-2">{m.catatan}</p>}
          </div>
          <div className="border-t border-stone-100 px-6 py-5">
            <div className="mb-4 flex items-end justify-between">
              <h3 className="font-bold text-stone-900">Riwayat penugasan</h3>
              <span className="text-sm text-stone-500">Total {rupiah(total)}</span>
            </div>
            {perBulan.length === 0 ? <p className="rounded-2xl bg-stone-50 py-8 text-center text-sm text-stone-400">Belum pernah ditugaskan.</p> : (
              <div className="space-y-4">
                {perBulan.map(([b, tg], i) => {
                  const sub = tg.reduce((s, t) => s + t.honor, 0);
                  const sbmlTahun = data?.sbml[b.slice(0, 4)] ?? {};
                  const per = jumlahPerPeran(tg);
                  const terburuk = statusTerburuk(per, sbmlTahun, data?.ambang ?? 80);
                  return (
                    <motion.div key={b} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }} className="rounded-2xl border border-stone-100 p-4">
                      <div className="mb-2 flex items-center justify-between">
                        <Link to={`/rekap?bulan=${b}`} className="font-semibold text-stone-800 hover:text-brand-700">Kegiatan {labelBulan(b)}</Link>
                        <span className={cx('angka text-sm font-bold', terburuk.status === 'lewat' ? 'text-rose-600' : 'text-stone-700')}>{rupiah(sub)}</span>
                      </div>
                      <div className="mb-3 space-y-1.5">
                        {Object.entries(per).map(([p, v]) => {
                          const bts = sbmlTahun[p];
                          const st = statusSbml(v, bts, data?.ambang ?? 80);
                          return (
                            <div key={p}>
                              <div className="flex justify-between text-[11px]">
                                <span className="font-semibold text-stone-500">{p}</span>
                                <span className={cx('angka', st === 'lewat' ? 'font-semibold text-rose-600' : st === 'dekat' ? 'font-semibold text-amber-600' : 'text-stone-400')}>
                                  {rupiah(v)}{bts ? ` / SBML ${rupiah(bts)} (${persen(v, bts)}%)` : ' · SBML belum diatur'}
                                </span>
                              </div>
                              <Batang nilai={v} maks={bts} ambang={data?.ambang} className="mt-0.5" />
                            </div>
                          );
                        })}
                      </div>
                      <ul className="space-y-1.5">
                        {tg.map((t) => (
                          <li key={t.id} className="flex items-center justify-between gap-3 text-sm">
                            <Link to={`/kegiatan/${t.kegiatan_id}`} className="min-w-0 truncate text-stone-600 hover:text-brand-700">
                              <span className="font-medium text-stone-800">{t.kegiatan}</span> · {t.peran}
                            </Link>
                            <span className="angka shrink-0 text-xs text-stone-500">{t.volume} {t.satuan} · {rupiah(t.honor)} · dibayar {labelBulan(t.bulan_honor)}</span>
                          </li>
                        ))}
                      </ul>
                    </motion.div>
                  );
                })}
              </div>
            )}
            <p className="mt-4 text-xs text-stone-400">Terdaftar sejak {tanggal((m as unknown as { dibuat: string }).dibuat)}</p>
          </div>
        </div>
      )}
    </LaciDetail>
  );
}

