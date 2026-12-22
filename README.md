# Utilitas SHP — Geoportal IGT-PR

Kumpulan alat bantu web untuk menyiapkan Shapefile (`.zip`) sebelum diunggah ke Geoportal IGT-PR. Buka `index.html` (halaman beranda) lalu pilih alatnya:

| Alat | Halaman | Untuk apa | Hasil |
| --- | --- | --- | --- |
| **Cek Wilayah** | `wilayah.html` | Memeriksa & memperbaiki `WADMPR` / `WADMKK` agar persis sama dengan tabel acuan wilayah (39 provinsi · 515 kab/kota) | `<nama>_wilayah.zip` + laporan CSV |
| **Konversi Bidang** | `konversi-bidang.html` | Membuat `ID` bidang unik dan pasangan file Baseline / Kompilasi, plus SHP lengkap yang sudah benar | `<nama>_baseline.zip` + `<nama>_no_geom.zip` (+ `<nama>_lengkap.zip`) |
| **Penghitung Luas** | `luas.html` | Memproyeksikan SHP ke WGS 84 / UTM, menambah kolom `LUASAKTUAL` (Ha), dan membandingkannya dengan luas tertulis | `<nama>_luas_utm<zona>.zip` + laporan `.xlsx` |

Alur yang disarankan untuk SHP bidang: **Cek Wilayah → Konversi Bidang → unggah ke Geoportal**.

> Seluruh proses berjalan **100% lokal di browser komputer masing-masing**. File SHP tidak pernah dikirim ke server mana pun.

---

## Konversi Bidang (`konversi-bidang.html`)

* Memeriksa jumlah bidang, sistem koordinat (**WGS 84 / EPSG:4326**), dan keunikan kolom `ID` / `id_bidang`.
* Memperbaiki nilai `ID` yang duplikat atau kosong menjadi unik (termasuk mempertahankan pemilik asli bila terdeteksi hasil *Spatial Join*).
* Menghasilkan 2 file ZIP berpasangan dengan `ID` yang 100% sinkron:
  * **`<nama>_baseline.zip`** — hanya berisi **geometri poligon + kolom `ID` unik** (tanpa kolom atribut lain sehingga ringan), untuk diunggah ke **Baseline**.
  * **`<nama>_no_geom.zip`** — berisi **seluruh tabel atribut + kolom `ID` unik yang sama** tanpa geometri, untuk diunggah ke **Kompilasi Data**.
* Opsional: **`<nama>_lengkap.zip`** — SHP utuh yang sudah benar: **geometri asli + seluruh tabel atribut + `ID` unik yang sama**. Tidak untuk diunggah; untuk arsip atau diolah lanjut di GIS / Penghitung Luas.

### Panduan Konversi & Unggah ke Geoportal IGT

#### 1. Siapkan & Konversi SHP
1. Pastikan SHP bidang sudah menggunakan sistem koordinat **WGS 84 (EPSG:4326)** dan dikemas dalam 1 file `.zip` berisi tepat 1 layer SHP (`.shp`, `.shx`, `.dbf`, `.prj`).
2. Buka halaman **Konversi Bidang** (dari beranda, atau klik ganda `konversi-bidang.html` secara lokal).
3. Tarik atau pilih file `.zip` SHP, periksa ringkasan hasil pemeriksaan, lalu klik **Proses & Buat File ZIP**.
4. Unduh kedua file hasil: **`*_baseline.zip`** dan **`*_no_geom.zip`**.

#### 2. Unggah `*_baseline.zip` ke Baseline (Superadmin)
1. Buka **Dashboard → Master Data IGT → Baseline** (`https://igtpr.atrbpn.go.id/admin/baseline`).
2. Cari baris **`BASELINE BIDANG TANAH`**, lalu klik **tombol ikon awan hijau (Upload Batch SHP)** — *bukan* tombol *+ Tambah Baseline* — agar bidang dari berbagai wilayah tetap tergabung dalam satu baseline yang sama.
3. Unggah **`*_baseline.zip`**, tunggu sampai selesai, lalu klik ikon peta untuk memastikan bidang sudah tampil.

