import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { ArrowSquareIn, Buildings, ChartBar, ClockCounterClockwise, Key, Plus, SignIn, UsersThree } from '@phosphor-icons/react';
import { Check, Copy, Link2, LogOut, MessageCircle, Pencil, Power, Unplug, Wallet } from 'lucide-react';
import { api } from '../lib/api';
import { useAksi } from '../lib/hooks';
import type { Pengguna } from '../lib/types';
import { useUmpan } from '../components/umpan';
import { Avatar, Jendela, Kartu, Kolom, Lencana, Masukan, Memuat, Segmen, Tombol, cx } from '../components/ui';
import { Kredit } from '../components/Kredit';
import { Jam } from '../components/Jam';

/**
 * KONSOL MASTER
 * Hierarki: Master (1 akun) → Admin satker → Operator / Pengamat.
 * Master mengelola daftar satker (buat, ganti nama, aktif/nonaktif, undang admin), melihat statistik,
 * dan bisa "Masuk" ke satker mana pun dengan kendali penuh (tercatat atas nama Master).
 */
type SatkerRingkas = {
  id: number; kode: string; nama: string; status: 'aktif' | 'nonaktif'; dibuat: string;
  pengguna: number; admin: number; menunggu: number; undangan: number; mitra: number; kegiatan: number; penugasan: number;
  sesi_aktif: number; terakhir_masuk: string | null; ukuran_mb: number;
};
type Ringkasan = { pemilik: { nama: string; username: string }; satker: SatkerRingkas[] };
type LogMasuk = { id: number; waktu: string; username: string; ip: string | null; hasil: string; satker: string | null };
type Riwayat = { id: number; waktu: string; pemilik: string; aksi: string; detail: string | null };
type Tab = 'satker' | 'pok' | 'masuk' | 'riwayat' | 'akun';

const tautanUndangan = (token: string) => `${window.location.origin}/?undangan=${token}`;

export function KonsolPemilik({ pengguna }: { pengguna: Pengguna }) {
  const [tab, setTab] = useState<Tab>('satker');
  const [keluarProses, setKeluarProses] = useState(false);
  const keluar = async () => {
    setKeluarProses(true);
    try { await api.post('/auth/keluar'); } catch { /* tetap keluar */ }
    window.location.replace('/');
  };
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-30 border-b border-stone-200/70 bg-white/80 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3 sm:px-6">
          <img src="/logo.svg" alt="" className="size-9" />
          <div className="min-w-0 flex-1">
            <div className="text-[16px] font-extrabold leading-tight tracking-tight text-stone-900">Seemitra <span className="text-brand-600">Lite</span></div>
            <div className="text-xs font-medium text-stone-400">Konsol Master</div>
          </div>
          <div className="hidden sm:block"><Jam /></div>
          <div className="flex items-center gap-2 rounded-2xl bg-white py-1.5 pl-1.5 pr-1 shadow-lembut">
            <Avatar nama={pengguna.nama} />
            <div className="hidden min-w-0 sm:block">
              <div className="max-w-[9rem] truncate text-sm font-bold text-stone-800">{pengguna.nama}</div>
              <div className="text-xs text-stone-400">Master</div>
            </div>
            <button onClick={keluar} disabled={keluarProses} title="Keluar" className="rounded-lg p-2 text-stone-400 transition hover:bg-rose-50 hover:text-rose-600"><LogOut className="size-4" /></button>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6">
        <div className="mb-5 overflow-x-auto">
          <Segmen id="tab-pemilik" nilai={tab} ubah={setTab} opsi={[
            { nilai: 'satker', label: 'Satker' }, { nilai: 'pok', label: 'Auto POK' }, { nilai: 'masuk', label: 'Catatan masuk' },
            { nilai: 'riwayat', label: 'Riwayat Master' }, { nilai: 'akun', label: 'Akun saya' },
          ]} />
        </div>
        {tab === 'satker' && <TabSatker />}
        {tab === 'pok' && <TabAutoPok />}
        {tab === 'masuk' && <TabLogMasuk />}
        {tab === 'riwayat' && <TabRiwayat />}
        {tab === 'akun' && <TabAkun />}
      </main>
      <Kredit className="mx-auto w-full max-w-6xl border-t border-stone-200/70 px-4 py-5 sm:px-6" />
    </div>
  );
}

