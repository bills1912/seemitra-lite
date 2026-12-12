/**
 * DATABASE (MULTI-SATKER)
 * -----------------------
 * <DATA_DIR>/master.db              → daftar satker, akun pemilik, indeks username, sesi login, catatan masuk
 * <DATA_DIR>/satker/<kode>/seemitra.db → SELURUH data satuan kerja itu (mitra, kegiatan, honor, pengguna, riwayat…)
 * <DATA_DIR>/satker/<kode>/template  → template SPK/BAST khusus satker
 * <DATA_DIR>/satker/<kode>/cadangan  → cadangan otomatis satker
 * (di Railway, DATA_DIR = /data yang merupakan volume permanen).
 *
 * Setiap satker memakai FILE DATABASE SENDIRI, jadi data antar satker tidak mungkin tercampur,
 * dan kesibukan satu satker tidak mengunci satker lain. Kode aplikasi cukup memakai `db`:
 * `db` otomatis menunjuk ke database satker milik pengguna yang sedang membuat permintaan.
 *
 * Perubahan struktur tabel ditulis sebagai "MIGRASI" bernomor di bawah.
 * Migrasi hanya berjalan sekali dan berurutan, jadi data lama tidak hilang.
 * Jika suatu saat perlu kolom baru, TAMBAHKAN migrasi baru di akhir daftar —
 * jangan mengubah migrasi yang sudah ada.
 */
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { adaKunciServer, bukaKunci, EKSTENSI_TERENKRIPSI, kunciDenganKunciServer, terenkripsi } from './enkripsi.ts';

export const DATA_DIR = path.resolve(process.env.DATA_DIR || './data');
export const SATKER_DIR = path.join(DATA_DIR, 'satker');
fs.mkdirSync(SATKER_DIR, { recursive: true });

/** Satker yang menjadi pemilik data lama (sebelum aplikasi menjadi multi-satker) */
const SATKER_AWAL = { kode: (process.env.SATKER_AWAL_KODE ?? '1220').trim(), nama: (process.env.SATKER_AWAL_NAMA ?? 'BPS Kabupaten Padang Lawas Utara').trim() };

const bukaFile = (jalur: string) => {
  const d = new DatabaseSync(jalur);
  d.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  return d;
};

/* ======================= DATABASE MASTER ======================= */
const MIGRASI_MASTER: string[] = [
  /* 1 — struktur awal master */ `
  CREATE TABLE pengaturan (kunci TEXT PRIMARY KEY, nilai TEXT NOT NULL);
  CREATE TABLE satker (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kode TEXT NOT NULL UNIQUE,
    nama TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'aktif',
    dibuat TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );
  CREATE TABLE pemilik (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    nama TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    dibuat TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );
  -- indeks username: satu username hanya boleh ada di satu satker (agar login cukup username + sandi)
  CREATE TABLE akun (
    username TEXT PRIMARY KEY COLLATE NOCASE,
    satker_id INTEGER NOT NULL REFERENCES satker(id),
    pengguna_id INTEGER
  );
  CREATE INDEX idx_akun_satker ON akun(satker_id);
  CREATE TABLE sesi (
    id TEXT PRIMARY KEY,
    jenis TEXT NOT NULL DEFAULT 'satker',
    satker_id INTEGER,
    pengguna_id INTEGER NOT NULL,
    dibuat INTEGER NOT NULL,
    terakhir_aktif INTEGER NOT NULL,
    ip TEXT, user_agent TEXT,
    dicabut INTEGER
  );
  CREATE INDEX idx_sesi_pengguna ON sesi(satker_id, pengguna_id);
  CREATE TABLE log_masuk (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    waktu TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    satker_id INTEGER,
    username TEXT, ip TEXT, user_agent TEXT, hasil TEXT NOT NULL
  );
  CREATE INDEX idx_log_masuk ON log_masuk(satker_id, waktu);
  CREATE TABLE riwayat_pemilik (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    waktu TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    pemilik TEXT, aksi TEXT NOT NULL, detail TEXT
  );
  `,
  /* 2 — sambungan Auto POK per satker, diatur HANYA oleh Master (kunci API terenkripsi) */ `
  CREATE TABLE integrasi_pok (
    satker_id INTEGER PRIMARY KEY REFERENCES satker(id),
    url TEXT NOT NULL,
    kunci TEXT NOT NULL,
    disimpan TEXT NOT NULL,
    oleh TEXT
  );
  `,
  /* 3 — akun Master pindah ke aplikasi Master Admin: sesi bisa ditandai "lewat Master Admin", akun pemilik lama dihapus */ `
  ALTER TABLE sesi ADD COLUMN lewat TEXT;
  UPDATE sesi SET dicabut = CAST(strftime('%s','now') AS INTEGER) * 1000 WHERE jenis = 'pemilik' AND dicabut IS NULL;
  DELETE FROM pemilik;
  `,
];

function jalankanMigrasi(d: DatabaseSync, daftar: string[], label: string) {
  d.exec('CREATE TABLE IF NOT EXISTS _migrasi (versi INTEGER PRIMARY KEY, waktu TEXT)');
  const row = d.prepare('SELECT MAX(versi) AS v FROM _migrasi').get() as { v: number | null };
  const sekarang = row?.v ?? 0;
  daftar.forEach((sql, i) => {
    const versi = i + 1;
    if (versi <= sekarang) return;
    d.exec('BEGIN');
    try {
      d.exec(sql);
      d.prepare("INSERT INTO _migrasi VALUES (?, datetime('now','localtime'))").run(versi);
      d.exec('COMMIT');
      console.log(`[db] ${label}: migrasi ${versi} selesai`);
    } catch (e) {
      d.exec('ROLLBACK');
      throw e;
    }
  });
}

