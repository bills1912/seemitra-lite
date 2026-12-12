# Catatan untuk asisten AI / pengembang

> **Lisensi:** lihat `LICENSE`. Keterangan pembuat di kaki halaman (`src/components/Kredit.tsx`, dipasang di `Tata.tsx` dan `Masuk.tsx`) **tidak boleh dihapus atau disembunyikan**.

Aplikasi ini dirawat oleh orang **tanpa latar belakang IT**. Saat mengubah kode:

- Pertahankan **Bahasa Indonesia** untuk nama fungsi/variabel, teks tampilan, dan komentar.
- Utamakan perubahan lewat data/pengaturan (tabel `pengaturan`, menu Pengaturan) daripada nilai yang ditanam di kode.
- **Struktur database**: hanya TAMBAHKAN migrasi baru di akhir array `MIGRASI` di `server/db.ts`. Jangan ubah migrasi lama.
  Tabel baru juga perlu ditambahkan ke `TABEL_CADANGAN` agar ikut dicadangkan (pengecualian: `undangan`, `sesi`, `log_masuk` — sengaja tidak dicadangkan).
- Server dijalankan langsung dari TypeScript (Node type-stripping): jangan pakai `enum`, `namespace`, atau parameter properties; impor lokal memakai akhiran `.ts`.
- Penanda template Word memakai delimiter `${ … }` (docxtemplater). Penanda baru harus didaftarkan di `PENANDA` (`server/routes/dokumen.ts`) agar lolos validasi unggah template.
- Setelah perubahan, jalankan `npm run build` (typecheck + build) sebelum commit. Railway otomatis deploy dari cabang `main`.

Multi-satker (lihat komentar atas `server/db.ts`):
- `DATA_DIR/master.db` = satker, indeks username global (`akun`), sesi, log_masuk, riwayat_pemilik (riwayat tindakan Master Admin). Migrasi master di `MIGRASI_MASTER`. Tabel `pemilik` sudah tidak dipakai (kosong sejak migrasi master 3).
- `DATA_DIR/satker/<kode>/seemitra.db` (+ `template/`, `cadangan/`) = data tiap satker. `db` otomatis menunjuk ke satker milik permintaan (AsyncLocalStorage); di luar permintaan pakai `diSatker(satker, fn)`.
- Username unik di semua satker: setiap tambah/hapus pengguna wajib lewat `pesanUsername`/`tautkanUsername`/`lepasUsername`.
- Id pengguna bisa sama di satker lain → apa pun yang disimpan di master (sesi, unduhan, log) selalu disertai `satker_id`.
- Hierarki: **Master Admin** (aplikasi terpisah, `bills1912/master-admin-apps`) → admin satker → operator/pengamat. TIDAK ADA akun/konsol Master di aplikasi ini.
  Login sekali klik dari Master Admin membuat sesi biasa untuk SATU akun nyata dengan kolom `sesi.lewat` = nama pengelola →
  `pengguna.lewat` terisi, `pengguna.nama` = "<nama> (via Master Admin)" (otomatis masuk riwayat), dan `/api/ganti-sandi` + `/api/akun/2fa*` ditolak.

Integrasi Auto POK (`server/routes/pok.ts`, `src/components/Pok.tsx`):
- SATU sambungan untuk semua satker, diatur HANYA dari Master Admin (`/api/master/integrasi-pok`), disimpan di `master.pengaturan` kunci `autopok` (kunci API terenkripsi AES-GCM; tabel `integrasi_pok` sudah tidak dipakai). Tidak ikut cadangan & tidak pernah dikirim ke browser.
- Setiap panggilan ke Auto POK membawa `X-Satker-Kode` + `X-Satker-Nama`; Auto POK yang mengenali satkernya (404 `SATKER_TIDAK_ADA` bila belum ada). Admin satker hanya melihat status, memilih MAK, mengunggah PDF POK, dan mengirim pemakaian.
- Kegiatan menyimpan `pok_item` (kunci tetap rincian POK, sama di setiap revisi) + `pok_info` (salinan angka saat dipilih).
- Setiap POST/PUT/DELETE di rute data menjadwalkan sinkron pemakaian honor ke Auto POK (`jadwalkanSinkron`, digabung 20 detik).
- Revisi POK TIDAK BOLEH mengubah MAK/tarif/volume/honor kegiatan. `sambungUlangPok()` hanya memperbarui `pok_item` bila kunci rincian hilang (dicocokkan MAK + uraian/harga). Kegiatan dengan `dokumen_terbit`: PUT kegiatan yang mengubah MAK/tarif petugas ditolak 409 `DOKUMEN_TERBIT` kecuali `izinkan_ubah_terbit`; propagasi seri melewati kegiatan yang sudah ber-SPK/BAST.