![Tombol Upload Batch SHP pada BASELINE BIDANG TANAH](assets/img/upload-batch-baseline.jpg)

#### 3. Unggah `*_no_geom.zip` di Kompilasi Data (Direktorat / Operator)
1. Buka menu **Kompilasi Data** (`https://igtpr.atrbpn.go.id/direktorat/kompilasi-data`).
2. Pilih IGT **Bidang Tanah** (atau IGT berbasis bidang terkait).
3. Pada kolom file SHP, unggah **`*_no_geom.zip`**, lalu lengkapi metadata & SLD dan kirim pengajuan seperti biasa.
4. Geometri bidang akan otomatis ditautkan dari `BASELINE BIDANG TANAH` berdasarkan `ID` unik yang identik.

---

## Cek Wilayah — `WADMPR` / `WADMKK` (`wilayah.html`)

Halaman kedua untuk memastikan nama provinsi (`WADMPR`) dan kabupaten/kota (`WADMKK`) **persis sama** dengan tabel acuan wilayah Geoportal (`wilayah_kabupaten_kotas`, 39 provinsi · 515 kabupaten/kota).

1. Buka **Cek Wilayah** (tombol di bilah atas, atau `wilayah.html`) lalu pilih ZIP SHP.
2. Setiap kombinasi unik `WADMPR` + `WADMKK` diberi status:
   * **Sesuai** — sama persis dengan tabel.
   * **Perbaiki** — pasti cocok setelah dirapikan; saran langsung dipakai.
   * **Periksa** — saran dari kemiripan nama atau kab/kota terdaftar di provinsi lain; cek dulu.
   * **Beda provinsi** — `WADMKK` terdaftar di provinsi lain dari `WADMPR` yang ditulis (mis. `Papua` + `Merauke` → `Papua Selatan`). Saran default mengganti provinsi; bila justru kab/kotanya yang salah, ganti lewat **Ubah**. Punya saringan sendiri.
   * **Laut / perairan** — `WADMPR` atau `WADMKK` berupa laut, pantai, perairan, selat, samudra, dan sejenisnya (mis. `Laut`, `Perairan Natuna`, `Selat Malaka`) disarankan menjadi **`Di Luar Garis Pantai`** untuk kedua kolom, sesuai entri khusus di tabel acuan (provinsi kode `0`, kab/kota `00.00`). Bila kolom lainnya justru wilayah darat yang dikenali (mis. `Laut` + `Natuna`), statusnya **Periksa** — ganti lewat **Ubah** bila bidang memang di darat. Nama darat seperti `Tanah Laut` dan `Banggai Laut` tidak ikut dipindah.
   * **Tak dikenali / Kosong** — pilih manual lewat **Pilih manual**, atau biarkan.

   Tombol **Ubah / Pilih manual** membuka kotak pencarian: ketik nama **provinsi** (menampilkan semua kab/kotanya, juga singkatan seperti `DIY`) atau nama **kab/kota** (boleh salah ketik), pilih dengan klik atau ↑ ↓ Enter. Opsi **Biarkan nilai asli** menolak saran.
3. Klik **Terapkan & Unduh ZIP** → `<layer>_wilayah.zip` berisi semua file layer asli; hanya kolom `WADMPR`/`WADMKK` di `.dbf` yang diubah (kolom dilebarkan otomatis bila nama baru lebih panjang). **Laporan CSV** berisi daftar perubahan.
4. Lanjutkan ZIP hasilnya ke **Konversi Bidang** bila perlu ID unik / `no_geom`.

**Daftar Wilayah Acuan** (panel paling atas, bisa dipakai tanpa SHP): telusuri tab **Kab/Kota** (515) atau **Provinsi** (39), saring per provinsi dan jenis (Kabupaten/Kota), lalu cari dengan bebas — awalan (`Kab.`, `Kota Administrasi`, `Provinsi`), singkatan (`DIY`, `Kalbar`), huruf besar/kecil, dan salah ketik tetap ditemukan. Teks yang diketik juga langsung diberi **penulisan yang benar** menurut tabel, lengkap dengan tombol **Salin**.