/** Pindahkan data versi lama (satu satker, file di DATA_DIR langsung) menjadi satker pertama — sekali saja. */
function pindahkanDataLama() {
  const lama = path.join(DATA_DIR, 'seemitra.db');
  if (fs.existsSync(path.join(DATA_DIR, 'master.db')) || !fs.existsSync(lama)) return false;
  const tujuan = path.join(SATKER_DIR, SATKER_AWAL.kode);
  fs.mkdirSync(tujuan, { recursive: true });
  for (const f of ['seemitra.db', 'seemitra.db-wal', 'seemitra.db-shm', 'template', 'cadangan']) {
    if (fs.existsSync(path.join(DATA_DIR, f))) fs.renameSync(path.join(DATA_DIR, f), path.join(tujuan, f));
  }
  console.log(`[db] data lama dipindahkan menjadi satker ${SATKER_AWAL.kode} (${SATKER_AWAL.nama})`);
  return true;
}
const adaDataLama = pindahkanDataLama();

export const master = bukaFile(path.join(DATA_DIR, 'master.db'));
jalankanMigrasi(master, MIGRASI_MASTER, 'master');

/* ======================= DATABASE PER SATKER ======================= */
export type Satker = { id: number; kode: string; nama: string; status: string };
export type Penyewa = { satker: Satker; db: DatabaseSync; folder: string };
const tembolokSatker = new Map<string, Penyewa>();
/** Satker milik permintaan yang sedang berjalan (diisi saat login / oleh wajibLogin) */
export const konteksSatker = new AsyncLocalStorage<Penyewa>();

export const POLA_KODE_SATKER = /^\d{4}$/;
export const cariSatker = (kode: string) => master.prepare('SELECT id, kode, nama, status FROM satker WHERE kode = ?').get(kode) as Satker | undefined;
export const cariSatkerId = (id: number) => master.prepare('SELECT id, kode, nama, status FROM satker WHERE id = ?').get(id) as Satker | undefined;

/** Membuka (atau membuat) database satker; migrasi dijalankan saat pertama dibuka. */
export function bukaSatker(satker: Satker): Penyewa {
  const ada = tembolokSatker.get(satker.kode);
  if (ada) { ada.satker = satker; return ada; }
  if (!POLA_KODE_SATKER.test(satker.kode)) throw new Error('Kode satker tidak valid');
  const folder = path.join(SATKER_DIR, satker.kode);
  fs.mkdirSync(path.join(folder, 'template'), { recursive: true });
  fs.mkdirSync(path.join(folder, 'cadangan'), { recursive: true });
  const d = bukaFile(path.join(folder, 'seemitra.db'));
  jalankanMigrasi(d, MIGRASI, `satker ${satker.kode}`);
  const p: Penyewa = { satker, db: d, folder };
  tembolokSatker.set(satker.kode, p);
  konteksSatker.run(p, segelRiwayatLama);
  return p;
}
/** Menjalankan fungsi dengan `db` menunjuk ke database satker tertentu. */
export function diSatker<T>(satker: Satker, fn: () => T): T {
  return konteksSatker.run(bukaSatker(satker), fn);
}
export const satkerAktif = () => konteksSatker.getStore()?.satker;
export const folderCadangan = () => path.join(wajibKonteks().folder, 'cadangan');
export const folderTemplate = () => path.join(wajibKonteks().folder, 'template');
function wajibKonteks() {
  const p = konteksSatker.getStore();
  if (!p) throw new Error('Permintaan ini tidak terikat ke satker mana pun.');
  return p;
}

/** `db` = database satker milik permintaan yang sedang berjalan. */
export const db: DatabaseSync = new Proxy({} as DatabaseSync, {
  get(_t, nama) {
    const d = wajibKonteks().db as unknown as Record<string | symbol, unknown>;
    const v = d[nama];
    return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(d) : v;
  },
});

/* ---------- indeks username global (master) ---------- */
export const usernameTerpakai = (u: string) =>
  Boolean(master.prepare('SELECT 1 FROM akun WHERE username = ? COLLATE NOCASE').get(u) || master.prepare('SELECT 1 FROM pemilik WHERE username = ? COLLATE NOCASE').get(u));
/** Mencatat username baru untuk satker yang sedang aktif; gagal bila username sudah dipakai di mana pun. */
export function pesanUsername(u: string) {
  if (master.prepare('SELECT 1 FROM pemilik WHERE username = ? COLLATE NOCASE').get(u)) throw new Error('username terpakai');
  master.prepare('INSERT INTO akun (username, satker_id) VALUES (?, ?)').run(u, wajibKonteks().satker.id);
}
export const tautkanUsername = (u: string, idPengguna: number) => master.prepare('UPDATE akun SET pengguna_id = ? WHERE username = ? COLLATE NOCASE').run(idPengguna, u);
export const lepasUsername = (u: string) => master.prepare('DELETE FROM akun WHERE username = ? COLLATE NOCASE AND satker_id = ?').run(u, wajibKonteks().satker.id);