Master Admin (`server/routes/master.ts`, repo `bills1912/master-admin-apps`):
- `/api/master/*` dipanggil server Master Admin, ditandatangani HMAC-SHA256 dengan `MASTER_API_SECRET` (+ waktu ±5 menit, nonce sekali pakai). Kosong = mati (503). Dipasang SEBELUM `wajibLogin`.
- Protokol sama dengan Auto POK & Tempa: `info` (+ `fitur`, `multiSatker`), `satker` (GET dengan `angka` statistik/POST/PATCH), `satker/:id/pengguna` (GET; POST = buat UNDANGAN), `pengguna/:id` (PATCH, wajib `satkerId`), `riwayat`, `log-masuk`, `sesi` + `sesi/cabut`, `integrasi-pok` (GET/POST, `integrasi-pok/putus`), `sso`.
- SSO: `POST /api/master/sso {satkerId, penggunaId?}` → token 60 detik → `GET /api/sso/<token>` membuat sesi akun itu (bawaan: admin aktif pertama), ditandai `lewat`.
- Kode satker Seemitra (4 angka) tidak bisa diubah lewat API (dipakai sebagai nama folder data).

Progres kegiatan & petugas (`server/routes/progres.ts`, `server/fasih.ts`, `src/pages/Progres*.tsx`, `src/lib/progres.ts`):
- Data dari impor file rekap (CSV/Excel, mis. Fasih SM "Rekap pencacah berbasis wilayah") atau tarikan Fasih SM (prototipe: aktif bila `FASIH_AKTIF=ya` dan fungsi `ambilRekapFasih` di `server/fasih.ts` sudah diisi; tarik tiap jam untuk kegiatan "otomatis").
- Kolom dikenali dari judul (`PETA`); kolom angka lain = status apa adanya → dikelompokkan `kategoriStatus()` (selesai/terkirim/draf/ditolak/dicabut/lainnya; sisa = belum). File wajib wilayah satker sendiri.
- `progres_impor` (ringkasan disimpan selamanya untuk tren) + `progres_baris` (rincian, hanya 3 impor terakhir per kegiatan). Administrasi = `dokumen_terbit` (dicatat saat SPK/BAST dibuat; per bulan pelaksanaan `bulan_kegiatan`; sejak migrasi 15 menyimpan salinan `honor`, `mak`, `nomor`, `rincian` saat dibuat). Rekap tahunan: `GET /api/dokumen/rekap?tahun=` (Excel 3 lembar; ganti dengan template resmi bila sudah ada).
- Halaman depan Progres dikelompokkan per RO. Urutan RO: `kegiatan.ro` (diatur manual) → dari kode MAK → `saranRo()` (tebakan dari nama kegiatan, harus dikonfirmasi lewat tombol Pakai). Acuan RO = `server/data/ro-pok-2026.json` (dari POK 2026; `alias` = singkatan survei seperti susenas, spkrt). Nanti akan ditambah lapisan Kedeputian di atas RO.
- Kegiatan berulang = satu kartu Progres: digabung lewat `seri_id` (dibuat dengan pola berulang, `selang` 1/2/3/6 bulan) atau nama sama tanpa penanda periode (`namaTanpaPeriode`, mis. "Sakernas Triwulan I/II"). Label periode dari `labelPeriode()`. Halaman depan tanpa ringkasan gabungan; 6 kartu per halaman.
- Progres per petugas hanya ada di dalam detail kegiatan (tab Per petugas), bukan menu/tab terpisah.
- Tren & penilaian (`server/tren.ts`): `progres_petugas` = ringkasan per petugas untuk SETIAP impor (tidak dipangkas; impor lama dilengkapi dari `progres_baris` lewat `lengkapiImporLama`). `trenKegiatan()` → deret harian + indikasi belum_mulai/stagnan/lambat/lonjakan (ambang di `AMBANG`). `nilai_mitra` dihitung ulang setiap impor/hapus impor (`nilaiUlang`). Mitra unggulan = `/api/progres/unggulan` (umum/per Kedeputian; pemetaan SEMENTARA di `server/data/kedeputian.json`, ganti bila daftar resmi ada).
- Aktivitas harian per petugas (`harian`, `terakhirAktif`, `hariIdle` di `trenKegiatan`): pertambahan per status per hari KALENDER (hari tanpa impor `adaData=false`), seperti EWS SE2026; saringan idle 1/2/3/5/7 hari di tab Tren.
- Penilaian manual: `nilai_manual` (satu baris per penilai per mitra per kegiatan; aspek ketepatan/kualitas/sikap 1–5), hanya admin & operator (`PUT/DELETE /api/progres/kegiatan/:id/nilai/:mitra`). Skor akhir dari VIEW `nilai_gabungan` (70% otomatis + 30% manual, skala manual 1–5 → 0–100); dipakai mitra unggulan & bintang di Tambah petugas. Ekspor (untuk unggah ke Manajemen Mitra): `/api/progres/kegiatan/:id/nilai/excel` dan `/api/progres/unggulan/excel` — judul kolom di baris 1, nilai 0–100 & 1–5 (`skala5`).
- Pencocokan petugas ↔ mitra (`pencocokMitra`): email, lalu nama hanya bila unik.