Aturan yang paling sering dilanggar:

| Salah | Benar |
| --- | --- |
| `Provinsi Sumatera Selatan` | `Sumatera Selatan` |
| `Kabupaten Musi Rawas Utara` / `Kab. Musi Rawas Utara` | `Musi Rawas Utara` (hanya **kota** yang diberi awalan) |
| `Palembang` | `Kota Palembang` |
| `Kota Administrasi Jakarta Barat` / `Kota Jakarta Barat` | `Kota Adm. Jakarta Barat` |
| `Kepulauan Seribu` | `Adm. Kep. Seribu` |
| `DIY` · `KOTA YOGYAKARTA` | `Daerah Istimewa Yogyakarta` · `Kota Yogyakarta` |

### Memperbarui tabel acuan

```bash
python3 scripts/build-wilayah-ref.py /path/ke/wilayah_kabupaten_kotas.xlsx   # menulis ulang assets/wilayah-ref.js
node test/verify-wilayah.mjs                                                # uji pencocokan + ujung ke ujung (butuh GDAL)
```

---

## Penghitung Luas (`luas.html`)

1. Buka **Penghitung Luas** lalu pilih ZIP SHP poligon. CRS asal dibaca dari `.prj`: **WGS 84** geografis, atau proyeksi Transverse Mercator (**UTM**, **TM-3** DGN95/SRGI2013).
2. SHP diproyeksikan ke **WGS 84 / UTM**. Zona dipilih otomatis dari titik tengah data (`zona = ⌊(bujur + 180) / 6⌋ + 1`, akhiran `S` di selatan khatulistiwa) dan bisa diganti manual. Rumus Transverse Mercator (deret Krüger) memberi hasil yang sama dengan PROJ/GDAL (selisih < 1 mm).
3. Luas tiap bidang dihitung dengan rumus *shoelace* pada koordinat UTM. Lubang dikurangkan dan bagian multipart dijumlahkan. Hasilnya ditulis ke kolom **`LUASAKTUAL`** `N(16,4)` dalam **hektare**. Bila kolom itu sudah ada, nilainya ditimpa.
4. **Luas tertulis vs aktual**: kolom pembanding (`LUASTERTUL`) dideteksi otomatis. Satuannya (m² atau Ha) ditebak dari data dan bisa diganti. Halaman menampilkan total luas tertulis, total luas aktual, dan selisih total. Per bidang ditampilkan selisih dalam Ha dan % (= aktual − tertulis, persen terhadap tertulis). Bidang bisa disaring (*melebihi ambang*, *tanpa luas tertulis*) dan diurutkan menurut selisih terbesar. Ambang awalnya ±5%.
5. Unduh:
   * **`<layer>_luas_utm<zona>.zip`** berisi `.shp`/`.shx` dalam UTM, `.prj` UTM baru, dan `.dbf` asli + `LUASAKTUAL`. Indeks spasial/metadata yang basi (`.sbn`, `.qix`, `.shp.xml`, `.qmd`, …) dibuang.
   * **`<layer>_laporan_luas_utm<zona>.xlsx`** terdiri dari sheet **Ringkasan** (identitas file, CRS, total luas tertulis/aktual/selisih per kelompok) dan **Rincian** (per bidang: ID, NIB, TIPEHAK, wilayah, luas tertulis, luas aktual, selisih Ha & %, keterangan; dengan filter).

> Selisih kecil ±0,1–0,2% antara luas UTM dan luas tertulis itu wajar. Faktor skala UTM 0,9996 di meridian tengah membuat luas sedikit lebih kecil, dan luas sedikit lebih besar di tepi zona. Geoportal tetap meminta **WGS 84** untuk unggah Baseline, sedangkan ZIP UTM ini dipakai untuk keperluan hitung luas.

```bash
node test/verify-luas.mjs   # proyeksi & luas vs GDAL/PROJ, TM-3, perbandingan, XLSX (butuh GDAL + zip/unzip)
```
