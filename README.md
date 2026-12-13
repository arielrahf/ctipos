# CTI POS - Connected Transactions & Inventory Point Of Sales

CTI POS menghubungkan Point of Sales, inventory, resep, jadwal, absensi, dan laporan dalam satu aplikasi. Data operasional tersimpan di Supabase; draft inventory dan simulasi Testing tetap lokal di browser.

## Tutorial penggunaan aplikasi

### 1. Login dan masuk ke outlet
- Login memakai email dan password akun yang sudah dibuat oleh Admin atau Superadmin.
- Superadmin memilih outlet yang akan dikelola. Role lain masuk ke outlet yang ditetapkan untuk akunnya.
- Setelah login, role Kasir langsung membuka halaman Kasir; role lain masuk ke Dashboard.

### 2. Persiapan operasional oleh Admin/Superadmin
1. Buka **Kelola Akun** untuk membuat akun dan menetapkan role. Admin dapat mengelola akun operasional; hanya Superadmin yang dapat memberi role Testing/Superadmin atau mengelola outlet.
2. Buka **Jadwal Shift** untuk mengunggah atau menyesuaikan jadwal mingguan. Jadwal menentukan tahap inventory yang dapat diisi oleh Waiter, Barista, dan Kitchen.
3. Buka **Kelola Barang** untuk memeriksa katalog per area. Waiter, Barista, dan Kitchen juga dapat menambah atau menghapus barang di area masing-masing. Perubahan nama dan satuan barang yang sudah ada hanya untuk Admin/Superadmin.
4. Buka **Resep** untuk menyiapkan resep serta pemakaian bahan. Admin/Superadmin mengelola resep; Barista dan Kitchen melihat resep sesuai areanya.
5. Atur kategori, metode pembayaran, dan pengaturan POS lain sebelum transaksi pertama. Pengaturan Tax dan Additional Fee hanya dapat diubah Superadmin.

### 3. Alur harian Waiter, Barista, dan Kitchen
1. Buka **Absensi** untuk Clock In/Clock Out sesuai kebutuhan. Aplikasi menggunakan kamera dan lokasi perangkat saat proses absensi.
2. Periksa shift di **Jadwal Shift**, lalu buka **Daily Inventory**. Akun staf bekerja pada area masing-masing dan hanya dapat mengisi tahap yang diizinkan jadwal.
3. Isi nilai stok/pergerakan pada kolom yang tersedia. Draft tersimpan otomatis di browser; tekan **Submit** agar inventory disimpan ke Supabase dan dibagikan ke aplikasi.
4. Di Daily Inventory Barista, gunakan pencarian untuk menemukan barang atau menambahkan nama barang baru. Penghapusan barang tetap dilakukan lewat **Kelola Barang**.
5. Gunakan **Request Order** untuk membuat pesan pemesanan dari katalog. Aplikasi menyiapkan draft WhatsApp; pengguna memilih tujuan dan mengirimkannya sendiri.
6. Barista dan Kitchen dapat memproses **Pesanan** yang masuk. Periksa **History** untuk melihat catatan inventory yang sudah tersimpan.

### 4. Alur transaksi Kasir
1. Login dengan akun ber-role Kasir untuk membuka halaman POS.
2. Ketuk produk untuk memasukkannya ke keranjang, periksa jumlah dan total, lalu pilih metode pembayaran.
3. Untuk pembayaran tunai, catat uang yang diterima; untuk QR statis, periksa pembayaran secara manual sebelum mengonfirmasi pesanan.
4. Reservasi, Open Bill, refund, dan penutupan shift tersedia dari halaman Kasir sesuai kontrol yang ditampilkan. Akun Kasir tidak mengelola katalog inventory.

### 5. History, laporan, dan Testing
- **History** menampilkan catatan yang tersimpan. Admin/Superadmin dan Testing dapat memilih area serta menggunakan fitur ekspor yang tersedia.
- Akun Testing dipakai untuk simulasi. Perubahan inventory, resep, dan penjualan simulasi disimpan lokal di browser dan tidak mengubah data operasional Supabase.