/* ---------------------------- Satker ---------------------------- */
function TabSatker() {
  const { data, isLoading } = useQuery({ queryKey: ['pemilik', 'ringkasan'], queryFn: () => api.get<Ringkasan>('/pemilik/ringkasan'), refetchInterval: 60_000 });
  const [buatBaru, setBuatBaru] = useState(false);
  const [ubah, setUbah] = useState<SatkerRingkas | null>(null);
  const [undang, setUndang] = useState<SatkerRingkas | null>(null);
  const { konfirmasi } = useUmpan();
  const masuk = useAksi((s: SatkerRingkas) => api.post('/pemilik/masuk-satker', { id: s.id }), { setelah: () => window.location.replace('/') });
  const status = useAksi((a: { s: SatkerRingkas; status: 'aktif' | 'nonaktif' }) => api.put(`/pemilik/satker/${a.s.id}`, { status: a.status }), {
    sukses: (_r, a) => (a.status === 'aktif' ? `${a.s.nama} diaktifkan kembali.` : `${a.s.nama} dinonaktifkan. Semua penggunanya sudah dikeluarkan.`),
  });
  if (isLoading || !data) return <Memuat />;
  const total = data.satker.reduce((t, s) => ({ pengguna: t.pengguna + s.pengguna, mitra: t.mitra + s.mitra, sesi: t.sesi + s.sesi_aktif }), { pengguna: 0, mitra: 0, sesi: 0 });
  const kartuAngka = [
    { label: 'Satker', nilai: data.satker.length, sub: `${data.satker.filter((s) => s.status === 'aktif').length} aktif`, ikon: Buildings },
    { label: 'Pengguna', nilai: total.pengguna, sub: 'akun aktif di semua satker', ikon: UsersThree },
    { label: 'Mitra terdaftar', nilai: total.mitra, sub: 'di semua satker', ikon: ChartBar },
    { label: 'Sedang masuk', nilai: total.sesi, sub: 'sesi aktif saat ini', ikon: SignIn },
  ];
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-stone-900">Halo, {data.pemilik.nama.split(' ')[0]} 👋</h1>
          <p className="text-sm text-stone-500">Setiap satker punya database sendiri — data tidak tercampur dan tidak saling memperlambat. Tekan <b>Masuk</b> untuk mengelola satker sebagai Master.</p>
        </div>
        <Tombol ikon={<Plus className="size-4" weight="bold" />} onClick={() => setBuatBaru(true)}>Tambah satker</Tombol>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kartuAngka.map((k, i) => (
          <Kartu key={k.label} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04 }} className="p-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-stone-500"><k.ikon className="size-4 text-brand-600" weight="duotone" />{k.label}</div>
            <div className="mt-1 text-2xl font-extrabold text-stone-900">{k.nilai.toLocaleString('id-ID')}</div>
            <div className="text-xs text-stone-400">{k.sub}</div>
          </Kartu>
        ))}
      </div>
      {!data.satker.length ? (
        <Kartu className="p-8 text-center text-sm text-stone-500">Belum ada satker. Tekan <b>Tambah satker</b> untuk membuat yang pertama.</Kartu>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {data.satker.map((s, i) => (
            <Kartu key={s.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 + i * 0.03 }} className={cx('p-4', s.status !== 'aktif' && 'opacity-70')}>
              <div className="flex items-start gap-3">
                <div className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-50 font-mono text-sm font-bold text-brand-700">{s.kode}</div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="truncate font-bold text-stone-900">{s.nama}</h3>
                    <Lencana warna={s.status === 'aktif' ? 'hijau' : 'abu'} titik>{s.status === 'aktif' ? 'Aktif' : 'Nonaktif'}</Lencana>
                    {s.admin === 0 && <Lencana warna="kuning">Belum ada admin</Lencana>}
                  </div>
                  <p className="mt-0.5 text-xs text-stone-400">Masuk terakhir: {s.terakhir_masuk ?? 'belum pernah'} · {s.ukuran_mb.toLocaleString('id-ID')} MB</p>
                </div>
              </div>
              <dl className="mt-3 grid grid-cols-4 gap-2 text-center">
                {[['Pengguna', s.pengguna], ['Mitra', s.mitra], ['Kegiatan', s.kegiatan], ['Sedang masuk', s.sesi_aktif]].map(([l, n]) => (
                  <div key={l} className="rounded-xl bg-stone-50 px-1 py-2">
                    <dt className="text-[11px] text-stone-400">{l}</dt>
                    <dd className="font-bold text-stone-800">{Number(n).toLocaleString('id-ID')}</dd>
                  </div>
                ))}
              </dl>
              {(s.menunggu > 0 || s.undangan > 0) && (
                <p className="mt-2 text-xs text-stone-500">{s.menunggu > 0 && `${s.menunggu} pendaftar menunggu persetujuan admin. `}{s.undangan > 0 && `${s.undangan} undangan belum dipakai.`}</p>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                <Tombol kecil ikon={<ArrowSquareIn className="size-3.5" weight="bold" />} memuat={masuk.isPending && masuk.variables?.id === s.id} onClick={() => masuk.mutate(s)}>Masuk</Tombol>
                <Tombol kecil varian="lembut" ikon={<Link2 className="size-3.5" />} disabled={s.status !== 'aktif'} onClick={() => setUndang(s)}>Undang admin</Tombol>
                <Tombol kecil varian="hantu" ikon={<Pencil className="size-3.5" />} onClick={() => setUbah(s)}>Ganti nama</Tombol>
                {s.status === 'aktif' ? (
                  <Tombol kecil varian="hantu" className="text-rose-600 hover:bg-rose-50" ikon={<Power className="size-3.5" />}
                    onClick={async () => (await konfirmasi({ judul: `Nonaktifkan ${s.nama}?`, pesan: 'Semua pengguna satker ini langsung keluar dan tidak bisa masuk sampai diaktifkan lagi. Data tetap aman tersimpan.', tombol: 'Nonaktifkan', bahaya: true })) && status.mutate({ s, status: 'nonaktif' })}>Nonaktifkan</Tombol>
                ) : (
                  <Tombol kecil varian="kedua" ikon={<Power className="size-3.5" />} onClick={() => status.mutate({ s, status: 'aktif' })}>Aktifkan</Tombol>
                )}
              </div>
            </Kartu>
          ))}
        </div>
      )}
      <JendelaSatkerBaru buka={buatBaru} tutup={() => setBuatBaru(false)} />
      <JendelaGantiNama satker={ubah} tutup={() => setUbah(null)} />
      <JendelaUndangAdmin satker={undang} tutup={() => setUndang(null)} />
    </div>
  );
}