const MIGRASI: string[] = [
  /* 1 — struktur awal */ `
  CREATE TABLE pengaturan (kunci TEXT PRIMARY KEY, nilai TEXT NOT NULL);
  CREATE TABLE pengguna (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    nama TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    peran TEXT NOT NULL DEFAULT 'operator',
    dibuat TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );
  CREATE TABLE mitra (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sobat_id TEXT, nama TEXT NOT NULL, nik TEXT, jenis_kelamin TEXT,
    pekerjaan TEXT, alamat TEXT, kecamatan TEXT, desa TEXT,
    no_hp TEXT, email TEXT, bank TEXT, no_rekening TEXT,
    status TEXT NOT NULL DEFAULT 'aktif', catatan TEXT,
    dibuat TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    diubah TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    dihapus TEXT
  );
  CREATE TABLE kegiatan (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nama TEXT NOT NULL, singkatan TEXT, jenis TEXT NOT NULL DEFAULT 'Survei',
    tanggal_mulai TEXT NOT NULL, tanggal_selesai TEXT NOT NULL,
    bulan_honor TEXT NOT NULL,           -- format YYYY-MM (bulan pencairan honor / bulan SPK)
    satuan TEXT NOT NULL DEFAULT 'Dokumen',
    mak TEXT,                            -- kode beban anggaran
    target_petugas INTEGER,
    tarif TEXT NOT NULL DEFAULT '{}',    -- JSON: { "PPL": 5000, "PML": 6000 }
    keterangan TEXT,
    dibuat TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    diubah TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    dihapus TEXT
  );
  CREATE TABLE penugasan (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kegiatan_id INTEGER NOT NULL REFERENCES kegiatan(id) ON DELETE CASCADE,
    mitra_id INTEGER NOT NULL REFERENCES mitra(id) ON DELETE CASCADE,
    peran TEXT NOT NULL,
    volume REAL NOT NULL DEFAULT 0,
    tarif REAL NOT NULL DEFAULT 0,
    catatan TEXT,
    dibuat TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    UNIQUE (kegiatan_id, mitra_id, peran)
  );
  CREATE TABLE nomor_dokumen (
    bulan TEXT NOT NULL, mitra_id INTEGER NOT NULL, urut INTEGER NOT NULL,
    PRIMARY KEY (bulan, mitra_id)
  );
  CREATE TABLE spk_bulan (             -- tanggal SPK yang terakhir dipakai per bulan (dipakai lagi oleh BAST)
    bulan TEXT PRIMARY KEY, tanggal_spk TEXT, tanggal_mulai TEXT, tanggal_selesai TEXT
  );
  CREATE TABLE batas_honor (tahun INTEGER PRIMARY KEY, nominal REAL NOT NULL);
  CREATE TABLE riwayat (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    waktu TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    pengguna TEXT, aksi TEXT NOT NULL, detail TEXT
  );
  CREATE INDEX idx_penugasan_mitra ON penugasan(mitra_id);
  CREATE INDEX idx_kegiatan_bulan ON kegiatan(bulan_honor);
  `,
  /* 2 — pendaftaran akun: akun baru menunggu persetujuan admin */ `
  ALTER TABLE pengguna ADD COLUMN status TEXT NOT NULL DEFAULT 'aktif';
  `,
  /* 3 — SBML per peran (PPL/PML/Pengolahan/…) per tahun; batas lama disalin ke setiap peran */ `
  CREATE TABLE sbml (
    tahun INTEGER NOT NULL, peran TEXT NOT NULL, nominal REAL NOT NULL,
    PRIMARY KEY (tahun, peran)
  );
  INSERT INTO sbml (tahun, peran, nominal)
    SELECT b.tahun, p.value, b.nominal FROM batas_honor b,
      json_each(COALESCE((SELECT json_extract(nilai, '$.daftar_peran') FROM pengaturan WHERE kunci = 'umum'), '["PPL","PML","Pengolahan"]')) p;
  `,
  /* 4 — catat siapa yang mengentri penugasan (berguna bila beberapa pegawai mengisi kegiatan berbeda) */ `
  ALTER TABLE penugasan ADD COLUMN dibuat_oleh TEXT;
  `,
  /* 5 — bulan kegiatan & kegiatan bulanan (seri)
     - bulan_kegiatan: bulan pelaksanaan (dari tanggal selesai) → dasar SBML, SPK & BAST
     - bulan_honor kini berarti BULAN PEMBAYARAN; yang dulu otomatis disamakan dgn bulan selesai digeser ke bulan berikutnya (n+1)
     - seri_id: mengelompokkan kegiatan bulanan sepanjang tahun */ `
  ALTER TABLE kegiatan ADD COLUMN bulan_kegiatan TEXT;
  ALTER TABLE kegiatan ADD COLUMN seri_id INTEGER;
  UPDATE kegiatan SET bulan_kegiatan = substr(tanggal_selesai, 1, 7);
  UPDATE kegiatan SET bulan_honor = strftime('%Y-%m', date(tanggal_selesai, 'start of month', '+1 month'))
    WHERE bulan_honor = substr(tanggal_selesai, 1, 7);
  CREATE INDEX idx_kegiatan_bulan_kegiatan ON kegiatan(bulan_kegiatan);
  CREATE INDEX idx_kegiatan_seri ON kegiatan(seri_id);
  `,
  /* 6 — keamanan: versi sesi per pengguna. Dinaikkan saat keluar / ganti sandi → cookie lama otomatis tidak berlaku */ `
  ALTER TABLE pengguna ADD COLUMN versi_sesi INTEGER NOT NULL DEFAULT 0;
  `,
  /* 7 — undangan pendaftaran: admin membuat tautan sekali pakai (berlaku 72 jam).
     Yang disimpan hanya HASH token, bukan token aslinya. Tabel ini sengaja TIDAK ikut cadangan. */ `
  CREATE TABLE undangan (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    hash_token TEXT NOT NULL UNIQUE,
    peran TEXT NOT NULL DEFAULT 'operator',
    untuk TEXT,
    dibuat_oleh TEXT,
    dibuat TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    kedaluwarsa TEXT NOT NULL,
    dipakai TEXT,
    dipakai_oleh TEXT
  );
  `,
  /* 8 — keamanan lanjutan:
     - sesi: setiap login = satu baris (bisa dilihat & dicabut dari menu "Sesi aktif")
     - log_masuk: catatan setiap percobaan masuk (berhasil/gagal)
     - pengguna: verifikasi 2 langkah (TOTP) & izin ekspor
     - riwayat: rantai hash (tidak bisa diubah/dihapus diam-diam) + id pengguna */ `
  CREATE TABLE sesi (
    id TEXT PRIMARY KEY,
    pengguna_id INTEGER NOT NULL,
    dibuat INTEGER NOT NULL,
    terakhir_aktif INTEGER NOT NULL,
    ip TEXT, user_agent TEXT,
    dicabut INTEGER
  );
  CREATE INDEX idx_sesi_pengguna ON sesi(pengguna_id);
  CREATE TABLE log_masuk (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    waktu TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    username TEXT, ip TEXT, user_agent TEXT, hasil TEXT NOT NULL
  );
  CREATE INDEX idx_log_masuk_waktu ON log_masuk(waktu);
  ALTER TABLE pengguna ADD COLUMN totp_rahasia TEXT;
  ALTER TABLE pengguna ADD COLUMN totp_aktif INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE pengguna ADD COLUMN boleh_ekspor INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE riwayat ADD COLUMN pengguna_id INTEGER;
  ALTER TABLE riwayat ADD COLUMN hash TEXT;
  CREATE TRIGGER riwayat_tanpa_hapus BEFORE DELETE ON riwayat
    BEGIN SELECT RAISE(ABORT, 'Riwayat aktivitas tidak boleh dihapus.'); END;
  CREATE TRIGGER riwayat_tanpa_ubah BEFORE UPDATE ON riwayat WHEN OLD.hash IS NOT NULL
    BEGIN SELECT RAISE(ABORT, 'Riwayat aktivitas tidak boleh diubah.'); END;
  `,
  /* 9 — undangan bisa menetapkan username (pendaftar tidak bisa menggantinya) */ `
  ALTER TABLE undangan ADD COLUMN username TEXT;
  `,
  /* 10 — kegiatan terhubung ke rincian POK di Auto POK.
     pok_item = kunci tetap rincian (sama di setiap revisi, jadi angka selalu mengikuti POK terbaru);
     pok_info = salinan angka saat dipilih (JSON), untuk menandai bila POK sudah direvisi */ `
  ALTER TABLE kegiatan ADD COLUMN pok_item TEXT;
  ALTER TABLE kegiatan ADD COLUMN pok_info TEXT;
  CREATE INDEX idx_kegiatan_pok ON kegiatan(pok_item);
  `,
  /* 11 — PROGRES KEGIATAN & PETUGAS.
     progres_impor = satu kali impor/tarikan rekap (file manual dari ketua tim, atau otomatis dari Fasih SM).
       kolom_status = daftar nama status apa adanya dari file (mis. "SUBMITTED BY PENCACAH") → berlaku untuk survei apa pun;
       ringkasan = total per status (disimpan selamanya untuk grafik tren, walau rincian lama dipangkas).
     progres_baris = rincian per wilayah (SLS/sub-SLS) per petugas; status = JSON { "<status>": jumlah }.
     progres_fasih = pengaturan penarikan otomatis dari Fasih SM per kegiatan (prototipe).
     dokumen_terbit = catatan SPK/BAST yang sudah dibuat per mitra per kegiatan (untuk progres administrasi). */ `
  CREATE TABLE progres_impor (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kegiatan_id INTEGER NOT NULL REFERENCES kegiatan(id) ON DELETE CASCADE,
    sumber TEXT NOT NULL DEFAULT 'manual',
    nama_file TEXT,
    kolom_status TEXT NOT NULL DEFAULT '[]',
    ringkasan TEXT NOT NULL DEFAULT '{}',
    jumlah_baris INTEGER NOT NULL DEFAULT 0,
    diimpor_oleh TEXT,
    waktu TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX idx_progres_impor_kegiatan ON progres_impor(kegiatan_id, id);
  CREATE TABLE progres_baris (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    impor_id INTEGER NOT NULL REFERENCES progres_impor(id) ON DELETE CASCADE,
    kode_wilayah TEXT, kode_kec TEXT, nama_kec TEXT, kode_desa TEXT, nama_desa TEXT,
    kode_sls TEXT, nama_sls TEXT, sub_sls TEXT,
    email TEXT, nama TEXT NOT NULL, peran TEXT,
    total REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT '{}'
  );
  CREATE INDEX idx_progres_baris_impor ON progres_baris(impor_id);
  CREATE TABLE progres_fasih (
    kegiatan_id INTEGER PRIMARY KEY REFERENCES kegiatan(id) ON DELETE CASCADE,
    survei TEXT, periode TEXT, otomatis INTEGER NOT NULL DEFAULT 0,
    terakhir TEXT, pesan TEXT
  );
  CREATE TABLE dokumen_terbit (
    jenis TEXT NOT NULL, bulan TEXT NOT NULL, mitra_id INTEGER NOT NULL, kegiatan_id INTEGER NOT NULL,
    waktu TEXT NOT NULL DEFAULT (datetime('now','localtime')), oleh TEXT,
    PRIMARY KEY (jenis, bulan, mitra_id, kegiatan_id)
  );
  `,
  /* 12 — RO (Rincian Output) kegiatan untuk pengelompokan di menu Progres, mis. 2906.BMA.006.
     Bila kosong, RO diambil dari kode MAK; bila MAK juga kosong, aplikasi menyarankan RO dari nama kegiatan. */ `
  ALTER TABLE kegiatan ADD COLUMN ro TEXT;
  `,
  /* 13 — Tren progres per petugas & penilaian mitra.
     progres_petugas = ringkasan per petugas untuk SETIAP impor progres (tidak dipangkas) → time series
       untuk deteksi petugas yang terindikasi belum turun lapangan.
     nilai_mitra = skor kinerja mitra per kegiatan (kecepatan submit, frekuensi submit, jumlah submit di
       waktu cepat), dihitung ulang setiap kali progres kegiatan diimpor → dasar "mitra unggulan". */ `
  CREATE TABLE progres_petugas (
    impor_id INTEGER NOT NULL REFERENCES progres_impor(id) ON DELETE CASCADE,
    kegiatan_id INTEGER NOT NULL REFERENCES kegiatan(id) ON DELETE CASCADE,
    kunci TEXT NOT NULL, nama TEXT NOT NULL, email TEXT, peran TEXT NOT NULL DEFAULT '',
    total REAL NOT NULL DEFAULT 0, selesai REAL NOT NULL DEFAULT 0, terkirim REAL NOT NULL DEFAULT 0,
    draf REAL NOT NULL DEFAULT 0, ditolak REAL NOT NULL DEFAULT 0, belum REAL NOT NULL DEFAULT 0,
    wilayah INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (impor_id, kunci, peran)
  );
  CREATE INDEX idx_progres_petugas_kegiatan ON progres_petugas(kegiatan_id, kunci);
  CREATE TABLE nilai_mitra (
    kegiatan_id INTEGER NOT NULL REFERENCES kegiatan(id) ON DELETE CASCADE,
    mitra_id INTEGER NOT NULL REFERENCES mitra(id) ON DELETE CASCADE,
    peran TEXT NOT NULL DEFAULT '',
    skor REAL NOT NULL DEFAULT 0,
    komponen TEXT NOT NULL DEFAULT '{}',
    dihitung TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    PRIMARY KEY (kegiatan_id, mitra_id, peran)
  );
  CREATE INDEX idx_nilai_mitra_mitra ON nilai_mitra(mitra_id);
  `,
  /* 14 — Penilaian MANUAL mitra per kegiatan oleh admin/operator (1–5 bintang per aspek + catatan).
     nilai_gabungan = skor akhir per (kegiatan, mitra): 70% otomatis (progres) + 30% manual (rata-rata penilai);
     bila hanya salah satu yang ada, itulah skornya. Skala manual 1–5 → 0–100. */ `
  CREATE TABLE nilai_manual (
    kegiatan_id INTEGER NOT NULL REFERENCES kegiatan(id) ON DELETE CASCADE,
    mitra_id INTEGER NOT NULL REFERENCES mitra(id) ON DELETE CASCADE,
    penilai_id INTEGER NOT NULL,
    penilai_nama TEXT NOT NULL,
    ketepatan INTEGER NOT NULL CHECK (ketepatan BETWEEN 1 AND 5),
    kualitas INTEGER NOT NULL CHECK (kualitas BETWEEN 1 AND 5),
    sikap INTEGER NOT NULL CHECK (sikap BETWEEN 1 AND 5),
    nilai REAL NOT NULL,
    catatan TEXT,
    dibuat TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    diubah TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    PRIMARY KEY (kegiatan_id, mitra_id, penilai_id)
  );
  CREATE INDEX idx_nilai_manual_mitra ON nilai_manual(mitra_id);
  CREATE VIEW nilai_gabungan AS
  SELECT kegiatan_id, mitra_id, MAX(otomatis) AS otomatis, MAX(manual) AS manual, MAX(penilai) AS penilai,
    CASE WHEN MAX(otomatis) IS NULL THEN MAX(manual)
         WHEN MAX(manual) IS NULL THEN MAX(otomatis)
         ELSE ROUND(0.7 * MAX(otomatis) + 0.3 * MAX(manual), 1) END AS skor
  FROM (
    SELECT kegiatan_id, mitra_id, MAX(skor) AS otomatis, NULL AS manual, NULL AS penilai FROM nilai_mitra GROUP BY kegiatan_id, mitra_id
    UNION ALL
    SELECT kegiatan_id, mitra_id, NULL, ROUND(AVG((nilai - 1) * 25.0), 1), COUNT(*) FROM nilai_manual GROUP BY kegiatan_id, mitra_id
  ) GROUP BY kegiatan_id, mitra_id;
  `,
  /* 15 — Salinan angka saat SPK/BAST dibuat (bukti penggunaan anggaran): honor, MAK, nomor, rincian peran.
     Baris lama (sebelum migrasi ini) kosong → rekap memakai angka penugasan saat ini. */ `
  ALTER TABLE dokumen_terbit ADD COLUMN honor REAL;
  ALTER TABLE dokumen_terbit ADD COLUMN mak TEXT;
  ALTER TABLE dokumen_terbit ADD COLUMN nomor TEXT;
  ALTER TABLE dokumen_terbit ADD COLUMN rincian TEXT;
  `,
];


