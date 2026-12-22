// Uji Cek Wilayah: node test/verify-wilayah.mjs [zip SHP tambahan ...]
// Butuh ogr2ogr (GDAL) dan zip/unzip di PATH.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
const JSZip = require("../assets/jszip.min.js");
const W = require("../assets/wilayah-engine.js");

// ── 0. Sintaks semua skrip browser ──────────────────────────
{
  const vm = await import("node:vm");
  const dir = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "assets");
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".js"));
  for (const f of files) new vm.Script(fs.readFileSync(path.join(dir, f), "utf8"), { filename: f });
  console.log(`PASS sintaks: ${files.length} file assets/*.js`);
}

// ── 1. Pencocokan ───────────────────────────────────────────
const CASES = [
  // [WADMPR, WADMKK, status, saran WADMPR, saran WADMKK]
  ["Sumatera Selatan", "Musi Rawas Utara", "ok", "Sumatera Selatan", "Musi Rawas Utara"],
  ["Provinsi Sumatera Selatan", "Kabupaten Musi Rawas Utara", "fix", "Sumatera Selatan", "Musi Rawas Utara"],
  ["SUMATERA SELATAN", "KAB. MUSI RAWAS UTARA", "fix", "Sumatera Selatan", "Musi Rawas Utara"],
  ["Sumatera Selatan", "Palembang", "fix", "Sumatera Selatan", "Kota Palembang"],
  ["DKI Jakarta", "Kota Jakarta Barat", "fix", "DKI Jakarta", "Kota Adm. Jakarta Barat"],
  ["DKI Jakarta", "Kota Administrasi Jakarta Selatan", "fix", "DKI Jakarta", "Kota Adm. Jakarta Selatan"],
  ["Provinsi DKI Jakarta", "Jakarta Timur", "fix", "DKI Jakarta", "Kota Adm. Jakarta Timur"],
  ["DKI Jakarta", "Kabupaten Administrasi Kepulauan Seribu", "fix", "DKI Jakarta", "Adm. Kep. Seribu"],
  ["DIY", "KOTA YOGYAKARTA", "fix", "Daerah Istimewa Yogyakarta", "Kota Yogyakarta"],
  ["BALI", "BADUNG", "fix", "Bali", "Badung"],
  ["Jawa Barat", "Bandung", "ok", "Jawa Barat", "Bandung"],
  ["Jawa Barat", "Kota Bandung", "ok", "Jawa Barat", "Kota Bandung"],
  ["Jawa Barat", "Kabupaten Bandung", "fix", "Jawa Barat", "Bandung"],
  ["Jawa Barat", "Kota Cianjur", "fuzzy", "Jawa Barat", "Cianjur"],
  ["Kalimantan Selatan", "Kota Baru", "fix", "Kalimantan Selatan", "Kotabaru"],
  ["Papua", "Merauke", "fuzzy", "Papua Selatan", "Merauke"],
  ["", "Sleman", "fuzzy", "Daerah Istimewa Yogyakarta", "Sleman"],
  ["Sumatera Utara", "Kota Padangsidimpuan", "fuzzy", "Sumatera Utara", "Kota Padang Sidempuan"],
  ["Sumatera Utara", "Toba Samosir", "fix", "Sumatera Utara", "Toba"],
  ["Kalimantan Tengah", "Kota Palangka Raya", "fix", "Kalimantan Tengah", "Kota Palangkaraya"],
  ["Jawa Tmur", "Sidoarjo", "fuzzy", "Jawa Timur", "Sidoarjo"],
  ["Jawa Barat", "Antah Berantah", "unknown", null, null],
  ["Jawa Barat", "", "empty", null, null],
  // Laut / pantai / perairan → "Di Luar Garis Pantai" (kode 0 / 00.00, seperti di Directus).
  ["Di Luar Garis Pantai", "Di Luar Garis Pantai", "ok", "Di Luar Garis Pantai", "Di Luar Garis Pantai"],
  ["Laut", "Laut", "fix", "Di Luar Garis Pantai", "Di Luar Garis Pantai"],
  ["Perairan", "Perairan Natuna", "fix", "Di Luar Garis Pantai", "Di Luar Garis Pantai"],
  ["Laut Jawa", "", "fix", "Di Luar Garis Pantai", "Di Luar Garis Pantai"],
  ["", "Pantai", "fix", "Di Luar Garis Pantai", "Di Luar Garis Pantai"],
  ["Selat Malaka", "Antah Berantah", "fix", "Di Luar Garis Pantai", "Di Luar Garis Pantai"],
  ["Kepulauan Riau", "Laut Natuna", "fuzzy", "Di Luar Garis Pantai", "Di Luar Garis Pantai"],
  ["Laut", "Natuna", "fuzzy", "Di Luar Garis Pantai", "Di Luar Garis Pantai"],
  // Nama darat yang memuat kata "Laut" tidak ikut dipindah.
  ["Kalimantan Selatan", "Tanah Laut", "ok", "Kalimantan Selatan", "Tanah Laut"],
  ["Sulawesi Tengah", "Banggai Laut", "ok", "Sulawesi Tengah", "Banggai Laut"],
  ["Kalsel", "Kab. Tanah Laut", "fix", "Kalimantan Selatan", "Tanah Laut"],
];