## Fitur dan aturan aplikasi
- Timestamp submit dirancang menggunakan waktu server PostgreSQL (`now()`), melalui kolom `submitted_at` dan trigger.
- UI menampilkan sumber timestamp: server atau perangkat demo.
- Sesi login Supabase dipulihkan otomatis saat halaman dimuat ulang; role selain Kasir berakhir otomatis 2 jam setelah login, sedangkan sesi Kasir tidak memiliki batas waktu aplikasi. Tombol Keluar tetap mengakhiri sesi.
- File SQL Supabase disertakan.
- Aplikasi Vue memakai branding KoPinisi Hub dengan subtitle "Ruang Kerja Tim KoPinisi"; aset logo diproses oleh Vite saat build.
- Pesan peringatan, status, dan konfirmasi ditampilkan dengan dialog kustom KoPinisi Hub, bukan dialog bawaan browser.
- Stok awal/akhir Token Listrik tetap diisi manual dan tidak di-carry-forward; saat Closing, In/Out dihitung otomatis dari selisih stok awal dan akhir agar ikut tercatat di grafik pergerakan Excel. Aturan ini berlaku untuk semua nama barang yang mengandung "token".
- Pada Closing Barista, Stock Akhir diisi dari hasil timbang fisik; In/Out tetap menunjukkan pergerakan yang dicatat. Kolom Spoiled menampilkan selisih bertanda `Stock Akhir − (Stock Awal + In − Out)` (minus berarti stok fisik kurang, plus berarti lebih), dan Keterangan dapat diisi manual. Auto Fill Stock Akhir tidak digunakan untuk Barista.
- Menu Export Excel dan tombol export History per halaman hanya ditampilkan untuk Admin/Superadmin/Testing.
- Ekspor Excel menyertakan chart batang asli yang dapat diedit di Excel, membandingkan total In dan Out per barang pada rentang tanggal yang dipilih.
- Admin mengelola daftar barang dan satuan per area melalui Kelola Barang; halaman ini juga menyediakan pencarian nama pada area yang dipilih. Barista, Waiter, dan Kitchen dapat menambah atau menghapus barang hanya pada area masing-masing. Di Daily Inventory Barista, barang dapat dicari dan barang baru dapat ditambahkan dari kata pencarian; penghapusan tetap dilakukan melalui Kelola Barang. Katalog bersama tersimpan di Supabase dan otomatis dimuat oleh seluruh role, termasuk Testing yang hanya dapat membacanya. Hanya Admin/Superadmin yang dapat mengubah nama atau satuan barang yang sudah ada. Satuan default dikosongkan dan ikut ditampilkan pada Daily Inventory, Request Order, serta kolom Satuan di Export Excel.
- Perubahan katalog barang/satuan, jadwal, tata kolom, serta submit/pergerakan inventory di Supabase disebarkan otomatis ke pengguna yang sedang membuka aplikasi melalui Supabase Realtime.
- Saat berpindah menu, aplikasi menampilkan status memuat lalu mengambil ulang katalog dan inventory dari Supabase; draft inventory yang belum disubmit tetap dipertahankan secara lokal.
- Request Order memasukkan satuan barang ke template WhatsApp; aplikasi membuka draft agar pengguna memilih tujuan chat dan mengirimkannya sendiri.
- Tanggal inventory dikunci ke hari berjalan zona waktu Asia/Jakarta; database juga menolak tanggal lain.
- Supabase Edge Function mengelola bootstrap Admin pertama dan perubahan role akun. Admin dan Superadmin dapat membuka Kelola Akun; hanya Superadmin yang dapat memberi atau mengubah role Superadmin/Testing.
- Superadmin mendapat akses Admin dan dapat mengelola role Superadmin. Admin tidak dapat menaikkan akun menjadi Superadmin atau mengubah akun Superadmin; akun istimewa terakhir tidak dapat diturunkan.
- Admin dapat melihat preview tarif Tax dan Additional Fee dalam mode abu-abu; hanya Superadmin yang dapat mengubahnya. RLS Supabase juga menolak perubahan dari Admin.
- Admin dan Superadmin dapat mengelola Diskon/Promo. Kasir memasukkan satu kode per transaksi; jenis promo mencakup diskon persentase, Beli X Dapat Y, dan hadiah bertingkat minimal belanja. Checkout memvalidasi kode serta produk hadiah di Supabase, menghitung Tax/Additional Fee setelah diskon, dan menyimpan snapshot untuk nota, riwayat, pembukuan, serta refund.
- Role Kasir membuka POS Kasir secara otomatis setelah login; data POS memakai PostgreSQL Supabase dengan RLS dan fungsi checkout transaksional.
- Pengaturan Metode Pembayaran dapat memilih tanpa perilaku tambahan, tunai dengan numpad/kembalian, atau QR statis dengan gambar per metode. Kasir menampilkan QR dan nominal tagihan; kasir tetap harus memeriksa pembayaran sebelum mengonfirmasi pesanan. QRIS dinamis/webhook belum diaktifkan sampai provider dipilih. Fitur gambar QR memerlukan `supabase_setup.sql` dan Edge Function `manage-users` versi terbaru.
- POS Kasir memiliki tab Reservasi untuk mencatat nama, waktu, jumlah orang, tempat/ruangan, minimal order, DP, kontak opsional, dan mode Close Bill/Open Bill. Close Bill mencatat progres setiap checkout; Open Bill menyimpan beberapa keranjang secara persisten tanpa membuat penjualan atau mengurangi stok, lalu menggabungkannya ke satu checkout akhir. Pesanan yang checkout dari keranjang terhubung ke reservasi yang sama dijumlahkan untuk target minimal order, termasuk transaksi terpisah/split bill. Progres target menghitung DP yang diterima, pesanan tersimpan, dan pembayaran pesanan setelah refund tanpa menghitung DP dua kali. DP dicatat ke metode pembayaran dan shift, lalu otomatis mengurangi checkout berikutnya; sisa tagihan dibayar dengan metode biasa.
- Ringkasan penjualan Dashboard dan Pembukuan mengurangi refund berdasarkan tanggal refund diproses. Dashboard menampilkan total dan produk terjual setelah refund; Pembukuan tetap menyertakan rincian kotor, refund, kuantitas bersih, dan penjualan item bersih.
- Untuk pesanan reservasi, Kasir memasukkan nama pelanggan terpisah dari nama reservasi. Struk Customer, Karyawan, dan Refund menampilkan `Nama Reservasi - Nama Pelanggan`; nama reservasi disimpan bersama transaksi.
- History Kasir di Admin memiliki tab Reservasi dengan filter tanggal. Penghapusan reservasi menghapus permanen booking, DP, transaksi, dan refund terkait; Out bahan resep serta stok menu yang direservasi dibalikkan dalam transaksi database yang sama. Penghapusan ditolak seluruhnya bila pemakaian inventory tidak dapat diverifikasi.
- Perubahan reservasi, saldo DP, bill Open Bill tersimpan, pesanan, dan refund disinkronkan melalui Supabase Realtime ke layar Reservasi yang sedang terbuka; `supabase_setup.sql` menambahkan tabel terkait ke publikasi Realtime.
- Tombol aktivasi admin pertama hanya muncul untuk UUID bootstrap saat belum ada admin.
- Role Waiter, Kitchen, dan Barista melihat katalog inventory masing-masing dan mengisi sesuai izin shift.
- Waiter/Barista dapat mengisi inventory kapan saja sesuai shift pada jadwal: Morning→Opening, Evening→Closing, Middle→pergerakan harian. Kitchen dapat mengisi Opening dan Closing sesuai kode jadwal M, MD, atau E. Batas jam pengisian dihapus; batas tanggal operasional, hak area/shift, dan hari OFF tetap berlaku. Kode OFF dan MS tidak dapat mengisi inventory. Middle mengganti total pergerakan harian sebelumnya, tersimpan bersama data hari itu, dan tidak menambah baris History tersendiri. Barista tetap hanya memiliki kolom In/Out pada Middle.
- Admin/Superadmin dan Testing bebas dari batas shift/jam. Pada hari Minggu, Waiter/Kitchen/Barista hanya dapat melihat data, termasuk menu Request Order; dashboard menampilkan `Hari ini: OFF`. Opening hari Senin mengambil stok awal dari Closing terakhir sebelum Minggu (biasanya Sabtu).
- Aturan inventory untuk kode Morning Split (MS) belum ditentukan; Waiter/Barista dengan kode MS belum dapat mengisi inventory.
- Role Testing memiliki akses inventory semua area, History, dan Export tanpa Kelola Akun, serta tetap dapat mengubah inventory lokal setelah Closing disubmit. Data Testing tersimpan di browser terpisah dari data Supabase, dan tanggal operasionalnya bebas dipilih.
- Halaman Resep tersedia untuk Admin, Barista, Kitchen, dan Testing. Admin memilih area Barista atau Kitchen untuk menambah/mengedit takaran resep, mengarsipkan menu, dan mengatur harga Kasir. Subkategori menu boleh dikosongkan dan ditampilkan sebagai `-`; jenis racikan tetap wajib diisi. Barista dan Kitchen hanya dapat melihat judul, kategori, dan takaran resep pada area masing-masing. Resep bersama disimpan di Supabase `barista_recipes_shared` dengan pembeda `recipe_area`; harga dan area produk disimpan di `products`, lalu diperbarui ke Kasir melalui Realtime. Kebijakan RLS membatasi pembuatan/perubahan resep bersama dan harga Kasir ke Admin. Resep bawaan Barista yang belum tersimpan disinkronkan oleh Admin saat membuka halaman Resep. Menu baru mulai dengan harga dan stok 0; Admin dapat mengatur harga di halaman Resep dan stok melalui tab Stok Kasir. Pengarsipan menyembunyikan menu dari Resep aktif dan Kasir tanpa menghapus transaksi lama. Checkout tetap diproses meski resep tidak ditemukan atau sebagian bahannya belum cocok. Bahan yang cocok tetap dihitung dan dicatat ke Out secara atomik; bagian yang tidak cocok dilewati dan jumlahnya ditampilkan sebagai peringatan. Pembatalan membalikkan Out yang benar-benar tersimpan untuk resep Barista maupun Kitchen.
- Testing tetap memiliki simulasi resep lokal: menu tambahan dan perubahan resep tersimpan di browser pada key `diw_v02_testing_custom_recipes` dan `diw_v02_testing_recipe_overrides`. Bahan dapat berasal dari Waiter, Barista, atau Kitchen. `+1 Semua Menu`, `Reset Terjual`, tanggal simulasi, serta Upload Penjualan memperbarui draft Out lokal tanpa duplikasi; Out manual tetap menjadi dasar dan kolom Out terkunci selama kontribusi resep aktif. Perubahan Testing tidak dikirim ke Supabase atau terhubung ke POS Hitachi.
- Menu Upload Penjualan khusus Testing membaca Excel `.xlsx` dengan kolom `Item Name`, `Total Sold`, dan `Total Refunded`; tanggal `DD-MM-YYYY` di nama file dideteksi dan dapat dikoreksi. Preview menggunakan penjualan bersih (Total Sold dikurangi Total Refunded), mencocokkan nama item dengan nama resep, serta melewati item yang belum punya resep. Setelah konfirmasi, hasil menggantikan angka penjualan resep pada tanggal itu dan menerapkan kontribusi ke draft Out lokal pada area inventory yang dipilih resep tanpa duplikasi. Data penjualan Testing disimpan di browser pada key `diw_v02_testing_recipe_sales`; ini impor file lokal, bukan koneksi langsung ke CafeKu atau sinkronisasi Supabase.
- Menu Request Order menampilkan katalog sesuai area dengan input jumlah; saat submit, template bertanggal dibuka di pemilih chat WhatsApp untuk dipilih grupnya.
- Admin dan Superadmin dapat mengunggah jadwal mingguan .xlsx melalui menu Jadwal Shift untuk dibagikan ke pegawai, memasangkan akun, serta mengubah shift langsung dari tabel; perubahan disimpan dan disebarkan melalui Supabase Realtime. M/E/MD mengikuti aturan Opening/Closing/Middle Waiter/Barista; aturan Kitchen tetap seperti sebelumnya, dan hari Minggu tetap OFF. Tabel jadwal dapat dilihat semua role, termasuk Testing, tetapi kontrol upload/perubahan hanya tersedia untuk Admin dan Superadmin. Shift pegawai dicocokkan melalui display name akun dengan kolom Nama dan divisi role.
- Absensi tersedia di navbar untuk semua role selain Kasir. Clock In dan Clock Out memakai foto kamera, satu pasangan per tanggal Asia/Jakarta; Clock Out yang tertunda tetap dapat ditutup pada hari berikutnya. Riwayat dan foto pribadi hanya dapat dilihat pemiliknya, sementara Admin dan Superadmin dapat melihat semua karyawan. Foto disimpan di bucket Supabase private dengan signed URL berjangka pendek; dashboard menampilkan status absen hari ini.
- Saat `supabase_setup.sql` terbaru dijalankan ulang, riwayat absensi lama yang bernama `Pengguna` diperbarui memakai Display Name akun jika tersedia; nama riwayat lain tidak diubah.
- Absensi memakai geofence untuk Clock In dan Clock Out. Superadmin dapat memilih titik pusat pada peta OpenStreetMap atau dari lokasi perangkat, lalu memilih radius 50, 100, 150, 200, atau 300 meter; posisi harus diizinkan saat absen dan Supabase memvalidasi koordinat terhadap radius sebelum menyimpan absensi. Browser dan Android meminta izin ketika lokasi dibutuhkan; aplikasi hanya mengambil posisi sekali saat memulai dan mengirim absensi, tidak menjalankan pelacakan latar belakang.
- Di pemilih outlet, Superadmin dapat menghapus outlet melalui menu titik tiga. Penghapusan meminta konfirmasi dan menghapus permanen seluruh data operasional serta branding outlet, beserta akun non-Superadmin yang ditugaskan ke outlet tersebut. Akun Superadmin dipertahankan. Fitur ini memerlukan `supabase_setup.sql` dan Edge Function `manage-users` versi terbaru.
- Superadmin dapat mengaktifkan atau menonaktifkan unggah gambar resep untuk tiap outlet dari **Kelola Outlet**. Saat nonaktif, Admin outlet tidak dapat mengunggah atau mengganti gambar; gambar yang sudah ada tetap tampil dan dapat dihapus. Saat aktif, file sumber maksimal 5 MB dikompres ke WebP dengan sisi terpanjang maksimal 1.200 px dan ukuran maksimal 250 KB. Batas 250 KB juga diterapkan pada bucket Supabase agar unggahan yang melewati kompresi aplikasi tetap ditolak. Outlet lama tetap diizinkan secara default. Perubahan memerlukan penerapan `supabase_setup.sql` terbaru dan deploy ulang Edge Function `manage-users`.
- Tabel inventory responsif untuk ponsel di semua area; nilai stok 0 ditampilkan kosong agar mudah diisi. Saat Stock Akhir Closing diubah, In/Out menyesuaikan selisih terhadap Stock Awal (dengan Spoiled untuk Waiter/Kitchen).
- Waiter, Barista, dan Kitchen memiliki kolom manual Out (Unpredicted), Waste, dan Test Product untuk pemakaian tambahan, barang expired/rusak, serta bahan yang dipakai untuk uji produk. Ketiganya tetap terpisah dari Out otomatis, tetapi ikut mengurangi Stock Akhir dan perhitungan selisih Closing serta tercatat di riwayat dan ekspor.
- Submit inventory tersimpan di Supabase dan dibatasi berdasarkan area akun melalui RLS.
- Jika beberapa pegawai pada area dan shift yang sama submit atau memperbarui inventory, aktivitas menampilkan seluruh nama kontributor (contoh: `Opening · Waiter · tanggal/jam · oleh A & B`). Snapshot inventory dan waktu tetap mengikuti submit terakhir; nama yang submit ulang tidak diduplikasi.
- Aktivitas terbaru di Dashboard hanya menampilkan submit dari staf; aktivitas submit Admin disembunyikan.
- History memiliki tombol mata untuk melihat snapshot nilai Opening/Closing per tanggal, dengan kolom sesuai area.
- History menampilkan satu minggu Senin–Sabtu per halaman; admin/testing dapat mengekspor hanya minggu yang sedang dibuka.
- Admin dapat menghapus semua sesi inventory untuk satu tanggal pada area yang dipilih; data yang dihapus juga tidak lagi masuk ke ekspor Excel.
- Admin dapat memilih area saat melihat atau mengekspor inventory; ekspor Kitchen/Barista menampilkan pengisi, waktu submit Opening/Closing, dan status Opening seperti pada laporan Waiter.

