/**
 * INTEGRASI AUTO POK
 * Setiap satker bisa menghubungkan Seemitra Lite ke aplikasi Auto POK miliknya (alamat + kunci API).
 * - Kode beban anggaran (MAK), volume, satuan, dan jumlah anggaran dibaca LANGSUNG dari POK yang berlaku di Auto POK,
 *   jadi setiap revisi otomatis terlihat di sini tanpa unggah ulang.
 * - Kegiatan menyimpan "kunci tetap" rincian POK (pok_item) — kunci ini sama di setiap revisi.
 * - PDF POK bisa diunggah dari Seemitra → diteruskan ke Auto POK (menjadi draf revisi, atau langsung ditetapkan bila diizinkan).
 * - Honor mitra per rincian per bulan dilaporkan balik ke Auto POK (tampil di menu RPD & Realisasi Auto POK).
 *
 * Sambungan (alamat + kunci API) diatur HANYA oleh Master di konsol (tabel master.integrasi_pok, per satker);
 * admin satker cukup memakai: memilih MAK, mengunggah PDF POK, dan mengirim pemakaian honor.
 *
 * Keamanan: kunci API disimpan terenkripsi (AES-256-GCM, kunci turunan SESSION_SECRET), tidak pernah dikirim ke browser
 * dan tidak ikut file cadangan. Alamat wajib https (kecuali saat pengembangan lokal).
 */
import { Hono } from 'hono';
import crypto from 'node:crypto';
import { db, catat, kunciRahasia, satkerAktif, diSatker, master, type Satker } from '../db.ts';
import { wajibAdmin, type Env } from '../auth.ts';
import { GagalError } from '../util.ts';
import { batasiPengguna } from '../pembatas.ts';

export const pok = new Hono<Env>();

/* ---------- penyimpanan sambungan (per satker, di database satker) ---------- */
type Sambungan = { url: string; kunci: string; disimpan: string; oleh: string };
const kunciEnkripsi = () => crypto.createHash('sha256').update('autopok-sambungan:' + kunciRahasia()).digest();
function sandikan(teks: string) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', kunciEnkripsi(), iv);
  const isi = Buffer.concat([c.update(teks, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), isi].map((b) => b.toString('base64url')).join('.');
}
function bukaSandi(s: string): string | null {
  try {
    const [iv, tag, isi] = s.split('.').map((b) => Buffer.from(b, 'base64url'));
    const d = crypto.createDecipheriv('aes-256-gcm', kunciEnkripsi(), iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(isi), d.final()]).toString('utf8');
  } catch { return null; }
}
/** Sambungan sebuah satker (bawaan: satker aktif); kunci === '' bila tidak bisa dibuka (mis. SESSION_SECRET diganti) */
export function ambilSambungan(satkerId = satkerAktif()?.id): Sambungan | null {
  if (!satkerId) return null;
  const r = master.prepare('SELECT url, kunci, disimpan, oleh FROM integrasi_pok WHERE satker_id = ?').get(satkerId) as Sambungan | undefined;
  return r ? { ...r, kunci: bukaSandi(r.kunci) ?? '' } : null;
}

/* Sambungan lama (dulu diatur admin satker di database satker) dipindah ke master sekali saja */
function pindahkanSambunganLama() {
  for (const st of master.prepare('SELECT id, kode, nama, status FROM satker').all() as Satker[]) {
    diSatker(st, () => {
      const r = db.prepare("SELECT nilai FROM pengaturan WHERE kunci = 'autopok'").get() as { nilai: string } | undefined;
      if (!r) return;
      try {
        const j = JSON.parse(r.nilai) as { url: string; kunci: string; disimpan: string; oleh: string };
        master.prepare('INSERT OR IGNORE INTO integrasi_pok (satker_id, url, kunci, disimpan, oleh) VALUES (?, ?, ?, ?, ?)').run(st.id, j.url, j.kunci, j.disimpan, j.oleh);
      } catch { /* abaikan baris rusak */ }
      db.prepare("DELETE FROM pengaturan WHERE kunci = 'autopok'").run();
    });
  }
}
pindahkanSambunganLama();