for (const [pr, kk, status, sPr, sKk] of CASES) {
  const m = W.matchPair(pr, kk);
  const label = JSON.stringify([pr, kk]);
  assert.equal(m.status, status, `${label}: status`);
  if (sKk) {
    assert.equal(m.saran.wadmpr, sPr, `${label}: saran WADMPR`);
    assert.equal(m.saran.wadmkk, sKk, `${label}: saran WADMKK`);
  } else {
    assert.equal(m.saran, null, `${label}: tanpa saran`);
  }
}
// Setiap nama acuan harus cocok dengan dirinya sendiri.
for (const k of W.kabkota) {
  const m = W.matchPair(k.provinsi, k.nama);
  assert.equal(m.status, "ok", `acuan ${k.provinsi} / ${k.nama}`);
  assert.equal(m.saran.kode, k.kode);
}
console.log(`PASS pencocokan: ${CASES.length} kasus + ${W.kabkota.length} nama acuan`);

// ── 1a. Kab/kota harus berada di provinsinya ───────────────
{
  let n = 0;
  const LGP = W.LUAR_GARIS_PANTAI;
  assert.equal(LGP, "Di Luar Garis Pantai", "entri Di Luar Garis Pantai ada di acuan");
  for (const k of W.kabkota) {
    for (const p of W.provinsi) {
      if (p.kode === k.kodeProv) continue;
      const m = W.matchPair(p.nama, k.nama);
      const label = `${p.nama} / ${k.nama}`;
      if (p.nama === LGP || k.nama === LGP) {
        // Laut/perairan tidak dianggap "beda provinsi": selalu ke Di Luar Garis Pantai, status Periksa.
        assert.equal(m.status, "fuzzy", `${label}: laut + darat → Periksa`);
        assert.equal(m.saran.wadmpr, LGP, `${label}: saran provinsi laut`);
        assert.equal(m.saran.wadmkk, LGP, `${label}: saran kab/kota laut`);
        n++;
        continue;
      }
      if (W.kabkota.some((x) => x.kodeProv === p.kode && x.base === k.base)) {
        // Ada nama kembar di provinsi yang ditulis: provinsi dipertahankan, kembaran disebut.
        assert.notEqual(m.saran.wadmkk, k.nama, `${label}: pakai yang di provinsi tertulis`);
        assert.ok(m.wadmkk.alasan.some((a) => a.includes(k.nama)), `${label}: sebutkan kembaran`);
        n++;
        continue;
      }
      assert.notEqual(m.status, "ok", `${label}: tidak boleh dianggap sesuai`);
      assert.ok(m.provinsiTidakCocok, `${label}: harus ditandai beda provinsi`);
      assert.equal(m.saran.wadmpr, k.provinsi, `${label}: saran provinsi`);
      assert.equal(m.saran.wadmkk, k.nama, `${label}: saran kab/kota`);
      n++;
    }
  }
  // Nama kembar lintas provinsi (Banjar Kalsel vs Kota Banjar Jabar).
  assert.equal(W.matchPair("Kalimantan Selatan", "Banjar").status, "ok");
  assert.equal(W.matchPair("Jawa Barat", "Kota Banjar").status, "ok");
  assert.equal(W.matchPair("Jawa Barat", "Banjar").saran.wadmkk, "Kota Banjar");
  const tanpaProv = W.matchPair("", "Banjar");
  assert.equal(tanpaProv.status, "fuzzy", "tanpa WADMPR, Banjar ambigu");
  assert.ok(tanpaProv.wadmkk.alasan.some((a) => a.includes("Kota Banjar")), "sebutkan kembaran");
  assert.ok(W.matchPair("Jawa Tengah", "Banjar").wadmkk.alasan.some((a) => a.includes("Kota Banjar")));
  assert.ok(!W.matchPair("", "Sleman").provinsiTidakCocok, "WADMPR kosong bukan 'beda provinsi'");
  console.log(`PASS kab/kota ↔ provinsi: ${n} pasangan provinsi salah terdeteksi`);
}