## Menjalankan aplikasi Vue
1. Masuk ke folder `vue-app`, salin `.env.example` menjadi `.env.local`, lalu isi URL Supabase dan publishable key.
2. Jalankan `npm install`, kemudian `npm run dev`.
3. Untuk build produksi, jalankan `npm run build`; hasilnya berada di `vue-app/dist/`.

## Aplikasi Vue (Vue 3 + Vite)
- Aplikasi operasional berada di `vue-app/`; build production dapat diperiksa dengan `npm run build`.
- Vue memakai Supabase Auth dan katalog bersama. Seluruh menu utama kini memiliki komponen Vue: Dashboard, Daily Inventory, Request Order, Resep, Upload Penjualan, History, Kelola Barang, Kelola Akun, Jadwal Shift, dan Export Excel. Daily Inventory mempertahankan draft lokal, submit Supabase, aturan role/shift dan jam Jakarta, token manual, varians Closing Barista, serta Testing lokal. Waiter dan Kitchen dapat menambah/menghapus kolom custom dan mengurutkan kolom (Nama Barang tetap di kiri); Barista memakai pencarian nama barang dan dapat menambahkan barang dari Daily Inventory. Tata kolom yang masih digunakan dibagikan per area melalui Supabase dan dibaca oleh Testing. Testing juga membaca katalog serta jadwal bersama, tetapi tidak dapat mengubah konfigurasi Admin. Submit/draft inventory dan penjualan simulasi Testing tetap lokal dan terisolasi. Menghapus kolom custom juga menghapus nilainya dari inventory tersimpan pada area tersebut. Export Excel dan export History mengikuti susunan kolom area dan menyertakan nilai custom. Halaman ekspor memakai ExcelJS dan menyertakan chart native In/Out.
- POS Kasir memakai tabel `categories`, `products`, `orders`, dan `order_items` di Supabase. Data hanya dapat dibaca role Kasir/Admin/Superadmin; perubahan stok dan checkout memakai fungsi PostgreSQL yang memvalidasi role dan memproses transaksi secara atomik serta idempotent. Resep yang cocok tetap mencatat Out bahan, sementara bagian resep yang tidak cocok dilewati agar checkout percobaan tetap berjalan. Perubahan menu diperbarui melalui Supabase Realtime dan saat kembali ke tampilan menu. Menu Transaksi di drawer dapat difilter berdasarkan tanggal; refund item dan jumlah dicatat melalui `order_item_refunds` dan fungsi PostgreSQL atomik. Pembatalan transaksi tetap mengembalikan stok menu dan membalikkan Out resep secara atomik. Rincian pemakaian yang benar-benar tercatat disimpan per order agar pembalikan menggunakan jumlah saat transaksi. Klik kartu menu untuk menambahkannya ke keranjang. Diskon/Promo diterapkan dengan kode yang dikelola Superadmin, satu kode per transaksi; promo produk gratis dan diskon persentase disimpan bersama rincian order. Backend API MySQL lama dihapus dari repo karena tidak dipakai; aplikasi Vue menggunakan Supabase. Penghapusan kode ini tidak menghapus atau memigrasikan database MySQL lokal lama.
- POS Kasir menyimpan shift karyawan dan order berjalan secara lokal di perangkat/browser kasir; keduanya tidak dibagikan antarperangkat. Pengaturan printer tersimpan lokal. Di Android, nota Customer dan order crew dicetak lewat Bluetooth dengan layout terpisah. Format nota Customer dapat diatur per salinan untuk menyertakan QR kritik & saran atau menggunakan format ringkas; bawaan salinan pertama menyertakan QR dan salinan berikutnya ringkas. Cetak rekap End Shift dapat diaktifkan per perangkat melalui Pengaturan; saat aktif, halaman preview menyediakan pilihan jumlah salinan dan ukuran kertas, dan rekap dicetak otomatis setelah shift berhasil ditutup. Jika cetak gagal, rekap dapat dicetak ulang dari halaman End Shift selama fitur tetap aktif. Tombol Sinkronkan mengambil ulang menu, tarif, metode pembayaran, dan transaksi dari Supabase.
- Notifikasi sukses dan error pada halaman Vue ditampilkan sebagai toast dari bagian atas layar, bergeser turun, lalu hilang otomatis setelah sekitar 3 detik. Tombol tindakan seperti coba lagi tetap tersedia pada halaman terkait.
- Jika koneksi Supabase Realtime bermasalah, aplikasi mencoba menyambungkan ulang otomatis dengan jeda bertahap dan memuat ulang data halaman saat koneksi pulih; pengguna tidak perlu me-refresh browser secara manual.
- Sinkronisasi nama menu POS tetap mengambil judul/kategori semua resep bawaan meskipun sebagian takaran resep belum lengkap. Resep dengan takaran tidak valid tetap dapat ditampilkan untuk diperbaiki; saat checkout, bagian resep yang tidak valid dilewati dan ditandai sebagai peringatan, sementara resep valid lainnya tetap mencatat pemakaian bahan.
- Build produksi dan tes aturan inventory sudah lulus. Login/operasi Supabase nyata dan parity end-to-end untuk semua role tetap perlu diuji pada project dan perangkat yang digunakan.
- Jalankan `npm test` dari `vue-app/` untuk menguji aturan shift, akses role, dan perhitungan inti inventory. Dependency runtime diuji dengan `npm audit --omit=dev`.
- Data awal katalog inventory dan resep Barista disimpan sebagai seed idempoten di `supabase_setup.sql`; Vue membaca dan mengelola data bersama langsung dari Supabase.
- Salin `.env.example` menjadi `.env.local` di `vue-app/`, lalu isi `VITE_SUPABASE_URL` dan `VITE_SUPABASE_ANON_KEY` dengan project URL dan publishable key. Jangan masukkan service-role key. Untuk deploy Netlify, set kedua environment variable tersebut di pengaturan build Netlify; build command `npm run build`, base directory `vue-app`, publish directory `dist`.
- Perubahan frontend dilakukan di `vue-app/`; jaga perilaku role, shift, inventory, dan Testing saat mengubah fitur.