/* ---------- pemanggil Auto POK ---------- */
const DEV = process.env.NODE_ENV !== 'production';
const POLA_KUNCI = /^apok_[a-z0-9]{8}_[A-Za-z0-9_-]{32,64}$/;
/** Hanya alamat https publik (mencegah server dipakai mengakses jaringan internal) */
function rapikanUrl(masukan: string): string {
  let u: URL;
  try { u = new URL(masukan.trim()); } catch { throw new GagalError('Alamat Auto POK tidak valid. Contoh: https://auto-pok-production.up.railway.app'); }
  const lokal = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/i.test(u.hostname);
  if (!(u.protocol === 'https:' || (DEV && lokal && u.protocol === 'http:'))) throw new GagalError('Alamat Auto POK harus diawali https://');
  const ipLiteral = /^\d+\.\d+\.\d+\.\d+$/.test(u.hostname) || u.hostname.startsWith('[');
  if (!DEV && (lokal || ipLiteral || /\.(internal|local|lan)$/i.test(u.hostname) || !u.hostname.includes('.'))) throw new GagalError('Gunakan alamat domain publik Auto POK (bukan alamat IP/jaringan internal).');
  if (u.username || u.password) throw new GagalError('Alamat tidak boleh berisi nama pengguna/kata sandi.');
  return `${u.protocol}//${u.host}`;
}