/* ---------------- Pengaturan umum (bisa diubah dari menu Pengaturan) ---------------- */
export type Pengaturan = {
  nama_kantor: string;
  wilayah: string;
  alamat_kantor: string;
  ppk_nama: string;
  ppk_nip: string;
  ppk_jabatan: string;
  format_nomor_spk: string;
  format_nomor_bast: string;
  daftar_peran: string[];
  daftar_satuan: string[];
  daftar_jenis: string[];
  /** Persen dari SBML untuk mulai memberi peringatan "hampir mencapai SBML" */
  ambang_sbml: number;
  /** Bulan pembayaran otomatis = bulan kegiatan + jeda ini (bawaan 1 → dibayar bulan berikutnya) */
  jeda_pembayaran: number;
  /** false (bawaan) = akun baru hanya bisa dibuat lewat tautan undangan dari admin */
  pendaftaran_terbuka: boolean;
  /** Admin diberi peringatan di Beranda bila satu pengguna mengekspor/membuat dokumen lebih dari ini dalam sehari */
  batas_ekspor_harian: number;
};

export const PENGATURAN_AWAL: Pengaturan = {
  nama_kantor: 'BPS Kabupaten Padang Lawas Utara',
  wilayah: 'Kabupaten Padang Lawas Utara',
  alamat_kantor:
    'Jl. Lintas Gunung Tua-Padangsidimpuan Km. 5, Sigama, Kec. Padang Bolak, Kabupaten Padang Lawas Utara, Sumatera Utara 22753',
  ppk_nama: 'Ashabul Kahfi Sipahutar, S.Tr.Stat.',
  ppk_nip: '200004022023021004',
  ppk_jabatan: 'Pejabat Pembuat Komitmen',
  format_nomor_spk: '{urut}/PPK/PPIS/SPK/{bulan}/{tahun}',
  format_nomor_bast: '{urut}/PPK/PPIS/BAST/{bulan}/{tahun}',
  daftar_peran: ['PPL', 'PML', 'Pengolahan'],
  daftar_satuan: ['Dokumen', 'Ruta', 'BS', 'SLS', 'Usaha', 'Desa', 'OB', 'Kegiatan'],
  daftar_jenis: ['Survei', 'Sensus', 'Lainnya'],
  ambang_sbml: 80,
  jeda_pembayaran: 1,
  pendaftaran_terbuka: false,
  batas_ekspor_harian: 10,
};