## Menghubungkan Supabase dan membuat admin
1. Buat project Supabase.
2. Buka SQL Editor dan jalankan `supabase_setup.sql`. Skrip ini juga membuat tabel dan policy RLS untuk jadwal shift, absensi dan foto private, tata kolom Daily Inventory, resep bersama Barista/Kitchen (`barista_recipes_shared`), area produk Kasir, harga, checkout, refund per item, reservasi Kasir termasuk Open Bill tersimpan dan pencatatan DP, serta pembatalan resep Kasir. Skrip menambahkan 202 barang katalog awal dan 62 resep Barista jika belum ada, tanpa menimpa edit, satuan, arsip, atau barang tambahan yang sudah tersimpan. Untuk project yang sudah memakai aplikasi, jalankan ulang skrip terbaru sebelum deploy frontend agar skema, seed, fungsi, bucket, dan kebijakan akses tersedia.
3. Buat akun pertama dengan email dan password di **Authentication → Users**. Salin UUID akun tersebut.
4. Instal Node.js, buka terminal di folder project ini, lalu jalankan:
   ```sh
   npx supabase login
   npx supabase link --project-ref pxnwozvoobqkqufntbwg
   npx supabase secrets set BOOTSTRAP_ADMIN_USER_ID="UUID-AKUN-ADMIN-PERTAMA"
   npx supabase functions deploy manage-users
   ```
   Edge Function memakai `SUPABASE_SERVICE_ROLE_KEY` hanya di lingkungan server Supabase. Jangan pernah memasukkan service role key ke frontend.
