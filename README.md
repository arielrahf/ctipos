# KoPinisi Hub v0.4 · Ruang Kerja Tim KoPinisi

## Perubahan pada versi ini
- Timestamp submit dirancang menggunakan waktu server PostgreSQL (`now()`), melalui kolom `submitted_at` dan trigger.
- UI menampilkan sumber timestamp: server atau perangkat demo.
- Sesi login Supabase dipulihkan otomatis saat halaman dimuat ulang, termasuk halaman aplikasi terakhir per akun, dan berakhir otomatis 2 jam setelah login; tombol Keluar tetap mengakhiri sesi.
- File SQL Supabase disertakan.
- Branding aplikasi menggunakan nama KoPinisi Hub dengan subtitle "Ruang Kerja Tim KoPinisi"; sertakan `Kopinis Hub trans.webp` bersama `index.html` saat deploy.
- Pesan peringatan, status, dan konfirmasi ditampilkan dengan dialog kustom KoPinisi Hub, bukan dialog bawaan browser.
- Stok awal/akhir Token Listrik tetap diisi manual dan tidak di-carry-forward; saat Closing, In/Out dihitung otomatis dari selisih stok awal dan akhir agar ikut tercatat di grafik pergerakan Excel. Aturan ini berlaku untuk semua nama barang yang mengandung "token".
- Menu Export Excel dan tombol export History per halaman hanya ditampilkan untuk admin/testing.
- Ekspor Excel menyertakan chart batang asli yang dapat diedit di Excel, membandingkan total In dan Out per barang pada rentang tanggal yang dipilih.
- Admin mengelola daftar barang dan satuan per area melalui Kelola Barang; katalog bersama tersimpan di Supabase dan otomatis dimuat oleh role terkait. Satuan default dikosongkan, perubahan nama/satuan yang sudah ada dapat disimpan sekaligus, dan satuan ikut ditampilkan pada Daily Inventory, Request Order, serta kolom Satuan di Export Excel.
- Perubahan katalog barang/satuan, jadwal, serta submit/pergerakan inventory di Supabase disebarkan otomatis ke pengguna yang sedang membuka aplikasi melalui Supabase Realtime.
- Saat berpindah menu, aplikasi menampilkan status memuat lalu mengambil ulang katalog dan inventory dari Supabase; draft inventory yang belum disubmit tetap dipertahankan secara lokal.
- Request Order memasukkan satuan barang ke template WhatsApp; aplikasi membuka draft agar pengguna memilih tujuan chat dan mengirimkannya sendiri.
- Tanggal inventory dikunci ke hari berjalan zona waktu Asia/Jakarta; database juga menolak tanggal lain.
- Supabase Edge Function mengelola bootstrap admin pertama dan perubahan role akun; halaman Kelola akun hanya untuk admin.
- Perubahan role di Kelola akun disimpan per akun; role Admin terakhir tidak dapat diturunkan.
- Tombol aktivasi admin pertama hanya muncul untuk UUID bootstrap saat belum ada admin.
- Role Waiter, Kitchen, dan Barista melihat katalog inventory masing-masing dan mengisi sesuai izin shift.
- Waiter/Barista mengikuti shift dan jam Jakarta: Morning→Opening (09.00–17.30), Evening→Closing (17.31–23.59, dengan kelonggaran sampai 01.00 hari berikutnya), Middle→pergerakan harian (12.30–22.30). Kelonggaran Closing hanya untuk jadwal Evening, dicatat ke tanggal operasional sebelumnya, dan tidak berlaku melewati hari Minggu yang tetap read-only. Middle mengganti total pergerakan harian sebelumnya, tersimpan bersama data hari itu, dan tidak menambah baris History tersendiri. Barista tetap hanya memiliki kolom In/Out pada Middle.
- Kitchen dapat mengisi Opening atau Closing pukul 12.30–22.30. Admin dan Testing bebas dari batas shift/jam. Pada hari Minggu, Waiter/Kitchen/Barista hanya dapat melihat data, termasuk menu Request Order; dashboard menampilkan `Hari ini: OFF`. Opening hari Senin mengambil stok awal dari Closing terakhir sebelum Minggu (biasanya Sabtu).
- Aturan inventory untuk kode Morning Split (MS) belum ditentukan; Waiter/Barista dengan kode MS belum dapat mengisi inventory.
- Role Testing memiliki akses inventory semua area, History, dan Export tanpa Kelola akun. Data Testing tersimpan di browser terpisah dari data Supabase, dan tanggal operasionalnya bebas dipilih.
- Menu Request Order menampilkan katalog sesuai area dengan input jumlah; saat submit, template bertanggal dibuka di pemilih chat WhatsApp untuk dipilih grupnya.
- Admin dapat mengunggah jadwal mingguan .xlsx melalui menu Jadwal Shift untuk dibagikan ke pegawai; admin juga dapat menukar shift per pegawai/tanggal langsung dari tabel, dan perubahan disimpan serta disebarkan melalui Supabase Realtime. M/E/MD mengikuti aturan Opening/Closing/Middle Waiter/Barista; aturan Kitchen tetap seperti sebelumnya, dan hari Minggu tetap OFF. Tabel jadwal dapat dilihat oleh semua pegawai, tetapi kontrol upload/perubahan hanya tersedia untuk Admin dan Testing. Shift pegawai dicocokkan melalui display name akun dengan kolom Nama dan divisi role. Akun Testing juga dapat menguji upload dan perubahan shift dengan penyimpanan lokal yang terpisah, tanpa mengubah jadwal produksi.
- Tabel inventory responsif untuk ponsel di semua area; nilai stok 0 ditampilkan kosong agar mudah diisi. Saat Stock Akhir Closing diubah, In/Out menyesuaikan selisih terhadap Stock Awal (dengan Spoiled untuk Waiter/Kitchen).
- Submit inventory tersimpan di Supabase dan dibatasi berdasarkan area akun melalui RLS.
- Aktivitas terbaru di Dashboard hanya menampilkan submit dari staf; aktivitas submit Admin disembunyikan.
- History memiliki tombol mata untuk melihat snapshot nilai Opening/Closing per tanggal, dengan kolom sesuai area. File `logo mata.png` juga harus ikut diunggah bersama file aplikasi saat deploy.
- History menampilkan satu minggu Senin–Sabtu per halaman; admin/testing dapat mengekspor hanya minggu yang sedang dibuka.
- Admin dapat menghapus semua sesi inventory untuk satu tanggal pada area yang dipilih; data yang dihapus juga tidak lagi masuk ke ekspor Excel.
- Admin dapat memilih area saat melihat atau mengekspor inventory; ekspor Kitchen/Barista menampilkan pengisi, waktu submit Opening/Closing, dan status Opening seperti pada laporan Waiter.