export function ambilPengaturan(): Pengaturan {
  const row = db.prepare("SELECT nilai FROM pengaturan WHERE kunci = 'umum'").get() as { nilai: string } | undefined;
  return { ...PENGATURAN_AWAL, ...(row ? JSON.parse(row.nilai) : {}) };
}
export function simpanPengaturan(p: Partial<Pengaturan>) {
  const baru = { ...ambilPengaturan(), ...p };
  db.prepare("INSERT INTO pengaturan VALUES ('umum', ?) ON CONFLICT(kunci) DO UPDATE SET nilai = excluded.nilai").run(
    JSON.stringify(baru),
  );
  return baru;
}

/**
 * Kunci rahasia untuk tanda tangan sesi login.
 * - Production: WAJIB diisi lewat variabel lingkungan SESSION_SECRET (minimal 32 karakter) di Railway.
 *   Mengganti nilainya = semua orang otomatis keluar (berguna bila ada kebocoran).
 * - Tanpa SESSION_SECRET (pengembangan lokal): kunci dibuat otomatis dan disimpan di database.
 *   Kunci di database TIDAK PERNAH ikut ke file cadangan.
 */
const KUNCI_ENV = (process.env.SESSION_SECRET ?? '').trim();
if (KUNCI_ENV && KUNCI_ENV.length < 32) throw new Error('SESSION_SECRET minimal 32 karakter (buat dengan: openssl rand -hex 32).');
if (!KUNCI_ENV && process.env.NODE_ENV === 'production') {
  console.warn('[keamanan] SESSION_SECRET belum diisi — memakai kunci di database. Isi SESSION_SECRET di Railway → Variables.');
}
export function kunciRahasia(): string {
  if (KUNCI_ENV) return KUNCI_ENV;
  const row = master.prepare("SELECT nilai FROM pengaturan WHERE kunci = 'rahasia'").get() as { nilai: string } | undefined;
  if (row) return row.nilai;
  const k = crypto.randomBytes(32).toString('hex');
  master.prepare("INSERT INTO pengaturan VALUES ('rahasia', ?)").run(k);
  return k;
}