5. Isi `VITE_SUPABASE_URL` dan `VITE_SUPABASE_ANON_KEY` di `vue-app/.env.local` menggunakan Project URL dan publishable key. Jangan gunakan service role key.
6. Login ke aplikasi dengan akun yang UUID-nya didaftarkan sebagai bootstrap. Pada dashboard, tekan **Jadikan akun ini admin pertama**. Backend hanya mengizinkan UUID tersebut dan menolak bootstrap jika Admin atau Superadmin sudah ada.
7. Setelah berhasil, hapus secret bootstrap:
   ```sh
   npx supabase secrets unset BOOTSTRAP_ADMIN_USER_ID
   ```
8. Setelah perubahan skema aplikasi, jalankan ulang seluruh `supabase_setup.sql` agar skema absensi, fungsi Clock In/Out, bucket foto private, katalog bersama, resep bersama, tabel pergerakan harian Middle, konfigurasi tata kolom, reservasi, Open Bill dan saldo DP, validasi role/shift/tanggal inventory, area, timestamp, policy RLS, dan Realtime diterapkan. Seed awal hanya menambahkan baris yang belum ada; data yang sudah diedit dan barang tambahan tetap dipertahankan.
9. Katalog dan resep bersama dibaca langsung dari Supabase. Perubahan melalui **Kelola Barang** dan halaman **Resep** disimpan di Supabase dan tersedia bagi role yang berhak setelah data dimuat ulang atau Realtime tersambung. Barista, Waiter, dan Kitchen hanya dapat menambah atau menghapus barang pada area sendiri; pengubahan nama/satuan barang yang sudah ada tetap untuk Admin/Superadmin. Testing hanya membaca katalog bersama.
10. Saat nama barang Barista diubah melalui **Kelola Barang**, nama pada draft inventory Barista aktif di browser tersebut ikut diperbarui tanpa mengubah angka stok. Satuan baru ditampilkan sebagai label saja, tanpa konversi angka. History yang sudah disubmit tidak diubah; draft lokal ini tidak dibagikan antarperangkat sampai disubmit.
11. Buat akun lain dengan password melalui **Authentication → Users**. Superadmin dapat membuka **Kelola Akun** untuk melihat email dan Display Name akun serta memberi role Admin, Waiter, Kitchen, Barista, Testing, atau Kasir. Hanya Superadmin yang dapat memberi role Testing atau memberi/mengubah role Superadmin. Untuk menetapkan Superadmin pertama, buka **Authentication → Users** di Supabase Dashboard, pilih akun tepercaya, lalu atur `app_metadata.role` menjadi `superadmin` (pertahankan metadata lain yang sudah ada). Admin tidak dapat melakukan pengangkatan ini. Setelah memperbarui Edge Function, deploy ulang dengan `npx supabase functions deploy manage-users`; setelah perubahan SQL, jalankan ulang `supabase_setup.sql`. Perubahan role berlaku setelah akun terkait login kembali.
12. Sapaan akun dan nama pengisi memakai `user_metadata.full_name` (atau `user_metadata.name`). Atur nama yang diinginkan di Supabase **Authentication → Users → pilih akun → User Metadata**, misalnya `{"full_name":"Ariel"}`. Untuk jadwal shift, nama dicocokkan dengan kolom **Nama** pada file Excel; alias yang didukung saat ini: Risky=RIKI, Candra=CHANDRA, Rizky B=RIZKI, dan Hazriel=Ariel. Nama lain dicocokkan tanpa membedakan kapitalisasi dan spasi berlebih. Role Waiter, Barista, dan Kitchen juga dicocokkan dengan divisinya; akun Admin dicocokkan berdasarkan nama tanpa membatasi divisi. Jika nama belum diisi, aplikasi menampilkan "Pengguna", bukan mengambil nama dari email. Catatan lama yang menyimpan email sebagai nama akan memakai display name akun yang sedang login bila cocok; email akun lain ditampilkan sebagai "Pengguna". SQL membatasi pembacaan inventory pada area akun (admin dapat membaca semua area) dan menolak tanggal operasional selain hari ini di zona waktu Asia/Jakarta.
13. Akun Testing memakai autentikasi Supabase. Katalog, jadwal shift, tata kolom inventory, dan resep dasar Barista dibaca dari konfigurasi bersama Supabase secara hanya-baca. Submit, draft, History, dan Export inventory Testing tetap memakai data lokal browser (`diw_v02_testing`); perubahan resep memakai `diw_v02_testing_recipe_overrides`, dan simulasi/Upload Penjualan memakai `diw_v02_testing_recipe_sales`. Data tersebut tidak dikirim ke Supabase atau dicampur ke laporan Admin. Upload penjualan menerima Excel CafeKu `.xlsx` dengan kolom `Item Name`, `Total Sold`, dan `Total Refunded`, memakai tanggal dari nama file atau tanggal yang dikoreksi manual, lalu menampilkan preview sebelum konfirmasi. Hanya item yang namanya cocok dengan resep dihitung; item lain dan takaran yang tidak lengkap ditampilkan untuk ditinjau, tidak dihitung ke Out. Hasil masuk ke draft Out lokal dan tidak mengurangi stok produksi atau terhubung langsung ke CafeKu/Hitachi. Schema Supabase yang diperlukan harus sudah diterapkan untuk membaca konfigurasi bersama.
14. Admin dapat membuka **Jadwal Shift**, lalu memilih atau drag-and-drop file `.xlsx` dengan kolom **Nama**, **Divisi**, dan tanggal **Senin–Minggu**. Kode shift yang dibaca: `M` (Morning), `MD` (Middle), `E` (Evening), `MS` (Morning Split), dan `OFF`. Upload jadwal baru dengan tanggal mulai yang sama akan menggantikan jadwal sebelumnya.