// ── 1b. Pencarian daftar acuan ──────────────────────────────
{
  const names = (q, o) => W.searchKabKota(q, o).items.map((i) => i.ref.nama);
  assert.equal(names("").length, W.kabkota.length, "query kosong = semua");
  assert.deepEqual(names("kab. musi rawas"), ["Musi Rawas", "Musi Rawas Utara"]);
  assert.equal(names("Kota Bandung")[0], "Kota Bandung", "kota diutamakan bila diketik 'Kota'");
  assert.deepEqual(names("jakarta barat"), ["Kota Adm. Jakarta Barat"]);
  assert.equal(names("DIY").length, 5, "singkatan provinsi → semua kab/kota DIY");
  assert.equal(names("kota").length, W.kabkota.filter((k) => k.type === "kota").length, "'kota' = saring kota");
  assert.equal(names("kota", { kodeProv: "32" }).length, 9);
  assert.deepEqual(names("bandung", { jenis: "kota" }), ["Kota Bandung"]);
  assert.deepEqual(names("sidoarjoo"), ["Sidoarjo"], "toleran salah ketik");
  assert.equal(names("zzzz").length, 0);

  const saran = (q) => W.searchKabKota(q, {}).saran;
  assert.equal(saran("Kota Administrasi Jakarta Barat").nama, "Kota Adm. Jakarta Barat");
  assert.equal(saran("Kabupaten Bandung").nama, "Bandung");
  assert.equal(saran("Kota Bandung").status, "ok");
  assert.equal(saran("Provinsi Jawa Barat").nama, "Jawa Barat");
  assert.equal(saran("padangsidimpuan").status, "fuzzy");

  assert.equal(W.searchProvinsi("").length, W.provinsi.length);
  assert.deepEqual(W.searchProvinsi("kalbar").map((p) => p.ref.nama), ["Kalimantan Barat"]);
  assert.deepEqual(W.searchProvinsi("provinsi sumatra").map((p) => p.ref.nama), ["Sumatera Utara", "Sumatera Barat", "Sumatera Selatan"]);
  const total = W.searchProvinsi("").reduce((n, p) => n + p.kab + p.kota, 0);
  assert.equal(total, W.kabkota.length, "jumlah kab+kota per provinsi = total acuan");
  console.log("PASS pencarian daftar acuan");
}


// ── 2. Ujung ke ujung ───────────────────────────────────────
function tmp(label) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `cek-wilayah-${label}-`));
}

