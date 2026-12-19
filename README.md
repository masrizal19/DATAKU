# DATAKU - Manajemen Proyek & Keuangan Mandor

Aplikasi web manajemen proyek konstruksi untuk mencatat dana masuk, pengeluaran, material, upah tukang mingguan (Minggu 1–4), laporan harian, drag & drop urutan transaksi (`display_order`), serta ekspor Rekap Keuangan ke PDF/Gambar/Excel/CSV.

## Backend API cPanel (PHP + MySQL)

Aplikasi terhubung langsung ke root domain API cPanel dengan default utama `https://api-dataku.mkverse.my.id` (tanpa `/api` ganda dan tanpa secret wajib).

Opsional jika ingin mengarahkan ke URL API cPanel lain, atur di `.env`:

```env
VITE_API_BASE_URL=https://api-dataku.mkverse.my.id
```

### Endpoint Flat yang Digunakan
- `POST /auth.php?action=login` — Login akun mandor (`identifier`: username seperti `PAUJI` atau email + PIN/password)
- `POST /auth.php?action=activate` — Aktivasi akun
- `GET  /auth.php?action=me` — Cek sesi & profil aktif
- `POST /auth.php?action=logout` — Logout sesi
- `GET  /database.php?action=status` — Cek status koneksi database MySQL (`mkversem_dataku-base`)
- `GET/POST /setting.php` — Pengaturan identitas, cetak, dan profil
- `POST /save.php` — Sinkronisasi penuh payload backup JSON
- `POST /import_dump.php` — Import dump JSON langsung ke database cPanel
- `GET/POST/PUT/DELETE /projects.php` — CRUD proyek
- `GET/POST/DELETE /weeks.php` — CRUD periode minggu proyek (Minggu 1–4)
- `GET/POST/PUT/DELETE /transactions.php` — CRUD transaksi (`tx_type`, `tx_date`, `display_order`, `meta_json`)
- `POST /reorder.php` — Simpan urutan drag & drop `display_order`

## Build Production

```bash
npm install
npm run lint
npm run build
```