## Update web pada aplikasi Android
Aplikasi Android Capacitor memuat web dari `https://kopinisihub.pages.dev`. Jika deployment Cloudflare Pages sudah terhubung ke GitHub, perubahan web akan tersedia di aplikasi setelah deployment selesai dan aplikasi dibuka ulang; perubahan tersebut tidak memerlukan build APK baru. Aplikasi memerlukan koneksi internet untuk memuat halaman, dan tidak dapat membuka versi web jika server tidak tersedia. Perubahan Java/Android, plugin native, izin, atau konfigurasi native tetap memerlukan APK baru.

Catatan: Capacitor mendokumentasikan `server.url` untuk live-reload dan tidak merekomendasikannya untuk production. Uji fitur native—termasuk Bluetooth printer, push notification, kamera, dan orientasi layar—di APK hasil build sebelum membagikannya. Jika aplikasi harus tetap berjalan sepenuhnya offline, gunakan solusi OTA production dengan server update yang dikelola sendiri, bukan URL remote ini.

## Push notification Android
Push memerlukan Firebase dan Supabase; unit test/build lokal saja belum mengirim notifikasi ke perangkat.
1. Terapkan `supabase_setup.sql` terbaru di SQL Editor. Skrip ini membuat tabel token/outbox, trigger permintaan tukar shift/izin, serta RPC untuk registrasi perangkat dan pengambilan outbox.
2. Buat Firebase project, tambahkan aplikasi Android dengan package ID `com.kopinisihub.app`, aktifkan Firebase Cloud Messaging, lalu simpan `google-services.json` di `vue-app/android/app/google-services.json`. Jangan commit file konfigurasi itu.
3. Buat service account Google Cloud dengan izin pengiriman Firebase Cloud Messaging (FCM HTTP v1). Di **Supabase → Edge Functions → Secrets**, set `FCM_SERVICE_ACCOUNT_JSON` ke seluruh isi JSON service account, dan set `PUSH_CRON_SECRET` ke rahasia acak yang panjang. Jangan menaruh kedua nilai rahasia di frontend atau repository.
4. Deploy worker dari root repository:
   ```sh
   npx supabase link --project-ref PROJECT_REF
   npx supabase functions deploy push-notifications
   ```
