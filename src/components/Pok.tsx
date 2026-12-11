/**
 * Komponen integrasi Auto POK:
 * - JendelaPilihPok : memilih rincian POK (RO → komponen → subkomponen → akun → detail) untuk kode beban anggaran
 * - KartuPok        : angka POK terbaru untuk kegiatan + pemakaian honor (selalu mengikuti revisi terakhir)
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { AlertTriangle, ChevronRight, Link2, RefreshCw, ShieldCheck, Wallet } from 'lucide-react';
import type { AnggaranPok, BarisPok, InfoPok, Kegiatan } from '../lib/types';
import { useAnggaranPok } from '../lib/hooks';
import { cocok, rupiah } from '../lib/format';
import { Batang, Jendela, Kartu, KotakCari, Lencana, Memuat, Tombol, cx } from './ui';

const angka = (n: number | null | undefined) => (n === null || n === undefined ? '—' : n.toLocaleString('id-ID'));
const LABEL_LEVEL: Record<BarisPok['level'], string> = { ro: 'RO', komponen: 'Komponen', subkomponen: 'Subkomponen', akun: 'Akun', detail: 'Rincian' };

/** Ubah satu baris POK menjadi info yang disimpan di kegiatan */
export function infoDariBaris(b: BarisPok, data: AnggaranPok, akun?: BarisPok): InfoPok {
  return {
    mak: b.mak ?? akun?.mak ?? null, uraian: b.uraian, volume: b.volume, satuan: b.satuan || null, harga: b.harga, jumlah: b.jumlah,
    versi: data.versi?.nama ?? null, tahun: data.tahun,
  };
}

type Simpul = BarisPok & { anak: Simpul[] };
function susunPohon(baris: BarisPok[]) {
  const peta = new Map<string, Simpul>(baris.map((b) => [b.key, { ...b, anak: [] }]));
  const akar: Simpul[] = [];
  for (const s of peta.values()) {
    const ind = s.induk ? peta.get(s.induk) : undefined;
    if (ind) ind.anak.push(s); else akar.push(s);
  }
  return { akar, peta };
}