Struktur: `server/` (API Hono + SQLite), `src/pages/` (halaman React), `src/components/ui.tsx` (komponen dasar), `templates/` (template Word bawaan).

Keamanan (lihat `docs/PERBAIKAN-KEAMANAN.md`):
- Jangan pernah mengekspor baris `pengaturan.kunci = 'rahasia'` atau rahasia lain ke file cadangan/unduhan.
- Rute baru yang mengubah kata sandi/peran pengguna harus memanggil `cabutSemuaSesi(id)`.
- Validasi tipe & panjang semua isian dari pengguna; angka uang/volume harus terhingga dan ≥ 0.
- Uji serangan hanya di server lokal (`DATA_DIR` sementara), jangan ke production.
- NIK & `no_rekening` selalu dikirim tersamar ke tampilan (`samarkanMitra` / `samarkan`); nilai penuh hanya lewat `/api/mitra/:id/sensitif` (tercatat) dan di pembuatan SPK/BAST. Nilai yang mengandung `•` jangan pernah disimpan menimpa data asli.
- Endpoint baru yang mengambil data massal: pasang batas laju per pengguna (`batasiPengguna` di `server/pembatas.ts`) dan `catat()` jumlah barisnya.
- Tabel `riwayat` berantai hash dan dilindungi trigger: JANGAN UPDATE/DELETE riwayat; tulis hanya lewat `catat()`.
- Cadangan: kolom rahasia (`password_hash`, `totp_rahasia`) tidak diekspor; `pengguna` & `riwayat` tidak ditimpa saat pemulihan. Unduhan cadangan selalu dienkripsi (`server/enkripsi.ts`).
- Peran: `admin` (admin satker), `operator`, `pengamat` (hanya GET); di atasnya Master (lihat Multi-satker). Ekspor/SPK/BAST dicek dengan `bolehEkspor()`.
- Permintaan POST/PUT/DELETE harus berasal dari halaman aplikasi sendiri (cek Origin di `server/index.ts`). Domain baru → tambahkan ke `ALAMAT_APLIKASI`.

- **Versi**: ubah `"version"` di `package.json` → chip di kaki halaman (`src/components/ChipVersi.tsx`) dan `versi` di `/api/master/info` (Master Admin). Naikkan setiap rilis yang terlihat pengguna.

## Impor mitra
- Dua langkah: `POST /api/mitra-impor` dengan `pratinjau=1` menjalankan impor di dalam transaksi lalu ROLLBACK (hasil persis sama), baru diterapkan tanpa `pratinjau`.
- Pencocokan: SOBAT ID → NIK → nama (hanya bila baris tanpa SOBAT ID/NIK dan mitra lama juga tanpa SOBAT ID). Jangan cocokkan lewat nama saja: banyak mitra senama.
- Kolom kosong tidak menimpa; NIK/rekening tampil tersamar di pratinjau. Kecamatan/desa dari ekspor SOBAT dibersihkan dari kode "(070) ".

## Impor alokasi petugas
- `POST /api/kegiatan/:id/petugas-impor` (+ `pratinjau=1`, `peta_peran` JSON posisi→peran, `kegiatan_file`, `tambah_mitra`, `ganti_semua`). Posisi dipetakan `petaPeranOtomatis()`; baris digabung per (mitra, peran); tanpa kolom volume → volume = jumlah baris. Ganti seluruh alokasi tidak menghapus mitra yang SPK/BAST-nya sudah terbit.
- Ganti peran petugas (`PUT /api/petugas/:id`) → tarif ikut tarif kegiatan untuk peran baru bila tarif tidak dikirim.