/** Tautan undangan + tombol salin / kirim WhatsApp */
function KotakTautan({ token, untuk, satker }: { token: string; untuk: string; satker: string }) {
  const tautan = tautanUndangan(token);
  const [tersalin, setTersalin] = useState(false);
  const { beritahu } = useUmpan();
  const salin = async () => {
    try { await navigator.clipboard.writeText(tautan); setTersalin(true); beritahu('sukses', 'Tautan disalin.'); }
    catch { beritahu('galat', 'Tidak bisa menyalin otomatis. Tekan lama pada tautan lalu pilih Salin.'); }
  };
  const pesan = `Halo${untuk ? ' ' + untuk : ''}, berikut tautan untuk membuat akun ADMIN Seemitra Lite ${satker} (berlaku 72 jam, hanya bisa dipakai sekali):\n${tautan}`;
  return (
    <div className="space-y-3">
      <p className="text-sm text-stone-600">Kirim tautan ini ke calon admin satker. Tautan hanya ditampilkan <b>sekali</b>, berlaku 72 jam.</p>
      <div className="select-all break-all rounded-xl bg-stone-50 p-3 font-mono text-xs text-stone-700">{tautan}</div>
      <div className="flex flex-wrap gap-2">
        <Tombol varian="kedua" ikon={tersalin ? <Check className="size-4" /> : <Copy className="size-4" />} onClick={salin}>{tersalin ? 'Tersalin' : 'Salin tautan'}</Tombol>
        <a href={`https://wa.me/?text=${encodeURIComponent(pesan)}`} target="_blank" rel="noreferrer">
          <Tombol varian="lembut" ikon={<MessageCircle className="size-4" />}>Kirim lewat WhatsApp</Tombol>
        </a>
      </div>
    </div>
  );
}