export function JendelaPilihPok({ buka, tutup, tahun, pilih, terpilih }: {
  buka: boolean; tutup: () => void; tahun: number; terpilih?: string | null;
  pilih: (key: string, info: InfoPok) => void;
}) {
  const q = useAnggaranPok(tahun, buka);
  const [cari, setCari] = useState('');
  const [hanyaHonor, setHanyaHonor] = useState(true);
  const [bukaRo, setBukaRo] = useState<Set<string>>(new Set());
  const { akar, peta } = useMemo(() => susunPohon(q.data?.baris ?? []), [q.data]);

  // daftar akun (beserta rinciannya) yang lolos saringan, dikelompokkan per RO
  const kelompok = useMemo(() => {
    const out: { ro: Simpul; akun: { akun: Simpul; jalur: string; detail: Simpul[] }[] }[] = [];
    const kata = cari.trim();
    for (const ro of akar.filter((a) => a.level === 'ro')) {
      const daftar: { akun: Simpul; jalur: string; detail: Simpul[] }[] = [];
      const jalan = (s: Simpul, jalur: string[]) => {
        if (s.level === 'akun') {
          const honor = /^5212/.test(s.kode) || /honor/i.test(s.uraian) || s.anak.some((d) => /honor/i.test(d.uraian));
          if (hanyaHonor && !honor) return;
          const teksAkun = `${ro.kode} ${ro.uraian} ${jalur.join(' ')} ${s.kode} ${s.uraian} ${s.mak ?? ''}`;
          const detail = s.anak.filter((d) => !kata || cocok(`${teksAkun} ${d.uraian}`, kata));
          if (!kata || detail.length || cocok(teksAkun, kata)) daftar.push({ akun: s, jalur: jalur.join(' › '), detail: kata && detail.length ? detail : s.anak });
          return;
        }
        for (const a of s.anak) jalan(a, s.level === 'ro' ? [] : [...jalur, `${s.kode} ${s.uraian}`]);
      };
      jalan(ro, []);
      if (daftar.length) out.push({ ro, akun: daftar });
    }
    return out;
  }, [akar, cari, hanyaHonor]);

  const ambil = (b: Simpul) => {
    if (!q.data) return;
    const akun = b.level === 'detail' && b.induk ? peta.get(b.induk) : undefined;
    pilih(b.key, infoDariBaris(b, q.data, akun));
    tutup();
  };
  const terbukaSemua = cari.trim().length > 0 || kelompok.length === 1;

  return (
    <Jendela buka={buka} tutup={tutup} lebar="max-w-3xl" judul="Pilih kode beban anggaran dari POK"
      sub={q.data?.versi ? <>Sumber: <b>{q.data.versi.nama}</b> (Auto POK) · tahun {tahun}</> : `Tahun ${tahun}`}>
      {q.isLoading ? <Memuat /> : q.isError ? (
        <div className="rounded-2xl bg-rose-50 p-4 text-sm text-rose-800">{(q.error as Error).message}</div>
      ) : !q.data?.versi ? (
        <div className="rounded-2xl bg-amber-50 p-4 text-sm text-amber-900">Belum ada POK yang <b>ditetapkan</b> untuk tahun {tahun} di Auto POK. Unggah PDF POK lalu tetapkan terlebih dahulu.</div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <KotakCari nilai={cari} ubah={setCari} placeholder="Cari kode, nama kegiatan, atau rincian… (mis. 2896, pencacahan)" className="min-w-0 flex-1" autoFocus />
            <button type="button" onClick={() => setHanyaHonor(!hanyaHonor)}
              className={cx('rounded-xl px-3 py-2 text-xs font-semibold transition', hanyaHonor ? 'bg-brand-50 text-brand-700 ring-1 ring-brand-200' : 'bg-stone-100 text-stone-500')}>
              {hanyaHonor ? '✓ Hanya akun honor' : 'Semua akun'}
            </button>
          </div>
          <p className="text-xs text-stone-500">Pilih <b>rincian</b> (baris honor) agar volume, satuan, dan jumlah anggarannya ikut terhubung. Kode MAK terisi otomatis.</p>
          <div className="max-h-[58vh] space-y-2 overflow-y-auto pr-1">
            {!kelompok.length && <p className="rounded-xl bg-stone-50 p-4 text-sm text-stone-500">Tidak ada yang cocok. {hanyaHonor && 'Coba tampilkan semua akun.'}</p>}
            {kelompok.map(({ ro, akun }) => {
              const terbuka = terbukaSemua || bukaRo.has(ro.key);
              return (
                <div key={ro.key} className="rounded-2xl border border-stone-200/80 bg-white">
                  <button type="button" onClick={() => setBukaRo((s) => { const n = new Set(s); if (n.has(ro.key)) n.delete(ro.key); else n.add(ro.key); return n; })}
                    className="flex w-full items-center gap-3 px-3 py-2.5 text-left">
                    <motion.span animate={{ rotate: terbuka ? 90 : 0 }}><ChevronRight className="size-4 text-stone-400" /></motion.span>
                    <span className="font-mono text-xs font-bold text-brand-700">{ro.kode}</span>
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold text-stone-800">{ro.uraian}</span>
                    <span className="shrink-0 text-xs text-stone-400">{akun.length} akun</span>
                  </button>
                  <AnimatePresence initial={false}>
                    {terbuka && (
                      <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
                        <div className="space-y-2 border-t border-stone-100 p-2">
                          {akun.map(({ akun: a, jalur, detail }) => (
                            <div key={a.key} className="rounded-xl bg-stone-50/80 p-2">
                              <button type="button" onClick={() => ambil(a)} title="Pilih tingkat akun (tanpa rincian)"
                                className={cx('flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition hover:bg-white', terpilih === a.key && 'bg-brand-50 ring-1 ring-brand-300')}>
                                <span className="font-mono text-[11px] font-semibold text-stone-500">{a.mak}</span>
                                <span className="min-w-0 flex-1 text-xs text-stone-500"><span className="font-semibold text-stone-700">{a.kode} {a.uraian}</span>{jalur && <span className="block truncate">{jalur}</span>}</span>
                                <span className="shrink-0 text-xs font-semibold text-stone-600">{rupiah(a.jumlah)}</span>
                              </button>
                              <div className="mt-1 space-y-1">
                                {detail.map((d) => {
                                  const pakai = q.data!.pemakaian[d.key]?.jumlah ?? 0;
                                  return (
                                    <button key={d.key} type="button" onClick={() => ambil(d)}
                                      className={cx('group flex w-full items-center gap-3 rounded-lg border border-transparent bg-white px-3 py-2 text-left shadow-sm transition hover:border-brand-300 hover:shadow',
                                        terpilih === d.key && 'border-brand-400 ring-2 ring-brand-200', d.blokir && 'opacity-60')}>
                                      <span className="min-w-0 flex-1">
                                        <span className="block text-sm font-medium text-stone-800">{d.uraian}{d.blokir && <Lencana warna="merah" className="ml-2">Blokir</Lencana>}</span>
                                        <span className="block text-xs text-stone-500">{angka(d.volume)} {d.satuan} × {rupiah(d.harga ?? 0)}{pakai > 0 && <> · sudah dipakai {rupiah(pakai)}</>}</span>
                                      </span>
                                      <span className="shrink-0 text-right text-sm font-bold text-stone-800">{rupiah(d.jumlah)}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          ))}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </Jendela>
  );
}

/** Ringkas rincian terpilih di formulir kegiatan */
export function RingkasPok({ info, lepas }: { info: InfoPok; lepas: () => void }) {
  return (
    <div className="mt-2 flex items-start gap-3 rounded-xl bg-brand-50/70 px-3 py-2 text-xs text-brand-900 ring-1 ring-brand-100">
      <Link2 className="mt-0.5 size-4 shrink-0 text-brand-600" />
      <div className="min-w-0 flex-1">
        <div className="font-semibold">{info.uraian}</div>
        <div className="text-brand-800/80">{info.volume !== null ? `${angka(info.volume)} ${info.satuan ?? ''} × ${rupiah(info.harga ?? 0)} = ` : ''}<b>{rupiah(info.jumlah ?? 0)}</b> · {info.versi}</div>
      </div>
      <button type="button" onClick={lepas} className="shrink-0 rounded-lg px-2 py-1 font-semibold text-brand-700 hover:bg-white">Lepas</button>
    </div>
  );
}

/** Kartu di halaman detail kegiatan: angka POK TERBARU + pemakaian honor + penanda revisi */
export function KartuPok({ k }: { k: Kegiatan }) {
  const tahun = Number((k.bulan_honor || k.tanggal_selesai).slice(0, 4));
  const q = useAnggaranPok(tahun, Boolean(k.pok_item));
  if (!k.pok_item) return null;
  const b = q.data?.baris.find((x) => x.key === k.pok_item);
  const pakai = q.data?.pemakaian[k.pok_item];
  const lama = k.pok_info;
  const berubah = b && lama && (lama.jumlah !== b.jumlah || lama.volume !== b.volume || (lama.satuan ?? '') !== (b.satuan ?? '') || lama.harga !== b.harga);
  const lebih = b && pakai ? pakai.jumlah > b.jumlah : false;
  const volLebih = b?.volume && pakai ? pakai.volume > b.volume : false;
  return (
    <Kartu className="p-5">
      <div className="mb-3 flex items-center gap-2">
        <span className="grid size-9 place-items-center rounded-xl bg-brand-50 text-brand-600"><Wallet className="size-5" /></span>
        <div className="min-w-0 flex-1">
          <h3 className="font-bold text-stone-900">Anggaran POK</h3>
          <p className="truncate text-xs text-stone-500">{q.data?.versi ? <>Mengikuti <b>{q.data.versi.nama}</b> (Auto POK)</> : 'Auto POK'}</p>
        </div>
        {q.isFetching && <RefreshCw className="size-4 animate-spin text-stone-300" />}
      </div>
      {q.isLoading ? <Memuat /> : q.isError ? (
        <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{(q.error as Error).message}</p>
      ) : !b ? (
        <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          Rincian “{lama?.uraian ?? 'terpilih'}” <b>tidak ditemukan</b> di POK berlaku{q.data?.versi ? ` (${q.data.versi.nama})` : ''} — mungkin dihapus atau diubah besar saat revisi. Data kegiatan, honor, dan SPK/BAST tidak terpengaruh. Bila perlu, ubah kegiatan lalu pilih ulang dari POK.
        </p>
      ) : (
        <div className="space-y-3 text-sm">
          <div>
            <div className="font-mono text-xs text-stone-500">{b.mak ?? lama?.mak}</div>
            <div className="font-semibold text-stone-800">{b.uraian}</div>
          </div>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[['Volume', `${angka(b.volume)} ${b.satuan}`], ['Harga satuan', rupiah(b.harga ?? 0)], ['Jumlah anggaran', rupiah(b.jumlah)], ['Sisa', rupiah(b.jumlah - (pakai?.jumlah ?? 0))]].map(([l, v]) => (
              <div key={l} className="rounded-xl bg-stone-50 px-3 py-2"><dt className="text-[11px] text-stone-400">{l}</dt><dd className="font-bold text-stone-800">{v}</dd></div>
            ))}
          </dl>
          <div>
            <div className="mb-1 flex justify-between text-xs text-stone-500">
              <span>Honor mitra yang sudah direncanakan{pakai && pakai.kegiatan.length > 1 ? ` (${pakai.kegiatan.length} kegiatan memakai rincian ini)` : ''}</span>
              <b className={lebih ? 'text-rose-600' : 'text-stone-700'}>{rupiah(pakai?.jumlah ?? 0)} / {rupiah(b.jumlah)}</b>
            </div>
            <Batang nilai={pakai?.jumlah ?? 0} maks={b.jumlah} />
          </div>
          {(lebih || volLebih) && (
            <p className="flex gap-2 rounded-xl bg-rose-50 p-3 text-xs text-rose-800"><AlertTriangle className="size-4 shrink-0" />
              {lebih ? 'Total honor melebihi jumlah anggaran di POK. ' : ''}{volLebih ? `Volume petugas (${angka(pakai!.volume)}) melebihi volume POK (${angka(b.volume)} ${b.satuan}). ` : ''}Kurangi volume atau ajukan revisi POK.
            </p>
          )}
          {berubah && (
            <p className="flex gap-2 rounded-xl bg-sky-50 p-3 text-xs text-sky-900"><RefreshCw className="size-4 shrink-0" />
              POK sudah direvisi sejak rincian ini dipilih ({lama?.versi}): {lama?.volume !== b.volume && `volume ${angka(lama?.volume)} → ${angka(b.volume)}; `}{lama?.harga !== b.harga && `harga ${rupiah(lama?.harga ?? 0)} → ${rupiah(b.harga ?? 0)}; `}{lama?.jumlah !== b.jumlah && `jumlah ${rupiah(lama?.jumlah ?? 0)} → ${rupiah(b.jumlah)}`}. Angka di atas sudah yang terbaru.
            </p>
          )}
        </div>
      )}
      {(k.dokumen_terbit?.spk || k.dokumen_terbit?.bast) ? (
        <p className="mt-3 flex gap-2 rounded-xl bg-emerald-50 p-3 text-xs text-emerald-900"><ShieldCheck className="size-4 shrink-0" />
          SPK/BAST sudah dibuat ({k.dokumen_terbit.spk ?? 0} SPK, {k.dokumen_terbit.bast ?? 0} BAST). Revisi atau unggahan POK baru <b>tidak mengubah</b> MAK ({k.mak ?? '—'}), tarif, volume, maupun honor kegiatan ini — angka di atas hanya pembanding anggaran.
        </p>
      ) : null}
      <Link to="/pengaturan?tab=pok" className="mt-3 inline-block text-xs font-semibold text-stone-400 hover:text-brand-700">Pengaturan integrasi POK →</Link>
    </Kartu>
  );
}

export { LABEL_LEVEL };
export function TombolPilihPok({ onClick }: { onClick: () => void }) {
  return <Tombol type="button" kecil varian="lembut" ikon={<Link2 className="size-3.5" />} onClick={onClick}>Pilih dari POK</Tombol>;
}
