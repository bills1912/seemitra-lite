import type { ReactNode } from 'react';
import { Route, Routes } from 'react-router';
import { motion } from 'motion/react';
import { useFitur, useSaya } from './lib/hooks';
import { Tata } from './components/Tata';
import { Masuk } from './pages/Masuk';
import { Beranda } from './pages/Beranda';
import { HalamanMitra } from './pages/Mitra';
import { HalamanKegiatan } from './pages/Kegiatan';
import { DetailKegiatan } from './pages/DetailKegiatan';
import { Rekap } from './pages/Rekap';
import { Dokumen } from './pages/Dokumen';
import { HalamanPengaturan } from './pages/Pengaturan';
import { Panduan } from './pages/Panduan';
import { Progres } from './pages/Progres';
import { ProgresKegiatan } from './pages/ProgresKegiatan';
import { ProgresPetugas } from './pages/ProgresPetugas';
import { ProgresUnggulan } from './pages/ProgresUnggulan';
import { Kosong, Tombol } from './components/ui';
import { Compass, Lock } from 'lucide-react';
import { Link } from 'react-router';

/** Halaman fitur yang dimatikan dari Master Admin → pesan, bukan halaman kosong/galat */
function Fitur({ kode, children }: { kode: string; children: ReactNode }) {
  const aktif = useFitur();
  if (aktif(kode)) return <>{children}</>;
  return <Kosong ikon={<Lock className="size-7" />} judul="Fitur ini sedang dinonaktifkan" pesan="Pengelola aplikasi menonaktifkan fitur ini untuk akun Anda. Hubungi admin bila Anda memerlukannya."
    aksi={<Link to="/"><Tombol>Kembali ke Beranda</Tombol></Link>} />;
}

export default function App() {
  const { data, isLoading } = useSaya();
  if (isLoading || !data)
    return (
      <div className="grid min-h-dvh place-items-center">
        <motion.img src="/logo.svg" className="size-14" animate={{ scale: [1, 1.08, 1] }} transition={{ repeat: Infinity, duration: 1.2 }} />
      </div>
    );
  if (!data.pengguna) return <Masuk />;
  return (
    <Tata pengguna={data.pengguna}>
      <Routes>
        <Route path="/" element={<Beranda />} />
        <Route path="/mitra" element={<HalamanMitra />} />
        <Route path="/kegiatan" element={<HalamanKegiatan />} />
        <Route path="/kegiatan/:id" element={<DetailKegiatan />} />
        <Route path="/progres" element={<Fitur kode="progres"><Progres /></Fitur>} />
        <Route path="/progres/unggulan" element={<Fitur kode="progres"><ProgresUnggulan /></Fitur>} />
        <Route path="/progres/:id" element={<Fitur kode="progres"><ProgresKegiatan /></Fitur>} />
        <Route path="/progres/:id/petugas/:kunci" element={<Fitur kode="progres"><ProgresPetugas /></Fitur>} />
        <Route path="/rekap" element={<Fitur kode="rekap"><Rekap /></Fitur>} />
        <Route path="/dokumen" element={<Fitur kode="dokumen"><Dokumen /></Fitur>} />
        <Route path="/pengaturan" element={<HalamanPengaturan />} />
        <Route path="/panduan" element={<Panduan />} />
        <Route path="*" element={<Kosong ikon={<Compass className="size-7" />} judul="Halaman tidak ditemukan" aksi={<Link to="/"><Tombol>Kembali ke Beranda</Tombol></Link>} />} />
      </Routes>
    </Tata>
  );
}