## Cara mencoba prototype
1. Ekstrak ZIP.
2. Pastikan `inventory_catalog.js` (katalog barang Waiter, Kitchen, dan Barista) tetap berada di folder yang sama dengan `index.html`, lalu buka aplikasi melalui server lokal (misalnya VS Code Live Server).
3. Masukkan nama untuk mencoba mode demo.
4. Mode demo menyimpan data di browser dan memakai jam perangkat.

## Menghubungkan Supabase dan membuat admin
1. Buat project Supabase.
2. Buka SQL Editor dan jalankan `supabase_setup.sql`. Skrip ini juga membuat tabel dan policy RLS untuk jadwal shift.
3. Buat akun pertama dengan email dan password di **Authentication → Users**. Salin UUID akun tersebut.
4. Instal Node.js, buka terminal di folder project ini, lalu jalankan:
   ```sh
   npx supabase login
   npx supabase link --project-ref pxnwozvoobqkqufntbwg
   npx supabase secrets set BOOTSTRAP_ADMIN_USER_ID="UUID-AKUN-ADMIN-PERTAMA"
   npx supabase functions deploy manage-users
   ```
   Edge Function memakai `SUPABASE_SERVICE_ROLE_KEY` hanya di lingkungan server Supabase. Jangan pernah memasukkan service role key ke `index.html`.