/** Pengguna yang sedang membuat permintaan (diisi oleh wajibLogin) — dipakai catat() untuk mengisi pengguna_id. */
export const konteksPengguna = new AsyncLocalStorage<{ id: number }>();

/* ---------------- Riwayat aktivitas: rantai hash ----------------
 * Setiap baris menyimpan hash = SHA256(hash baris sebelumnya + isi baris).
 * Bila ada baris yang diubah/dihapus langsung di database, rantai putus dan terdeteksi oleh /api/riwayat/verifikasi.
 * Database juga menolak UPDATE/DELETE pada riwayat (trigger di migrasi 8). */
const PEMISAH = '\u001f';
const hashBaris = (sebelum: string, b: { waktu: string; pengguna_id: number | null; pengguna: string | null; aksi: string; detail: string | null }) =>
  crypto.createHash('sha256').update([sebelum, b.waktu, b.pengguna_id ?? '', b.pengguna ?? '', b.aksi, b.detail ?? ''].join(PEMISAH)).digest('hex');
const hashTerakhir = () => (db.prepare('SELECT hash FROM riwayat WHERE hash IS NOT NULL ORDER BY id DESC LIMIT 1').get() as { hash: string } | undefined)?.hash ?? '';

export function catat(pengguna: string | undefined, aksi: string, detail?: string) {
  const b = {
    waktu: (db.prepare("SELECT datetime('now','localtime') w").get() as { w: string }).w,
    pengguna_id: konteksPengguna.getStore()?.id ?? null,
    pengguna: String(pengguna ?? '-').slice(0, 200), aksi: String(aksi).slice(0, 200),
    detail: detail === undefined || detail === null ? null : String(detail).slice(0, 2000),
  };
  db.prepare('INSERT INTO riwayat (waktu, pengguna_id, pengguna, aksi, detail, hash) VALUES (?, ?, ?, ?, ?, ?)')
    .run(b.waktu, b.pengguna_id, b.pengguna, b.aksi, b.detail, hashBaris(hashTerakhir(), b));
}

/** Menyegel baris riwayat lama (sebelum ada rantai hash) — dijalankan sekali saat server hidup. */
function segelRiwayatLama() {
  const lama = db.prepare('SELECT id, waktu, pengguna_id, pengguna, aksi, detail FROM riwayat WHERE hash IS NULL ORDER BY id').all() as
    { id: number; waktu: string; pengguna_id: number | null; pengguna: string | null; aksi: string; detail: string | null }[];
  if (!lama.length) return;
  transaksi(() => {
    const st = db.prepare('UPDATE riwayat SET hash = ? WHERE id = ?');
    for (const b of lama) {
      const sebelum = (db.prepare('SELECT hash FROM riwayat WHERE id < ? AND hash IS NOT NULL ORDER BY id DESC LIMIT 1').get(b.id) as { hash: string } | undefined)?.hash ?? '';
      st.run(hashBaris(sebelum, b), b.id);
    }
  });
  console.log(`[riwayat] ${lama.length} baris lama disegel ke rantai hash`);
}

/** Memeriksa keutuhan seluruh rantai riwayat. */
export function verifikasiRiwayat() {
  const baris = db.prepare('SELECT id, waktu, pengguna_id, pengguna, aksi, detail, hash FROM riwayat ORDER BY id').iterate() as Iterable<
    { id: number; waktu: string; pengguna_id: number | null; pengguna: string | null; aksi: string; detail: string | null; hash: string | null }>;
  let sebelum = '', jumlah = 0, idSebelum = 0;
  for (const b of baris) {
    jumlah++;
    if (!b.hash || hashBaris(sebelum, b) !== b.hash) return { utuh: false, jumlah, rusak_di: b.id, pesan: `Rantai putus di baris #${b.id} (setelah #${idSebelum}). Ada data riwayat yang diubah atau dihapus di luar aplikasi.` };
    sebelum = b.hash; idSebelum = b.id;
  }
  return { utuh: true, jumlah, rusak_di: null, pesan: `Semua ${jumlah} baris riwayat utuh.` };
}