5. Aktifkan ekstensi `pg_cron`, `pg_net`, dan Vault pada Supabase. Simpan URL `https://PROJECT_REF.supabase.co/functions/v1/push-notifications` dan nilai `PUSH_CRON_SECRET` yang sama di Vault dengan nama `push_function_url` dan `push_cron_secret`. Trigger pada outbox memanggil worker segera untuk event permintaan; Cron tetap dijadwalkan setiap satu menit untuk reminder dan retry:
   ```sql
   select cron.schedule(
     'push-notifications-every-minute',
     '* * * * *',
     $$
       select net.http_post(
         url := (select decrypted_secret from vault.decrypted_secrets where name = 'push_function_url'),
         headers := jsonb_build_object(
           'content-type', 'application/json',
           'x-push-cron-secret',
           (select decrypted_secret from vault.decrypted_secrets where name = 'push_cron_secret')
         ),
         body := '{}'::jsonb
       );
     $$
   );
   ```
   Pastikan hanya ada satu job aktif dengan nama tersebut. Worker mengirim outbox tukar shift/izin serta reminder absensi dan inventory; reminder dijadwalkan ulang tiap 30 menit selama kondisi yang disepakati masih terpenuhi.
6. Build ulang dan pasang aplikasi Android setelah file Firebase tersedia. Saat role Admin/Waiter/Barista/Kitchen login di Android, aplikasi meminta izin notifikasi dan mendaftarkan token. Role Kasir dan Testing tidak didaftarkan.