function readZipRows(zipBytes, label) {
  const dir = tmp(label);
  try {
    const zipFile = path.join(dir, "in.zip");
    fs.writeFileSync(zipFile, zipBytes);
    execFileSync("unzip", ["-q", zipFile, "-d", path.join(dir, "ex")]);
    const walk = (d) =>
      fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]
      );
    const files = walk(path.join(dir, "ex"));
    const shp = files.find((f) => /\.shp$/i.test(f));
    const gj = path.join(dir, "out.geojson");
    execFileSync("ogr2ogr", ["-f", "GeoJSON", gj, shp]);
    const data = JSON.parse(fs.readFileSync(gj, "utf8"));
    return { features: data.features, files: files.map((f) => path.relative(path.join(dir, "ex"), f)).sort() };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function propCI(props, name) {
  const key = Object.keys(props).find((k) => k.toLowerCase() === name);
  return key ? props[key] : undefined;
}

async function roundTrip(zipBytes, label, expectAllOk) {
  const analysis = await W.inspectWilayah(zipBytes, JSZip);
  const keputusan = analysis.combos.map((c) =>
    c.saran && c.status !== "unknown" && c.status !== "empty" ? { ...c.saran } : null
  );
  const out = await W.buildFixedZip(analysis, keputusan, {}, JSZip);
  const before = readZipRows(zipBytes, `${label}-a`);
  const after = readZipRows(out.data, `${label}-b`);

  assert.deepEqual(after.files, before.files, `${label}: isi ZIP sama`);
  assert.equal(after.features.length, before.features.length, `${label}: jumlah fitur`);
  let changed = 0;
  for (let i = 0; i < before.features.length; i++) {
    const a = before.features[i];
    const b = after.features[i];
    assert.deepEqual(b.geometry, a.geometry, `${label}: geometri baris ${i + 1}`);
    for (const k of Object.keys(a.properties)) {
      const kl = k.toLowerCase();
      if (kl === "wadmpr" || kl === "wadmkk") continue;
      assert.deepEqual(b.properties[k], a.properties[k], `${label}: kolom ${k} baris ${i + 1}`);
    }
    const c = analysis.combos[analysis.comboIndex[i]];
    const k = keputusan[analysis.comboIndex[i]];
    const expPr = analysis.fieldPr && k ? k.wadmpr : c.wadmprAsal;
    const expKk = analysis.fieldKk && k ? k.wadmkk : c.wadmkkAsal;
    if (analysis.fieldPr) assert.equal(propCI(b.properties, "wadmpr") || "", expPr, `${label}: WADMPR baris ${i + 1}`);
    if (analysis.fieldKk) assert.equal(propCI(b.properties, "wadmkk") || "", expKk, `${label}: WADMKK baris ${i + 1}`);
    if (expPr !== c.wadmprAsal || expKk !== c.wadmkkAsal) changed++;
  }
  assert.equal(out.rowsChanged, changed, `${label}: rowsChanged`);

  // Hasil koreksi harus lolos pemeriksaan ulang.
  const again = await W.inspectWilayah(out.data, JSZip);
  const notOk = again.combos.filter((c) => c.status !== "ok");
  if (expectAllOk) assert.equal(notOk.length, 0, `${label}: semua sesuai setelah dikoreksi`);

  const csv = W.buildReportCsv(analysis, keputusan);
  assert.ok(csv.split("\r\n").length >= analysis.combos.length + 1, `${label}: laporan CSV`);

  console.log(
    `PASS ${label}: ${before.features.length} bidang, ${analysis.combos.length} kombinasi → ` +
      analysis.combos.map((c) => `[${c.status}] ${c.wadmprAsal}/${c.wadmkkAsal}`).join(", ") +
      ` · ${out.rowsChanged} baris diubah`
  );
}