function JendelaSatkerBaru({ buka, tutup }: { buka: boolean; tutup: () => void }) {
  const kosong = { kode: '', nama: '', admin_nama: '', admin_username: '' };
  const [f, setF] = useState(kosong);
  const [hasil, setHasil] = useState<{ token: string; nama: string } | null>(null);
  const simpan = useAksi(() => api.post<{ token: string }>('/pemilik/satker', f), {
    sukses: `Satker ${f.kode} dibuat.`, setelah: (r) => setHasil({ token: r.token, nama: f.nama }),
  });
  const selesai = () => { tutup(); setF(kosong); setHasil(null); };
  return (
    <Jendela buka={buka} tutup={selesai} judul={hasil ? 'Satker siap dipakai' : 'Tambah satker'} sub={hasil ? hasil.nama : 'Database & folder satker dibuat terpisah dari satker lain.'}
      kaki={hasil ? <Tombol onClick={selesai}>Selesai</Tombol> : <>
        <Tombol varian="hantu" onClick={selesai}>Batal</Tombol>
        <Tombol memuat={simpan.isPending} disabled={!/^\d{4}$/.test(f.kode) || f.nama.trim().length < 3} onClick={() => simpan.mutate(undefined)}>Buat satker</Tombol>
      </>}>
      {hasil ? <KotakTautan token={hasil.token} untuk={f.admin_nama} satker={hasil.nama} /> : (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-[8rem_1fr]">
            <Kolom label="Kode satker" wajib petunjuk="4 angka, mis. 1220">
              <Masukan autoFocus inputMode="numeric" maxLength={4} value={f.kode} onChange={(e) => setF({ ...f, kode: e.target.value.replace(/\D/g, '') })} className="font-mono" />
            </Kolom>
            <Kolom label="Nama satker" wajib>
              <Masukan value={f.nama} maxLength={120} onChange={(e) => setF({ ...f, nama: e.target.value })} placeholder="mis. BPS Kabupaten Tapanuli Selatan" />
            </Kolom>
          </div>
          <div className="rounded-2xl border border-stone-200/70 p-4">
            <p className="mb-3 text-sm font-semibold text-stone-700">Admin pertama satker <span className="font-normal text-stone-400">(tautan undangan dibuat otomatis)</span></p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Kolom label="Nama admin"><Masukan value={f.admin_nama} maxLength={100} onChange={(e) => setF({ ...f, admin_nama: e.target.value })} /></Kolom>
              <Kolom label="Username admin" petunjuk="Boleh dikosongkan — admin memilih sendiri.">
                <Masukan value={f.admin_username} maxLength={30} onChange={(e) => setF({ ...f, admin_username: e.target.value.replace(/\s/g, '') })} className="font-mono" />
              </Kolom>
            </div>
          </div>
        </div>
      )}
    </Jendela>
  );
}

function JendelaGantiNama({ satker, tutup }: { satker: SatkerRingkas | null; tutup: () => void }) {
  const [nama, setNama] = useState('');
  const [untuk, setUntuk] = useState<number | null>(null);
  if (satker && untuk !== satker.id) { setUntuk(satker.id); setNama(satker.nama); }
  const simpan = useAksi(() => api.put(`/pemilik/satker/${satker!.id}`, { nama }), { sukses: 'Nama satker diperbarui.', setelah: tutup });
  return (
    <Jendela buka={!!satker} tutup={() => { tutup(); setUntuk(null); }} judul="Ganti nama satker" sub={satker ? `Kode ${satker.kode} (kode tidak bisa diubah)` : ''}
      kaki={<><Tombol varian="hantu" onClick={tutup}>Batal</Tombol><Tombol memuat={simpan.isPending} disabled={nama.trim().length < 3} onClick={() => simpan.mutate(undefined)}>Simpan</Tombol></>}>
      <Kolom label="Nama satker" wajib><Masukan autoFocus value={nama} maxLength={120} onChange={(e) => setNama(e.target.value)} /></Kolom>
    </Jendela>
  );
}

