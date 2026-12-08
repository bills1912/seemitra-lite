/** PROGRES — capaian satu petugas di satu kegiatan (tingkat paling dalam): status & setiap wilayah tugasnya. */
import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { MapTrifold } from '@phosphor-icons/react';
import { ArrowLeft, ExternalLink } from 'lucide-react';
import { bukaBaris, fmtPersen, kelompokkan, META_KATEGORI, namaPetugas, persenSelesai, persenTerkirim, type Kategori } from '../lib/progres';
import { BatangKategori, Cincin, LegendaKategori, TitikKategori } from '../components/Progres';
import { Avatar, Kartu, Kosong, KotakCari, Lencana, Memuat, Tombol, cx } from '../components/ui';
import { cocok } from '../lib/format';
import { useDetailProgres } from './ProgresKegiatan';

export function ProgresPetugas() {
  const { id, kunci } = useParams();
  const { data: d, isLoading } = useDetailProgres(id);
  const [saring, setSaring] = useState<{ indeks?: number; kategori?: Kategori } | null>(null);
  const [cari, setCari] = useState('');
  const k = decodeURIComponent(kunci ?? '');
  const baris = useMemo(() => (d ? bukaBaris(d).filter((b) => b.kunci === k) : []), [d, k]);
  if (isLoading) return <Memuat />;
  if (!d || !baris.length) return <Kosong ikon={<MapTrifold className="size-7" />} judul="Petugas tidak ditemukan pada data progres terbaru" aksi={<Link to={`/progres/${id}`}><Tombol>Kembali ke kegiatan</Tombol></Link>} />;
  const g = kelompokkan(baris, () => 'semua', () => ({ label: '' }), d.kolom.length)[0];
  const nama = namaPetugas(baris[0], d.petugasMitra);
  const mitra = d.petugasMitra[k];
  const peran = [...new Set(baris.map((b) => b.peran))].join(', ');
  const tampil = baris.filter((b) => (!saring || (saring.indeks !== undefined ? b.status[saring.indeks] > 0 : b.kategori[saring.kategori!] > 0))
    && (!cari || cocok(`${b.nama_kec} ${b.nama_desa} ${b.nama_sls} ${b.kode_wilayah}`, cari)))
    .sort((a, b) => persenTerkirim(a.kategori, a.total) - persenTerkirim(b.kategori, b.total));
  const kolomAda = d.kolom.map((c, i) => ({ ...c, i })).filter((c) => g.status[c.i] > 0);

  return (
    <div>
      <Link to={`/progres/${id}?tab=petugas`} className="mb-3 inline-flex items-center gap-1.5 text-sm font-semibold text-stone-500 hover:text-brand-700"><ArrowLeft className="size-4" />{d.kegiatan.nama}</Link>
      <Kartu className="mb-4 flex flex-col gap-4 p-5 sm:flex-row sm:items-center">
        <Avatar nama={nama} besar />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="truncate text-xl font-extrabold text-stone-900">{nama}</h1>
            <Lencana warna={mitra ? 'brand' : 'abu'}>{mitra ? 'Mitra' : 'Petugas'}</Lencana>
            <span className="text-sm text-stone-400">{peran}</span>
          </div>
          {baris[0].email && baris[0].email !== nama && <div className="text-sm text-stone-400">{baris[0].email}</div>}
          <div className="mt-1 text-sm text-stone-500"><b className="text-stone-800">{g.total.toLocaleString('id-ID')}</b> penugasan di <b className="text-stone-800">{baris.length}</b> wilayah · {new Set(baris.map((b) => b.kode_desa + b.kode_kec)).size} desa</div>
          {mitra && <Link to={`/mitra?lihat=${mitra.id}`} className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline">Profil mitra <ExternalLink className="size-3" /></Link>}
        </div>
        <div className="flex gap-3">
          <Cincin persen={persenTerkirim(g.kategori, g.total)} label="terkirim" />
          <Cincin persen={persenSelesai(g.kategori, g.total)} warna="stroke-emerald-500" label="selesai" />
        </div>
      </Kartu>

      <Kartu className="mb-4 p-4">
        <BatangKategori kategori={g.kategori} total={g.total} tebal onPilih={(kat) => setSaring(saring?.kategori === kat ? null : { kategori: kat })} aktif={saring?.kategori ?? null} />
        <div className="mt-2"><LegendaKategori kategori={g.kategori} total={g.total} onPilih={(kat) => setSaring(saring?.kategori === kat ? null : { kategori: kat })} aktif={saring?.kategori ?? null} /></div>
        <div className="mt-3 flex flex-wrap gap-1.5 border-t border-stone-100 pt-3">
          {kolomAda.map((c) => (
            <button key={c.nama} onClick={() => setSaring(saring?.indeks === c.i ? null : { indeks: c.i })}
              className={cx('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs transition', saring?.indeks === c.i ? 'bg-stone-800 text-white' : 'bg-stone-100 text-stone-600 hover:bg-stone-200')}>
              <TitikKategori k={c.kategori} />{c.nama} <b>{g.status[c.i].toLocaleString('id-ID')}</b>
            </button>
          ))}
        </div>
      </Kartu>

      <Kartu className="overflow-hidden">
        <div className="flex flex-col gap-2 border-b border-stone-100 p-4 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1 text-sm font-bold text-stone-900">Wilayah tugas{saring ? <span className="ml-2 font-normal text-stone-500">· disaring: {saring.indeks !== undefined ? d.kolom[saring.indeks].nama : META_KATEGORI[saring.kategori!].label} <button onClick={() => setSaring(null)} className="text-brand-700 underline">hapus saringan</button></span> : null}</div>
          <KotakCari nilai={cari} ubah={setCari} placeholder="Cari kecamatan/desa/SLS…" className="sm:w-64" />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="bg-stone-50 text-left text-xs text-stone-500">
              <tr><th className="px-4 py-2 align-bottom">Wilayah</th><th className="px-2 py-2 text-right align-bottom">Total</th>
                {kolomAda.map((c) => <th key={c.nama} className="w-24 px-2 py-2 text-right align-bottom" title={c.nama}><span className="flex items-start justify-end gap-1 whitespace-normal text-[10.5px] leading-tight"><TitikKategori k={c.kategori} /><span>{c.nama}</span></span></th>)}
                <th className="px-4 py-2 text-right align-bottom">Terkirim</th></tr>
            </thead>
            <tbody>{tampil.map((b, i) => (
              <tr key={i} className="border-t border-stone-100">
                <td className="px-4 py-2.5"><div className="font-semibold text-stone-800">{b.nama_sls || b.kode_sls}{b.sub_sls && b.sub_sls !== '00' ? ` · sub ${b.sub_sls}` : ''}</div><div className="text-xs text-stone-400">{b.nama_desa}, {b.nama_kec} · {b.kode_wilayah}</div></td>
                <td className="px-2 py-2.5 text-right text-stone-600">{b.total.toLocaleString('id-ID')}</td>
                {kolomAda.map((c) => <td key={c.nama} className={cx('px-2 py-2.5 text-right', b.status[c.i] ? 'font-semibold text-stone-800' : 'text-stone-300')}>{b.status[c.i] || '·'}</td>)}
                <td className="px-4 py-2.5 text-right font-bold text-stone-900">{fmtPersen(persenTerkirim(b.kategori, b.total))}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        {!tampil.length && <p className="p-6 text-center text-sm text-stone-400">Tidak ada wilayah yang cocok.</p>}
      </Kartu>
    </div>
  );
}