## Push notification Web/PWA iPhone
Website dapat menerima Web Push di iPhone tanpa Apple Developer Program berbayar melalui PWA yang ditambahkan ke Home Screen (iOS/iPadOS 16.4+). Website harus HTTPS. Pengguna perlu mengetuk **Aktifkan notifikasi** di header setelah membuka KoPinisi Hub dari ikon Home Screen dan login. Push PWA memakai token FCM Web terpisah dari token native Android.
1. Di Firebase project yang sama, daftarkan **Web app** lewat **Project settings → General → Your apps**. Ambil `apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId`, dan `appId`. Di **Project settings → Cloud Messaging → Web Push certificates**, buat key pair dan salin public VAPID key. Pastikan **FCM Registration API** aktif di Google Cloud project.
2. Salin `.env.example` menjadi `.env.local` untuk build lokal atau atur variabel berikut pada environment build website/Cloudflare Pages. Nilainya adalah konfigurasi Firebase client/public, bukan service-account private key:
   `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`, dan `VITE_FIREBASE_VAPID_KEY`.
3. Terapkan `supabase_setup.sql` terbaru agar tabel perangkat menerima platform `web` dan RPC registrasinya tersedia. Deploy ulang Edge Function `push-notifications`; service account FCM dan `PUSH_CRON_SECRET` yang sudah dipakai Android tetap digunakan.
4. Build dan deploy website ke HTTPS. Pada iPhone, buka URL lewat Safari → **Share → Add to Home Screen** → buka ikon KoPinisi Hub → login → ketuk **Aktifkan notifikasi** → izinkan notifikasi.

Perangkat iPhone menerima Web Push melalui FCM Web dan service worker. Ini bukan file IPA; integrasi Capacitor native Android tetap berjalan lewat jalur Android yang sudah ada. Role Kasir dan Testing tidak didaftarkan.

## Batasan yang belum selesai
Inventory yang disubmit kini memakai tabel Supabase bersama. Perubahan role dan migrasi SQL harus diterapkan di project Supabase sebelum digunakan. Skema POS Kasir juga tersedia di `supabase_setup.sql`, tetapi data lama dari MySQL Kasir belum dipindahkan; pastikan backup sumber tersedia dan lakukan migrasi data sebelum operasional. File SQL MySQL lama hanya berisi perintah inspeksi, bukan ekspor data. Draft yang belum disubmit tetap tersimpan lokal di browser dan tidak dibagikan antar perangkat. Data localStorage lama sebelum sambungan remote disalin ke key `diw_v02_before_supabase` sebelum diganti tampilan remote; data historis lokal tersebut belum otomatis diimpor ke Supabase. Katalog Kitchen berisi 108 barang dan Barista 70 barang dari workbook yang dilampirkan. Ekspor Kitchen/Barista menambahkan kolom pengisi dan waktu submit Opening/Closing serta status Opening; ekspor Barista memisahkan data Opening dan Closing. Tata letak visual, paraf, dan metadata harga/periode workbook sumber tidak disalin seluruhnya.