function JendelaUndangAdmin({ satker, tutup }: { satker: SatkerRingkas | null; tutup: () => void }) {
  const [f, setF] = useState({ untuk: '', username: '' });
  const [token, setToken] = useState('');
  const buat = useAksi(() => api.post<{ token: string }>(`/pemilik/satker/${satker!.id}/undangan-admin`, f), { setelah: (r) => setToken(r.token) });
  const selesai = () => { tutup(); setF({ untuk: '', username: '' }); setToken(''); };
  return (
    <Jendela buka={!!satker} tutup={selesai} judul="Undang admin satker" sub={satker?.nama}
      kaki={token ? <Tombol onClick={selesai}>Selesai</Tombol> : <><Tombol varian="hantu" onClick={selesai}>Batal</Tombol><Tombol memuat={buat.isPending} ikon={<Link2 className="size-4" />} onClick={() => buat.mutate(undefined)}>Buat tautan</Tombol></>}>
      {token ? <KotakTautan token={token} untuk={f.untuk} satker={satker?.nama ?? ''} /> : (
        <div className="grid gap-4 sm:grid-cols-2">
          <Kolom label="Nama calon admin"><Masukan autoFocus value={f.untuk} maxLength={100} onChange={(e) => setF({ ...f, untuk: e.target.value })} /></Kolom>
          <Kolom label="Username" petunjuk="Boleh dikosongkan."><Masukan value={f.username} maxLength={30} onChange={(e) => setF({ ...f, username: e.target.value.replace(/\s/g, '') })} className="font-mono" /></Kolom>
        </div>
      )}
    </Jendela>
  );
}