5. Masukkan Project URL dan publishable key ke konstanta `SUPABASE_URL` dan `SUPABASE_ANON_KEY` di bagian atas script `index.html`.
6. Login ke aplikasi dengan akun yang UUID-nya didaftarkan sebagai bootstrap. Pada dashboard, tekan **Jadikan akun ini admin pertama**. Backend hanya mengizinkan UUID tersebut dan menolak bootstrap jika admin sudah ada.
7. Setelah berhasil, hapus secret bootstrap:
   ```sh
   npx supabase secrets unset BOOTSTRAP_ADMIN_USER_ID
   ```
8. Setelah perubahan skema aplikasi, jalankan ulang seluruh `supabase_setup.sql` agar tabel katalog bersama dan kebijakan admin, tabel pergerakan harian Middle, validasi role/shift/jam, area, timestamp, policy RLS, serta Realtime untuk katalog, jadwal, dan inventory diterapkan. Katalog Waiter/Kitchen/Barista awal akan disiapkan otomatis saat Admin masuk pertama kali.
9. Buat akun lain dengan password melalui **Authentication → Users**. Admin dapat membuka **Kelola akun** untuk melihat email dan Display Name akun serta memberi role Admin, Waiter, Kitchen, Barista, atau Testing. Setelah memperbarui Edge Function, deploy ulang dengan `npx supabase functions deploy manage-users`. Perubahan role berlaku setelah akun terkait login kembali.
10. Sapaan akun dan nama pengisi memakai `user_metadata.full_name` (atau `user_metadata.name`). Atur nama yang diinginkan di Supabase **Authentication → Users → pilih akun → User Metadata**, misalnya `{"full_name":"Ariel"}`. Untuk jadwal shift, nama dicocokkan dengan kolom **Nama** pada file Excel; alias yang didukung saat ini: Risky=RIKI, Candra=CHANDRA, Rizky B=RIZKI, dan Hazriel=Ariel. Nama lain dicocokkan tanpa membedakan kapitalisasi dan spasi berlebih. Role Waiter, Barista, dan Kitchen juga dicocokkan dengan divisinya; akun Admin dicocokkan berdasarkan nama tanpa membatasi divisi. Jika nama belum diisi, aplikasi menampilkan "Pengguna", bukan mengambil nama dari email. Catatan lama yang menyimpan email sebagai nama akan memakai display name akun yang sedang login bila cocok; email akun lain ditampilkan sebagai "Pengguna". SQL membatasi pembacaan inventory pada area akun (admin dapat membaca semua area) dan menolak tanggal operasional selain hari ini di zona waktu Asia/Jakarta.
11. Akun Testing memakai autentikasi Supabase, tetapi submit, History, Export, serta jadwal Testing hanya memakai penyimpanan lokal browser (`diw_v02_testing` dan `diw_v02_testing_schedules`); data itu tidak dikirim atau ditampilkan di Supabase, perangkat lain, maupun laporan Admin. Tidak perlu migrasi SQL untuk role Testing.
12. Admin dapat membuka **Jadwal Shift**, lalu memilih atau drag-and-drop file `.xlsx` dengan kolom **Nama**, **Divisi**, dan tanggal **Senin–Minggu**. Kode shift yang dibaca: `M` (Morning), `MD` (Middle), `E` (Evening), `MS` (Morning Split), dan `OFF`. Upload jadwal baru dengan tanggal mulai yang sama akan menggantikan jadwal sebelumnya.

## Batasan yang belum selesai
Inventory yang disubmit kini memakai tabel Supabase bersama. Perubahan role dan migrasi SQL harus diterapkan di project Supabase sebelum digunakan. Draft yang belum disubmit tetap tersimpan lokal di browser dan tidak dibagikan antar perangkat. Data localStorage lama sebelum sambungan remote disalin ke key `diw_v02_before_supabase` sebelum diganti tampilan remote; data historis lokal tersebut belum otomatis diimpor ke Supabase. Katalog Kitchen berisi 108 barang dan Barista 70 barang dari workbook yang dilampirkan. Ekspor Kitchen/Barista menambahkan kolom pengisi dan waktu submit Opening/Closing serta status Opening; ekspor Barista memisahkan data Opening dan Closing. Tata letak visual, paraf, dan metadata harga/periode workbook sumber tidak disalin seluruhnya.