class GagalAutoPok extends GagalError {}
const MAKS_RESPON = 8 * 1024 * 1024;
async function panggil<T>(s: { url: string; kunci: string }, jalur: string, opsi: { method?: string; body?: unknown; form?: FormData; batasMs?: number } = {}): Promise<T> {
  if (!s.kunci) throw new GagalAutoPok('Kunci API Auto POK tidak bisa dibuka (kunci server berganti). Master perlu menyimpan ulang sambungan satker ini di konsol Master.', 409);
  const kontrol = new AbortController();
  const t = setTimeout(() => kontrol.abort(), opsi.batasMs ?? 15_000);
  let res: Response;
  try {
    res = await fetch(`${s.url}/api/integrasi${jalur}`, {
      method: opsi.method ?? (opsi.body || opsi.form ? 'POST' : 'GET'),
      headers: {
        Authorization: `Bearer ${s.kunci}`, Accept: 'application/json',
        'User-Agent': 'SeemitraLite-Integrasi/1.0 (+https://github.com/bills1912)',
        ...(opsi.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: opsi.form ?? (opsi.body !== undefined ? JSON.stringify(opsi.body) : undefined),
      redirect: 'error', signal: kontrol.signal,
    });
  } catch (e) {
    throw new GagalAutoPok((e as Error).name === 'AbortError' ? 'Auto POK tidak menjawab (waktu habis). Coba lagi sebentar lagi.' : 'Tidak dapat terhubung ke Auto POK. Periksa alamatnya.', 502);
  } finally { clearTimeout(t); }
  const panjang = Number(res.headers.get('content-length') ?? 0);
  if (panjang > MAKS_RESPON) throw new GagalAutoPok('Jawaban Auto POK terlalu besar.', 502);
  const teks = await res.text();
  if (teks.length > MAKS_RESPON) throw new GagalAutoPok('Jawaban Auto POK terlalu besar.', 502);
  let data: any = null;
  try { data = teks ? JSON.parse(teks) : null; } catch { /* bukan JSON */ }
  if (!res.ok) {
    const pesan = typeof data?.pesan === 'string' ? data.pesan.slice(0, 300) : `Auto POK menolak permintaan (${res.status}).`;
    throw new GagalAutoPok(res.status === 401 ? `Kunci API ditolak Auto POK: ${pesan}` : pesan, res.status === 401 || res.status === 403 ? 409 : res.status >= 500 ? 502 : 400);
  }
  if (data === null) throw new GagalAutoPok('Alamat ini bukan aplikasi Auto POK (jawaban tidak dikenal).', 502);
  return data as T;
}

/* ---------- tembolok singkat per satker (agar Auto POK tidak dibanjiri) ---------- */
type Baris = { key: string; induk: string | null; level: string; kode: string; uraian: string; volume: number | null; satuan: string; harga: number | null; jumlah: number; blokir: boolean; mak: string | null };
type Anggaran = { tahun: number; versi: { id: number; nama: string; ditetapkan_pada: string } | null; baris: Baris[] };
type Info = { aplikasi: string; izin: 'baca' | 'unggah' | 'tetapkan'; namaKunci: string; satker: { kode: string; nama: string } | null; tahun: number; tahunAktif: number; daftarTahun: number[]; berlaku: { id: number; nama: string; ditetapkan_pada: string } | null; draf: { id: number; nama: string } | null };
const tembolok = new Map<string, { sampai: number; isi: unknown }>();
const UMUR_TEMBOLOK = 60_000;
const kunciTembolok = (jenis: string, tahun?: number) => `${satkerAktif()!.id}:${jenis}:${tahun ?? ''}`;
export const bersihkanTembolok = (satkerId = satkerAktif()!.id) => { const awal = `${satkerId}:`; for (const k of tembolok.keys()) if (k.startsWith(awal)) tembolok.delete(k); };
async function denganTembolok<T>(k: string, ambil: () => Promise<T>): Promise<T> {
  const t = tembolok.get(k);
  if (t && t.sampai > Date.now()) return t.isi as T;
  const isi = await ambil();
  tembolok.set(k, { sampai: Date.now() + UMUR_TEMBOLOK, isi });
  if (tembolok.size > 2000) tembolok.delete(tembolok.keys().next().value!);
  return isi;
}
const wajibSambungan = () => {
  const s = ambilSambungan();
  if (!s) throw new GagalError('Satker ini belum terhubung ke Auto POK. Sambungan diatur oleh akun Master di konsol Master.', 409);
  return s;
};
const tahunDari = (v: string | undefined) => { const n = Number(v); return Number.isInteger(n) && n >= 2000 && n <= 2100 ? n : undefined; };

/* ---------- pemakaian honor per rincian POK (di satker ini) ---------- */
type Pemakaian = { key: string; bulan: number; jumlah: number; volume: number; kegiatan: string[] };
function hitungPemakaian(tahun: number): Pemakaian[] {
  const rows = db.prepare(`
    SELECT k.pok_item AS key, CAST(substr(k.bulan_honor, 6, 2) AS INTEGER) AS bulan, k.nama,
      COALESCE(SUM(p.volume * p.tarif), 0) AS jumlah, COALESCE(SUM(CASE WHEN p.peran <> 'PML' THEN p.volume ELSE 0 END), 0) AS volume
    FROM kegiatan k LEFT JOIN penugasan p ON p.kegiatan_id = k.id
    WHERE k.dihapus IS NULL AND k.pok_item IS NOT NULL AND substr(k.bulan_honor, 1, 4) = ?
    GROUP BY k.id`).all(String(tahun)) as { key: string; bulan: number; nama: string; jumlah: number; volume: number }[];
  const peta = new Map<string, Pemakaian>();
  for (const r of rows) {
    if (!(r.bulan >= 1 && r.bulan <= 12)) continue;
    const k = `${r.key}\u0000${r.bulan}`;
    const g = peta.get(k) ?? { key: r.key, bulan: r.bulan, jumlah: 0, volume: 0, kegiatan: [] };
    g.jumlah += Number(r.jumlah) || 0; g.volume += Number(r.volume) || 0;
    if (g.kegiatan.length < 50 && !g.kegiatan.includes(r.nama)) g.kegiatan.push(r.nama.slice(0, 150));
    peta.set(k, g);
  }
  return [...peta.values()];
}

/** Kirim pemakaian honor tahun ini (dan tahun lalu bila awal tahun) ke Auto POK. Aman diulang. */
export async function sinkronPemakaian(): Promise<{ tahun: number; baris: number }[]> {
  const s = ambilSambungan();
  if (!s?.kunci) return [];
  const st = satkerAktif()!;
  const ini = new Date().getFullYear();
  const daftar = [...new Set([ini, ini + 1, ...(db.prepare("SELECT DISTINCT CAST(substr(bulan_honor,1,4) AS INTEGER) t FROM kegiatan WHERE pok_item IS NOT NULL AND dihapus IS NULL").all() as { t: number }[]).map((r) => r.t)])]
    .filter((t) => t >= ini - 1 && t <= ini + 1);
  const hasil: { tahun: number; baris: number }[] = [];
  for (const tahun of daftar) {
    const baris = hitungPemakaian(tahun);
    await panggil(s, '/pemakaian', { method: 'PUT', body: { tahun, sumber: `Seemitra Lite – ${st.nama}`, baris } });
    hasil.push({ tahun, baris: baris.length });
  }
  db.prepare("INSERT INTO pengaturan VALUES ('autopok_sinkron', ?) ON CONFLICT(kunci) DO UPDATE SET nilai = excluded.nilai")
    .run(JSON.stringify({ waktu: new Date().toISOString(), hasil }));
  return hasil;
}

/** Sinkron otomatis beberapa detik setelah kegiatan/penugasan berubah (digabung agar tidak berulang-ulang). */
const antrean = new Map<number, NodeJS.Timeout>();
export function jadwalkanSinkron() {
  const st = satkerAktif();
  if (!st || !master.prepare('SELECT 1 FROM integrasi_pok WHERE satker_id = ?').get(st.id)) return;
  clearTimeout(antrean.get(st.id));
  antrean.set(st.id, setTimeout(() => {
    antrean.delete(st.id);
    const satker = master.prepare('SELECT id, kode, nama, status FROM satker WHERE id = ?').get(st.id) as Satker | undefined;
    if (satker) diSatker(satker, () => sinkronPemakaian().catch((e) => console.error(`[autopok ${satker.kode}] sinkron gagal:`, (e as Error).message)));
  }, 20_000).unref());
}

/* ---------- rute ---------- */
/** Status sambungan (semua pengguna — supaya tombol "Pilih dari POK" tampil bila terhubung) */
pok.get('/pok/status', async (c) => {
  const s = ambilSambungan();
  if (!s) return c.json({ terhubung: false });
  const dasar = { terhubung: true, alamat: s.url, disimpan: s.disimpan, oleh: s.oleh, sinkron: JSON.parse((db.prepare("SELECT nilai FROM pengaturan WHERE kunci = 'autopok_sinkron'").get() as { nilai: string } | undefined)?.nilai ?? 'null') };
  try {
    const info = await denganTembolok(kunciTembolok('info', tahunDari(c.req.query('tahun'))), () => panggil<Info>(s, `/info${tahunDari(c.req.query('tahun')) ? `?tahun=${tahunDari(c.req.query('tahun'))}` : ''}`));
    return c.json({ ...dasar, info });
  } catch (e) {
    return c.json({ ...dasar, galat: (e as Error).message });
  }
});

/** Uji lalu simpan sambungan satker (dipanggil dari konsol Master) */
export async function simpanSambungan(st: Satker, masukan: { url: unknown; kunci: unknown }, oleh: string) {
  const url = rapikanUrl(String(masukan.url ?? '').slice(0, 300));
  const lama = ambilSambungan(st.id);
  // kunci boleh dikosongkan saat hanya mengganti alamat (pakai kunci lama)
  const kunci = String(masukan.kunci ?? '').trim() || lama?.kunci || '';
  if (!POLA_KUNCI.test(kunci)) throw new GagalError('Kunci API tidak valid. Salin dari Auto POK → Pengaturan → Integrasi aplikasi (diawali "apok_").');
  const info = await panggil<Info>({ url, kunci }, '/info');
  if (info?.aplikasi !== 'auto-pok') throw new GagalError('Alamat ini bukan aplikasi Auto POK.');
  master.prepare(`INSERT INTO integrasi_pok (satker_id, url, kunci, disimpan, oleh) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(satker_id) DO UPDATE SET url = excluded.url, kunci = excluded.kunci, disimpan = excluded.disimpan, oleh = excluded.oleh`)
    .run(st.id, url, sandikan(kunci), new Date().toISOString(), oleh);
  bersihkanTembolok(st.id);
  diSatker(st, () => { catat(oleh, 'Hubungkan Auto POK', `${url} (izin: ${info.izin}${info.satker ? `, satker POK ${info.satker.kode}` : ''})`); jadwalkanSinkron(); });
  return info;
}
export function hapusSambungan(st: Satker, oleh: string) {
  master.prepare('DELETE FROM integrasi_pok WHERE satker_id = ?').run(st.id);
  bersihkanTembolok(st.id);
  diSatker(st, () => { db.prepare("DELETE FROM pengaturan WHERE kunci = 'autopok_sinkron'").run(); catat(oleh, 'Putuskan sambungan Auto POK'); });
}
/** Status singkat untuk konsol Master (tanpa memanggil Auto POK) */
export function daftarSambungan() {
  const m = new Map<number, { url: string; disimpan: string; oleh: string; kunciTerbaca: boolean }>();
  for (const r of master.prepare('SELECT satker_id, url, kunci, disimpan, oleh FROM integrasi_pok').all() as { satker_id: number; url: string; kunci: string; disimpan: string; oleh: string }[]) {
    m.set(r.satker_id, { url: r.url, disimpan: r.disimpan, oleh: r.oleh, kunciTerbaca: bukaSandi(r.kunci) !== null });
  }
  return m;
}
/** Uji sambungan satker sekarang (konsol Master) */
export async function ujiSambungan(st: Satker) {
  const s = ambilSambungan(st.id);
  if (!s) throw new GagalError('Satker ini belum terhubung ke Auto POK.');
  return panggil<Info>(s, '/info');
}

/** Rincian POK berlaku + pemakaian honor di satker ini per rincian */
const batasAnggaran = batasiPengguna('rincian POK', 60, 60e3, 'Terlalu sering memuat rincian POK.');
pok.get('/pok/anggaran', batasAnggaran, async (c) => {
  const s = wajibSambungan();
  const tahun = tahunDari(c.req.query('tahun')) ?? new Date().getFullYear();
  const data = await denganTembolok(kunciTembolok('anggaran', tahun), () => panggil<Anggaran>(s, `/anggaran?tahun=${tahun}`));
  const pakai: Record<string, { jumlah: number; volume: number; kegiatan: string[] }> = {};
  for (const p of hitungPemakaian(tahun)) {
    const g = (pakai[p.key] ??= { jumlah: 0, volume: 0, kegiatan: [] });
    g.jumlah += p.jumlah; g.volume += p.volume;
    for (const k of p.kegiatan) if (!g.kegiatan.includes(k)) g.kegiatan.push(k);
  }
  return c.json({ ...data, pemakaian: pakai });
});

/** Unggah PDF POK → diteruskan ke Auto POK */
pok.post('/pok/impor', wajibAdmin, async (c) => {
  const s = wajibSambungan();
  const form = await c.req.formData().catch(() => null);
  const f = form?.get('file');
  if (!(f instanceof File)) throw new GagalError('Pilih file PDF POK terlebih dahulu.');
  if (f.size > 15 * 1024 * 1024) throw new GagalError('Ukuran PDF maksimal 15 MB.');
  const buf = Buffer.from(await f.arrayBuffer());
  if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new GagalError('File bukan PDF yang valid.');
  const kirim = new FormData();
  kirim.append('file', new Blob([buf], { type: 'application/pdf' }), f.name.replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'pok.pdf');
  const p = c.get('pengguna');
  kirim.append('oleh', `${p.nama} (${satkerAktif()!.nama})`.slice(0, 150));
  kirim.append('catatan', String(form?.get('catatan') ?? '').slice(0, 500));
  if (form?.get('tetapkan') === 'ya') kirim.append('tetapkan', 'ya');
  const hasil = await panggil<{ id: number; nama: string; ditetapkan: string | null; perubahan: Record<string, number> }>(s, '/impor', { form: kirim, batasMs: 90_000 });
  bersihkanTembolok();
  catat(p.nama, hasil.ditetapkan ? 'Unggah & tetapkan POK ke Auto POK' : 'Unggah POK ke Auto POK (draf)', `${f.name.slice(0, 80)} → ${hasil.nama}`);
  return c.json(hasil);
});

/** Kirim pemakaian honor sekarang */
pok.post('/pok/sinkron', wajibAdmin, async (c) => {
  wajibSambungan();
  const hasil = await sinkronPemakaian();
  catat(c.get('pengguna').nama, 'Sinkron pemakaian honor ke Auto POK', hasil.map((h) => `${h.tahun}: ${h.baris} baris`).join(', '));
  return c.json({ ok: true, hasil });
});