/** Jalankan beberapa perintah sekaligus: semua berhasil, atau semua dibatalkan. */
export function transaksi<T>(fn: () => T): T {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

/* ---------------- Cadangan data (format JSON, bisa dipulihkan dari menu Pengaturan) ----------------
 * Catatan: tabel `undangan` sengaja tidak dicadangkan (tautan undangan bersifat sementara). */
export const TABEL_CADANGAN = ['pengaturan', 'pengguna', 'mitra', 'kegiatan', 'penugasan', 'nomor_dokumen', 'spk_bulan', 'batas_honor', 'sbml', 'riwayat', 'progres_impor', 'progres_baris', 'progres_fasih', 'dokumen_terbit', 'progres_petugas', 'nilai_mitra', 'nilai_manual'];
/** Tabel yang ikut diekspor tetapi TIDAK ditimpa saat pemulihan (akun & jejak audit tetap milik server ini) */
const TABEL_TIDAK_DITIMPA = ['pengguna', 'riwayat'];
/** Kolom rahasia yang tidak pernah ikut file cadangan */
const KOLOM_RAHASIA: Record<string, string[]> = { pengguna: ['password_hash', 'totp_rahasia', 'versi_sesi'] };

export function isiCadangan() {
  const tabel: Record<string, unknown[]> = {};
  for (const t of TABEL_CADANGAN) {
    // kunci sesi tidak pernah diekspor: siapa pun yang memegang file cadangan tidak bisa memalsukan login
    // sambungan Auto POK (berisi kunci API) juga tidak pernah ikut file cadangan
    const baris = db.prepare(t === 'pengaturan' ? "SELECT * FROM pengaturan WHERE kunci NOT IN ('rahasia', 'autopok')" : `SELECT * FROM ${t}`).all() as Record<string, unknown>[];
    const buang = KOLOM_RAHASIA[t] ?? [];
    tabel[t] = buang.length ? baris.map((b) => Object.fromEntries(Object.entries(b).filter(([k]) => !buang.includes(k)))) : baris;
  }
  const template: Record<string, string> = {};
  for (const f of fs.readdirSync(folderTemplate())) template[f] = fs.readFileSync(path.join(folderTemplate(), f)).toString('base64');
  return { aplikasi: 'seemitra-lite', versi: MIGRASI.length, dibuat: new Date().toISOString(), tabel, template };
}

/** Nama file template yang boleh ada di file cadangan */
const TEMPLATE_SAH = ['spk.docx', 'bast.docx'];

/** Memeriksa isi cadangan tanpa mengubah apa pun; mengembalikan jumlah baris per tabel. */
export function validasiCadangan(data: ReturnType<typeof isiCadangan>) {
  if (data?.aplikasi !== 'seemitra-lite' || !data.tabel || typeof data.tabel !== 'object') throw new GagalCadangan('File ini bukan file cadangan Seemitra Lite.');
  // 1) Periksa seluruh isi file DULU — belum ada data yang diubah sampai semuanya lolos
  for (const t of TABEL_CADANGAN) {
    const baris = data.tabel[t] ?? [];
    if (!Array.isArray(baris)) throw new GagalCadangan(`Isi tabel "${t}" di file cadangan rusak.`);
    const kolomSah = new Set((db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((k) => k.name));
    for (const b of baris as Record<string, unknown>[]) {
      if (!b || typeof b !== 'object') throw new GagalCadangan(`Isi tabel "${t}" di file cadangan rusak.`);
      for (const k of Object.keys(b)) if (!kolomSah.has(k)) throw new GagalCadangan(`Kolom "${k}" tidak dikenal di tabel "${t}". File cadangan ditolak.`);
    }
  }
  const template = Object.entries(data.template ?? {});
  for (const [f, b64] of template) {
    if (!TEMPLATE_SAH.includes(f) || typeof b64 !== 'string') throw new GagalCadangan(`File template "${f}" tidak dikenal. File cadangan ditolak.`);
  }
  return { jumlah: Object.fromEntries(TABEL_CADANGAN.map((t) => [t, ((data.tabel[t] ?? []) as unknown[]).length])), template: template.map(([f]) => f), dibuat: data.dibuat, versi: data.versi };
}

export function pulihkanCadangan(data: ReturnType<typeof isiCadangan>) {
  validasiCadangan(data);
  const template = Object.entries(data.template ?? {});
  simpanCadanganKeFile('sebelum-pemulihan');
  // 2) Kunci sesi yang sedang berlaku dipertahankan (baris 'rahasia' dari file lama diabaikan)
  const kunciLama = db.prepare("SELECT nilai FROM pengaturan WHERE kunci = 'rahasia'").get() as { nilai: string } | undefined;
  const sambunganPok = db.prepare("SELECT nilai FROM pengaturan WHERE kunci = 'autopok'").get() as { nilai: string } | undefined;
  const akunBaru: [string, number][] = [];
  transaksi(() => {
    db.exec('PRAGMA defer_foreign_keys = ON');
    for (const t of [...TABEL_CADANGAN].reverse()) if (!TABEL_TIDAK_DITIMPA.includes(t)) db.exec(`DELETE FROM ${t}`);
    // akun: yang sudah ada dipertahankan (sandi & 2FA tidak ada di file); akun dari file yang belum ada
    // dibuat tanpa sandi → admin perlu mengatur ulang sandinya dari menu Pengguna
    for (const u of (data.tabel.pengguna ?? []) as Record<string, unknown>[]) {
      // username yang sudah dipakai (di satker ini ATAU satker lain) tidak dibuat ulang
      if (typeof u.username !== 'string' || !/^[A-Za-z0-9._-]{3,30}$/.test(u.username) || db.prepare('SELECT 1 FROM pengguna WHERE username = ? COLLATE NOCASE').get(u.username) || usernameTerpakai(u.username)) continue;
      const r = db.prepare("INSERT INTO pengguna (username, nama, password_hash, peran, status) VALUES (?, ?, '!', ?, 'aktif')").run(
        u.username, String(u.nama ?? u.username), ['admin', 'operator', 'pengamat'].includes(String(u.peran)) ? String(u.peran) : 'operator');
      akunBaru.push([u.username, Number(r.lastInsertRowid)]);
    }
    for (const t of TABEL_CADANGAN) {
      if (TABEL_TIDAK_DITIMPA.includes(t)) continue;
      for (const baris of (data.tabel[t] ?? []) as Record<string, unknown>[]) {
        if (t === 'pengaturan' && (baris.kunci === 'rahasia' || baris.kunci === 'autopok')) continue;
        const kolom = Object.keys(baris);
        if (!kolom.length) continue;
        db.prepare(`INSERT INTO ${t} (${kolom.join(',')}) VALUES (${kolom.map(() => '?').join(',')})`).run(
          ...kolom.map((k) => baris[k] as string | number | null),
        );
      }
    }
    if (kunciLama) db.prepare("INSERT INTO pengaturan VALUES ('rahasia', ?)").run(kunciLama.nilai);
    if (sambunganPok) db.prepare("INSERT INTO pengaturan VALUES ('autopok', ?)").run(sambunganPok.nilai);
  });
  // akun yang baru dibuat dari cadangan didaftarkan ke indeks username global
  const sk = wajibKonteks().satker;
  for (const [u, id] of akunBaru) master.prepare('INSERT OR IGNORE INTO akun (username, satker_id, pengguna_id) VALUES (?, ?, ?)').run(u, sk.id, id);
  for (const f of fs.readdirSync(folderTemplate())) fs.rmSync(path.join(folderTemplate(), f));
  for (const [f, b64] of template) fs.writeFileSync(path.join(folderTemplate(), f), Buffer.from(b64 as string, 'base64'));
}

/** Galat pemulihan cadangan dengan pesan yang ramah (ditampilkan apa adanya ke pengguna) */
export class GagalCadangan extends Error {}

/** Menyimpan cadangan ke folder server. Bila BACKUP_KEY diisi, file dienkripsi (.seemitra-backup). */
export function simpanCadanganKeFile(awalan: string) {
  const cap = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const isi = Buffer.from(JSON.stringify(isiCadangan()));
  const nama = `${awalan}-${cap}${adaKunciServer() ? EKSTENSI_TERENKRIPSI : '.json'}`;
  fs.writeFileSync(path.join(folderCadangan(), nama), adaKunciServer() ? JSON.stringify(kunciDenganKunciServer(isi)) : isi);
  return nama;
}

/** Membaca isi file cadangan (biasa atau terenkripsi) menjadi objek cadangan. */
export function bacaIsiCadangan(teks: string, sandi?: string): ReturnType<typeof isiCadangan> {
  let data: unknown;
  try { data = JSON.parse(teks); } catch { throw new GagalCadangan('File cadangan tidak bisa dibaca. Pastikan file dari Seemitra Lite (.seemitra-backup atau .json).'); }
  if (terenkripsi(data)) {
    try { data = JSON.parse(bukaKunci(data, sandi).toString('utf8')); } catch (e) { throw new GagalCadangan((e as Error).message); }
  }
  return data as ReturnType<typeof isiCadangan>;
}

/** Dijalankan saat server hidup & setiap 6 jam: satu cadangan per hari, simpan 30 terakhir. */
export function buatCadanganOtomatis(): string | null {
  try {
    const hariIni = new Date().toISOString().slice(0, 10);
    const semua = () => fs.readdirSync(folderCadangan()).filter((f) => f.startsWith('otomatis-')).sort();
    // satu kali saja: cadangan otomatis lama tanpa enkripsi dienkripsi bila BACKUP_KEY sudah ada
    if (adaKunciServer()) {
      for (const f of fs.readdirSync(folderCadangan()).filter((x) => x.endsWith('.json'))) {
        const jalur = path.join(folderCadangan(), f);
        fs.writeFileSync(jalur.replace(/\.json$/, EKSTENSI_TERENKRIPSI), JSON.stringify(kunciDenganKunciServer(fs.readFileSync(jalur))));
        fs.rmSync(jalur);
      }
    }
    if (semua().some((f) => f.startsWith(`otomatis-${hariIni}`))) return null;
    const nama = simpanCadanganKeFile('otomatis');
    const daftar = semua();
    while (daftar.length > 30) fs.rmSync(path.join(folderCadangan(), daftar.shift()!));
    return nama;
  } catch (e) {
    console.error('[cadangan] gagal:', e);
    return null;
  }
}

/* Data lama → satker pertama: daftarkan satker & indeks username-nya di master (sekali saja) */
if (adaDataLama || (!master.prepare('SELECT 1 FROM satker').get() && fs.existsSync(path.join(SATKER_DIR, SATKER_AWAL.kode, 'seemitra.db')))) {
  master.prepare('INSERT OR IGNORE INTO satker (kode, nama) VALUES (?, ?)').run(SATKER_AWAL.kode, SATKER_AWAL.nama);
  const s1 = cariSatker(SATKER_AWAL.kode)!;
  const p = bukaSatker(s1);
  for (const u of p.db.prepare('SELECT id, username FROM pengguna').all() as { id: number; username: string }[]) {
    master.prepare('INSERT OR IGNORE INTO akun (username, satker_id, pengguna_id) VALUES (?, ?, ?)').run(u.username, s1.id, u.id);
  }
  // salin catatan masuk lama ke master
  if (adaDataLama) {
    const ins = master.prepare('INSERT INTO log_masuk (waktu, satker_id, username, ip, user_agent, hasil) VALUES (?, ?, ?, ?, ?, ?)');
    for (const r of p.db.prepare('SELECT waktu, username, ip, user_agent, hasil FROM log_masuk').all() as Record<string, string>[]) ins.run(r.waktu, s1.id, r.username, r.ip, r.user_agent, r.hasil);
    const k = p.db.prepare("SELECT nilai FROM pengaturan WHERE kunci = 'rahasia'").get() as { nilai: string } | undefined;
    if (k) master.prepare("INSERT OR IGNORE INTO pengaturan VALUES ('rahasia', ?)").run(k.nilai);
  }
}