/* ---------------------------- Integrasi Auto POK (satu sambungan untuk semua satker) ---------------------------- */
type DeteksiSatker = { id: number; kode: string; nama: string; dikenali: boolean; satkerPok?: { kode: string; nama: string } | null; berlaku?: string | null; draf?: string | null; galat?: string | null };
type StatusAutoPok = {
  terhubung: boolean; alamat?: string; disimpan?: string; oleh?: string; kunciTerbaca?: boolean; galat?: string;
  aplikasi?: { izin: 'baca' | 'unggah' | 'tetapkan'; namaKunci: string; multiSatker: boolean; daftarSatker: { kode: string; kodeBps: string; nama: string }[] } | null;
  satker?: DeteksiSatker[];
};
const LABEL_IZIN_POK = { baca: 'Baca saja', unggah: 'Baca + unggah draf', tetapkan: 'Baca + unggah + tetapkan' } as const;
function TabAutoPok() {
  const q = useQuery({ queryKey: ['pemilik', 'pok'], queryFn: () => api.get<StatusAutoPok>('/pemilik/pok') });
  const [f, setF] = useState({ url: '', kunci: '' });
  const [ubah, setUbah] = useState(false);
  const { konfirmasi } = useUmpan();
  const s = q.data;
  const simpan = useAksi(() => api.put('/pemilik/pok', f), { sukses: 'Sambungan Auto POK disimpan.', setelah: () => { setUbah(false); setF({ url: '', kunci: '' }); } });
  const putus = useAksi(() => api.del('/pemilik/pok'), { sukses: 'Sambungan Auto POK diputus.' });
  if (q.isLoading || !s) return <Memuat />;
  const form = (
    <div className="space-y-4">
      <Kolom label="Alamat Auto POK" wajib petunjuk="Contoh: https://auto-pok-production.up.railway.app">
        <Masukan value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder="https://…" className="font-mono" />
      </Kolom>
      <Kolom label="Kunci API" wajib={!s.terhubung} petunjuk={s.terhubung ? 'Kosongkan bila hanya mengganti alamat.' : 'Buat di Auto POK → Pengaturan → Integrasi aplikasi → Buat kunci API.'}>
        <Masukan type="password" autoComplete="off" value={f.kunci} onChange={(e) => setF({ ...f, kunci: e.target.value.trim() })} placeholder="apok_…" className="font-mono" />
      </Kolom>
      <div className="flex flex-wrap gap-2">
        <Tombol memuat={simpan.isPending} disabled={!f.url || (!s.terhubung && !f.kunci)} onClick={() => simpan.mutate(undefined)}>Uji & simpan</Tombol>
        {ubah && <Tombol varian="hantu" onClick={() => setUbah(false)}>Batal</Tombol>}
      </div>
    </div>
  );
  const dikenali = s.satker?.filter((x) => x.dikenali).length ?? 0;
  return (
    <div className="space-y-5">
      <Kartu className="p-5">
        <h2 className="mb-1 flex items-center gap-2 text-lg font-bold text-stone-900"><Wallet className="size-5 text-brand-600" />Sambungan Auto POK</h2>
        <p className="mb-4 text-sm text-stone-500">Cukup <b>satu sambungan</b> untuk semua satker. Setiap satker dikenali otomatis oleh Auto POK lewat <b>kode satkernya</b> (atau nama satker yang sama) — satker yang POK-nya sudah ada di Auto POK langsung bisa memilih kode beban anggaran (MAK) dari POK berlaku.</p>
        {!s.terhubung || ubah ? form : (
          <div className="space-y-4">
            <div className={cx('rounded-2xl p-4 text-sm', s.galat ? 'bg-rose-50 text-rose-900' : 'bg-emerald-50 text-emerald-900')}>
              <div className="font-bold">{s.galat ? 'Sambungan bermasalah' : 'Terhubung'}</div>
              <div className="break-all font-mono text-xs opacity-80">{s.alamat}</div>
              {s.galat ? <div className="mt-1">{s.galat}</div> : s.aplikasi && (
                <div className="mt-1 text-xs">Kunci <b>{s.aplikasi.namaKunci}</b> · izin <b>{LABEL_IZIN_POK[s.aplikasi.izin]}</b> · {dikenali} dari {s.satker?.length ?? 0} satker dikenali</div>
              )}
              <div className="mt-1 text-xs opacity-70">Disimpan {s.disimpan ? new Date(s.disimpan).toLocaleString('id-ID') : ''} oleh {s.oleh}</div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Tombol varian="kedua" memuat={q.isFetching} onClick={() => q.refetch()}>Periksa ulang</Tombol>
              <Tombol varian="kedua" ikon={<Pencil className="size-4" />} onClick={() => { setF({ url: s.alamat ?? '', kunci: '' }); setUbah(true); }}>Ganti alamat/kunci</Tombol>
              <Tombol varian="hantu" className="text-rose-600 hover:bg-rose-50" ikon={<Unplug className="size-4" />}
                onClick={async () => (await konfirmasi({ judul: 'Putuskan sambungan Auto POK?', pesan: 'Semua satker berhenti membaca POK. Kode MAK yang sudah tersimpan di kegiatan tetap ada.', tombol: 'Putuskan', bahaya: true })) && putus.mutate(undefined)}>Putuskan</Tombol>
            </div>
          </div>
        )}
      </Kartu>
      {s.terhubung && !s.galat && s.satker && (
        <Kartu className="overflow-hidden">
          <div className="border-b border-stone-100 px-4 py-3">
            <h2 className="font-bold text-stone-900">Pengenalan satker otomatis</h2>
            <p className="text-xs text-stone-500">Satker yang belum dikenali akan terhubung sendiri begitu POK-nya tersedia di Auto POK (dengan kode BPS atau nama satker yang sama).</p>
          </div>
          <table className="w-full text-sm">
            <thead className="bg-stone-50 text-left text-xs text-stone-500"><tr><th className="px-4 py-2">Satker</th><th className="px-4 py-2">Status</th><th className="px-4 py-2">POK berlaku</th></tr></thead>
            <tbody>{s.satker.map((x) => (
              <tr key={x.id} className="border-t border-stone-100">
                <td className="px-4 py-2"><span className="font-mono text-xs text-stone-500">{x.kode}</span> <span className="font-medium text-stone-800">{x.nama}</span></td>
                <td className="px-4 py-2">{x.dikenali ? <Lencana warna="hijau" titik>Dikenali{x.satkerPok ? ` · ${x.satkerPok.kode}` : ''}</Lencana> : x.galat ? <Lencana warna="merah">{x.galat}</Lencana> : <Lencana warna="abu">Belum ada di Auto POK</Lencana>}</td>
                <td className="px-4 py-2 text-stone-600">{x.dikenali ? (x.berlaku ?? 'belum ditetapkan') : '—'}{x.draf && <span className="text-xs text-amber-700"> · draf {x.draf}</span>}</td>
              </tr>
            ))}</tbody>
          </table>
        </Kartu>
      )}
    </div>
  );
}