// SHP sintetis: kolom sempit (C 12) supaya "Kota Adm. Jakarta Selatan" memaksa pelebaran.
function syntheticZip() {
  const dir = tmp("synth");
  try {
    const rows = [
      ["Provinsi DKI Jakarta", "Kota Administrasi Jakarta Selatan"],
      ["DKI Jakarta", "Kota Jakarta Barat"],
      ["DKI JAKARTA", "Kepulauan Seribu"],
      ["Sumatera Selatan", "Kabupaten Musi Rawas"],
      ["Sumatera Selatan", "Palembang"],
      ["Bali", "Badung"],
      ["Jawa Barat", "Antah Berantah"],
      ["Jawa Barat", "Sleman"],
      ["", ""],
    ];
    const csv = path.join(dir, "src.csv");
    fs.writeFileSync(
      csv,
      "NIB,WADMPR,WADMKK,LUAS,WKT\n" +
        rows
          .map(([pr, kk], i) => `NIB${String(i + 1).padStart(4, "0")},"${pr}","${kk}",${(i + 1) * 12.5},"POLYGON((${i} 0,${i} 1,${i + 1} 1,${i + 1} 0,${i} 0))"`)
          .join("\n") +
        "\n"
    );
    fs.writeFileSync(
      path.join(dir, "src.csvt"),
      '"String(10)","String(20)","String(12)","Real(10.2)","String"\n'
    );
    const out = path.join(dir, "SINTETIS.shp");
    execFileSync("ogr2ogr", [
      "-f", "ESRI Shapefile", out, csv,
      "-oo", "GEOM_POSSIBLE_NAMES=WKT", "-oo", "KEEP_GEOM_COLUMNS=NO",
      "-a_srs", "EPSG:4326", "-nlt", "POLYGON", "-lco", "ENCODING=UTF-8",
    ]);
    execFileSync("zip", ["-qj", path.join(dir, "s.zip"), ...["shp", "shx", "dbf", "prj", "cpg"].map((e) => path.join(dir, `SINTETIS.${e}`))]);
    return fs.readFileSync(path.join(dir, "s.zip"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const synth = syntheticZip();
await roundTrip(synth, "sintetis", false);
{
  const a = await W.inspectWilayah(synth, JSZip);
  const byKk = Object.fromEntries(a.combos.map((c) => [c.wadmkkAsal, c]));
  assert.equal(byKk["Kota Administrasi Jakarta Selatan"].saran.wadmkk, "Kota Adm. Jakarta Selatan");
  assert.equal(byKk["Kepulauan Seribu"].saran.wadmkk, "Adm. Kep. Seribu");
  assert.equal(byKk["Palembang"].saran.wadmkk, "Kota Palembang");
  assert.equal(byKk["Antah Berantah"].status, "unknown");
  assert.ok(byKk["Sleman"].provinsiTidakCocok, "Jawa Barat/Sleman ditandai beda provinsi");
  assert.equal(byKk["Sleman"].saran.wadmpr, "Daerah Istimewa Yogyakarta");
  assert.match(W.buildReportCsv(a, a.combos.map((c) => c.saran)), /,fuzzy,ya,/, "CSV kolom beda_provinsi");
  assert.equal(byKk[""].status, "empty");
}

const SAMPLES = [
  "/home/jhn/projects/SPPR/Mitraeka/shp/MusiRawasUtara/bidang_musi_utara.zip",
  "/home/jhn/projects/SPPR/Mitraeka/11 SHP TEST IGT PR/4 SHP DIALOG KINERJA/SHP_DIALOG_KINERJA.zip",
  "/home/jhn/projects/SPPR/Mitraeka/11 SHP TEST IGT PR/2 HAT/TEST_HAT_REFACTORED.zip",
  ...process.argv.slice(2),
];
for (const p of SAMPLES) {
  if (!fs.existsSync(p)) {
    console.log(`SKIP ${p} (tidak ada)`);
    continue;
  }
  await roundTrip(fs.readFileSync(p), path.basename(p), true);
}

console.log("\nSEMUA PENGUJIAN CEK WILAYAH LULUS.");