/* ---------------------------- Catatan ---------------------------- */
function TabLogMasuk() {
  const { data } = useQuery({ queryKey: ['pemilik', 'log'], queryFn: () => api.get<LogMasuk[]>('/pemilik/log-masuk') });
  if (!data) return <Memuat />;
  return (
    <Kartu className="overflow-hidden">
      <div className="border-b border-stone-100 px-4 py-3">
        <h2 className="font-bold text-stone-900">Catatan masuk semua satker</h2>
        <p className="text-xs text-stone-500">300 percobaan masuk terakhir. Satker “–” = username tidak dikenal atau akun Master.</p>
      </div>
      <div className="max-h-[65vh] overflow-auto">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-stone-50 text-left text-xs text-stone-500"><tr><th className="px-4 py-2">Waktu</th><th className="px-4 py-2">Satker</th><th className="px-4 py-2">Username</th><th className="px-4 py-2">Hasil</th><th className="px-4 py-2">IP</th></tr></thead>
          <tbody>
            {data.map((l) => (
              <tr key={l.id} className="border-t border-stone-100">
                <td className="whitespace-nowrap px-4 py-2 text-stone-500">{l.waktu}</td>
                <td className="px-4 py-2 font-mono text-xs">{l.satker ?? '–'}</td>
                <td className="px-4 py-2 font-medium text-stone-800">{l.username}</td>
                <td className="px-4 py-2"><Lencana warna={l.hasil.startsWith('berhasil') ? 'hijau' : l.hasil.startsWith('sandi benar') ? 'biru' : 'merah'}>{l.hasil}</Lencana></td>
                <td className="px-4 py-2 font-mono text-xs text-stone-400">{l.ip}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Kartu>
  );
}

function TabRiwayat() {
  const { data } = useQuery({ queryKey: ['pemilik', 'riwayat'], queryFn: () => api.get<Riwayat[]>('/pemilik/riwayat') });
  if (!data) return <Memuat />;
  return (
    <Kartu className="p-4">
      <h2 className="mb-3 flex items-center gap-2 font-bold text-stone-900"><ClockCounterClockwise className="size-5 text-brand-600" weight="duotone" />Riwayat tindakan Master</h2>
      {!data.length ? <p className="text-sm text-stone-400">Belum ada.</p> : (
        <ol className="space-y-2">
          {data.map((r) => (
            <motion.li key={r.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex gap-3 rounded-xl bg-stone-50 px-3 py-2 text-sm">
              <span className="whitespace-nowrap text-xs text-stone-400">{r.waktu}</span>
              <span><b className="text-stone-800">{r.aksi}</b>{r.detail && <span className="text-stone-500"> — {r.detail}</span>}</span>
            </motion.li>
          ))}
        </ol>
      )}
    </Kartu>
  );
}

function TabAkun() {
  const [f, setF] = useState({ sandi_lama: '', sandi: '', ulang: '' });
  const simpan = useAksi(() => api.post('/pemilik/ganti-sandi', { sandi_lama: f.sandi_lama, sandi: f.sandi }), {
    sukses: 'Kata sandi diganti. Perangkat lain sudah dikeluarkan.', setelah: () => setF({ sandi_lama: '', sandi: '', ulang: '' }),
  });
  return (
    <Kartu className="max-w-lg p-5">
      <h2 className="mb-1 flex items-center gap-2 font-bold text-stone-900"><Key className="size-5 text-brand-600" weight="duotone" />Ganti kata sandi Master</h2>
      <p className="mb-4 text-sm text-stone-500">Minimal 10 karakter. Simpan baik-baik: akun Master tidak bisa direset oleh admin satker.</p>
      <div className="space-y-3">
        <Kolom label="Kata sandi lama" wajib><Masukan type="password" autoComplete="current-password" value={f.sandi_lama} onChange={(e) => setF({ ...f, sandi_lama: e.target.value })} /></Kolom>
        <Kolom label="Kata sandi baru" wajib><Masukan type="password" autoComplete="new-password" value={f.sandi} onChange={(e) => setF({ ...f, sandi: e.target.value })} /></Kolom>
        <Kolom label="Ulangi kata sandi baru" wajib galat={f.ulang && f.ulang !== f.sandi ? 'Belum sama.' : undefined}><Masukan type="password" autoComplete="new-password" value={f.ulang} onChange={(e) => setF({ ...f, ulang: e.target.value })} /></Kolom>
        <Tombol memuat={simpan.isPending} disabled={!f.sandi_lama || !f.sandi || f.sandi !== f.ulang} onClick={() => simpan.mutate(undefined)}>Simpan kata sandi</Tombol>
      </div>
    </Kartu>
  );
}
