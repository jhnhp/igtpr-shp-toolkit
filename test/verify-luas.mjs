// Uji Penghitung Luas: node test/verify-luas.mjs
// Butuh GDAL (ogr2ogr, ogrinfo, gdaltransform) dan zip/unzip di PATH.
// Membandingkan proyeksi UTM & luas dengan hasil GDAL/PROJ.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
const JSZip = require("../assets/jszip.min.js");
const L = require("../assets/luas-engine.js");

const run = (cmd, args, input) =>
  execFileSync(cmd, args, { encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"] });
const tmp = (label) => fs.mkdtempSync(path.join(os.tmpdir(), `luas-${label}-`));

// ── 1. Rumus Transverse Mercator vs PROJ ─────────────────────────────
{
  const cases = [
    [49, true, "EPSG:32749"],
    [50, false, "EPSG:32650"],
    [53, true, "EPSG:32753"],
  ];
  let worst = 0;
  for (const [zone, south, epsg] of cases) {
    const cm = zone * 6 - 183;
    const pts = [];
    for (let dl = -4.5; dl <= 4.5; dl += 0.75) {
      for (let lat = -11; lat <= 6; lat += 1.7) pts.push([cm + dl, lat]);
    }
    const out = run("gdaltransform", ["-s_srs", "EPSG:4326", "-t_srs", epsg, "-output_xy"], pts.map((p) => p.join(" ")).join("\n") + "\n")
      .trim()
      .split("\n")
      .map((l) => l.trim().split(/\s+/).map(Number));
    const tm = L.makeTm(L.utmParams(zone, south));
    pts.forEach((p, i) => {
      const f = tm.forward(p[0], p[1]);
      const d = Math.hypot(f[0] - out[i][0], f[1] - out[i][1]);
      worst = Math.max(worst, d);
      assert.ok(d < 0.001, `${epsg} maju ${p}: selisih ${d} m`);
      const g = tm.inverse(f[0], f[1]);
      assert.ok(Math.abs(g[0] - p[0]) < 1e-9 && Math.abs(g[1] - p[1]) < 1e-9, `${epsg} balik ${p}`);
    });
  }
  console.log(`PASS rumus TM vs PROJ: selisih maks ${(worst * 1000).toFixed(4)} mm`);
}

// ── 2. Luas poligon (lubang & orientasi) ─────────────────────────────
{
  // persegi 100×100 searah jarum jam (ring luar ESRI) + lubang 10×10 berlawanan
  const ring = (x, y, w, cw) =>
    cw
      ? [[x, y], [x, y + w], [x + w, y + w], [x + w, y], [x, y]]
      : [[x, y], [x + w, y], [x + w, y + w], [x, y + w], [x, y]];
  const area = (rings) => {
    const xs = [], ys = [], parts = [];
    for (const r of rings) {
      parts.push(xs.length);
      for (const [x, y] of r) { xs.push(x); ys.push(y); }
    }
    return L.polygonArea(Float64Array.from(xs), Float64Array.from(ys), parts, xs.length);
  };
  assert.equal(area([ring(0, 0, 100, true)]), 10000);
  assert.equal(area([ring(0, 0, 100, false)]), 10000, "orientasi terbalik tetap positif");
  assert.equal(area([ring(0, 0, 100, true), ring(10, 10, 10, false)]), 9900, "lubang ESRI");
  assert.equal(area([ring(0, 0, 100, false), ring(10, 10, 10, false)]), 9900, "lubang dari bersarang");
  assert.equal(area([ring(0, 0, 100, true), ring(200, 0, 10, true)]), 10100, "multipart");
  assert.equal(area([ring(0, 0, 100, true), ring(10, 10, 50, false), ring(20, 20, 10, true)]), 7600, "pulau dalam lubang");
  console.log("PASS luas poligon: lubang, multipart, orientasi");
}

// ── 3. Ujung ke ujung ────────────────────────────────────────────────
function zipDir(dir, zipPath) {
  run("zip", ["-j", "-q", zipPath, ...fs.readdirSync(dir).map((f) => path.join(dir, f))]);
  return fs.readFileSync(zipPath);
}

function makeShpZip(label, geojson, tSrs) {
  const dir = tmp(label);
  const src = path.join(dir, "src.geojson");
  fs.writeFileSync(src, JSON.stringify(geojson));
  const out = path.join(dir, "shp");
  fs.mkdirSync(out);
  const args = ["-f", "ESRI Shapefile", path.join(out, `${label}.shp`), src, "-nlt", "PROMOTE_TO_MULTI", "-lco", "ENCODING=UTF-8"];
  if (tSrs) args.push("-t_srs", tSrs);
  run("ogr2ogr", args);
  return { dir, shpPath: path.join(out, `${label}.shp`), zip: zipDir(out, path.join(dir, `${label}.zip`)) };
}

function ogrRows(shpPath, sql) {
  const j = JSON.parse(run("ogr2ogr", ["-f", "GeoJSON", "/vsistdout/", shpPath, "-dialect", "SQLite", "-sql", sql]));
  return j.features.map((f) => f.properties);
}

// Bidang uji di Jawa Tengah (zona 49S) dan sekitarnya.
const sq = (lon, lat, d) => [[lon, lat], [lon + d, lat], [lon + d, lat + d], [lon, lat + d], [lon, lat]];
const features = [
  { NIB: "A1", geometry: { type: "Polygon", coordinates: [sq(110.40, -7.00, 0.001)] } },
  { NIB: "A2-LUBANG", geometry: { type: "Polygon", coordinates: [sq(110.50, -7.10, 0.01), sq(110.502, -7.098, 0.002)] } },
  { NIB: "A3-MULTI", geometry: { type: "MultiPolygon", coordinates: [[sq(110.60, -7.20, 0.002)], [sq(110.61, -7.20, 0.003)]] } },
  { NIB: "A4-NULL", geometry: null },
  { NIB: "A5-BESAR", geometry: { type: "Polygon", coordinates: [sq(111.20, -6.90, 0.25)] } },
  { NIB: "A6-TEPI", geometry: { type: "Polygon", coordinates: [sq(114.50, -7.50, 0.01)] } },
];
const geojson = {
  type: "FeatureCollection",
  features: features.map((f) => ({ type: "Feature", properties: { NIB: f.NIB, LUASTERTUL: 1 }, geometry: f.geometry })),
};

async function runEngine(label, zipBuf) {
  const a = await L.inspectLuas(zipBuf, JSZip);
  const out = await L.buildLuasZip(a, a.autoTarget, {}, JSZip);
  const dir = tmp(`${label}-out`);
  const zipPath = path.join(dir, out.fileName);
  fs.writeFileSync(zipPath, out.data);
  run("unzip", ["-q", zipPath, "-d", dir]);
  const shp = fs.readdirSync(dir).find((f) => f.endsWith(".shp"));
  return { a, out, shpPath: path.join(dir, shp) };
}

// 3a. WGS 84 → UTM 49S, dibandingkan dengan ogr2ogr -t_srs EPSG:32749
const wgs = makeShpZip("bidang_wgs", geojson);
const r1 = await runEngine("wgs", wgs.zip);
{
  assert.equal(r1.a.crs.kind, "geographic");
  assert.deepEqual(r1.a.autoTarget, { zone: 49, south: true }, "zona otomatis");
  assert.equal(r1.out.fileName, "bidang_wgs_luas_utm49s.zip");

  // GDAL membaca hasil: CRS, jumlah, kolom luas.
  const info = run("ogrinfo", ["-so", "-al", r1.shpPath]);
  assert.match(info, /UTM zone 49S/i, "prj UTM 49S");
  assert.match(info, /Feature Count: 6/);
  assert.match(info, /LUASAKTUAL: Real \(16\.4\)/, "kolom LUASAKTUAL N(16,4)");
  assert.match(info, /NIB: String/, "kolom asli tetap ada");
  run("ogrinfo", ["-q", "-al", r1.shpPath]); // seluruh record terbaca tanpa error

  const got = ogrRows(r1.shpPath, "SELECT NIB, LUASAKTUAL, ST_Area(geometry) AS a, ST_MinX(geometry) AS x, ST_MinY(geometry) AS y FROM bidang_wgs");
  const ref = wgs.dir + "/ref_utm.shp";
  run("ogr2ogr", ["-f", "ESRI Shapefile", ref, wgs.shpPath, "-t_srs", "EPSG:32749"]);
  const want = ogrRows(ref, "SELECT NIB, ST_Area(geometry) AS a, ST_MinX(geometry) AS x, ST_MinY(geometry) AS y FROM ref_utm");

  got.forEach((g, i) => {
    const w = want[i];
    assert.equal(g.NIB, w.NIB);
    if (g.NIB === "A4-NULL") {
      assert.equal(g.LUASAKTUAL, null, "geometri kosong → luas kosong");
      return;
    }
    assert.ok(Math.abs(g.x - w.x) < 0.001 && Math.abs(g.y - w.y) < 0.001, `${g.NIB}: koordinat UTM = PROJ`);
    assert.ok(Math.abs(g.a - w.a) / w.a < 1e-9, `${g.NIB}: luas geometri = GDAL`);
    assert.ok(Math.abs(g.LUASAKTUAL - w.a / 10000) <= 0.00005 + 1e-12, `${g.NIB}: LUASAKTUAL ${g.LUASAKTUAL} vs ${w.a / 10000}`);
  });
  const lubang = got.find((g) => g.NIB === "A2-LUBANG").a;
  const kotak = got.find((g) => g.NIB === "A1").a; // 0,001° × 0,001°
  assert.ok(Math.abs(lubang / kotak - 96) < 0.1, "lubang 0,002° dikurangkan dari 0,01°");
  const s = r1.out.result.stats;
  assert.equal(s.nullCount, 1);
  assert.equal(s.outsideZone, 1, "A6-TEPI di luar zona 49");
  console.log(`PASS WGS 84 → UTM 49S: koordinat & luas sama dengan GDAL (total ${s.totalHa.toFixed(4)} Ha)`);
}

// 3b. Input TM-3 (DGN95 / Indonesia TM-3 zona 49.2) → luas sama dengan jalur WGS 84
{
  const tm3 = makeShpZip("bidang_tm3", geojson, "EPSG:23836");
  const r2 = await runEngine("tm3", tm3.zip);
  assert.equal(r2.a.crs.kind, "tm");
  assert.deepEqual(r2.a.autoTarget, { zone: 49, south: true });
  r2.out.result.areasHa.forEach((h, i) => {
    const h1 = r1.out.result.areasHa[i];
    if (h1 == null) return assert.equal(h, null);
    assert.ok(Math.abs(h - h1) / h1 < 1e-7, `TM-3 baris ${i + 1}: ${h} vs ${h1}`);
  });
  console.log("PASS TM-3 → UTM 49S: luas sama dengan jalur WGS 84");
}

// 3c. Input sudah UTM 49S → koordinat tidak diubah sama sekali
{
  const utm = makeShpZip("bidang_utm", geojson, "EPSG:32749");
  const a = await L.inspectLuas(utm.zip, JSZip);
  const res = L.computeLuas(a, a.autoTarget);
  assert.equal(res.transformed, false);
  assert.deepEqual(Buffer.from(res.shp), Buffer.from(a.info._raw.shpBytes), ".shp identik");
  res.areasHa.forEach((h, i) => {
    const h1 = r1.out.result.areasHa[i];
    if (h1 == null) return;
    assert.ok(Math.abs(h - h1) / h1 < 1e-9, `UTM baris ${i + 1}`);
  });
  // Ganti zona manual: 50S
  const res50 = L.computeLuas(a, { zone: 50, south: true });
  assert.equal(res50.transformed, true);
  console.log("PASS input UTM 49S: tanpa transformasi; ganti zona manual berfungsi");
}

// 3d. Kolom LUASAKTUAL lama ditimpa (tidak dobel)
{
  const again = await runEngine("ulang", fs.readFileSync(path.join(path.dirname(r1.shpPath), r1.out.fileName)));
  const info = run("ogrinfo", ["-so", "-al", again.shpPath]);
  assert.equal((info.match(/LUASAKTUAL/g) || []).length, 1, "kolom tidak dobel");
  const rows = ogrRows(again.shpPath, "SELECT NIB, LUASAKTUAL FROM bidang_wgs");
  rows.forEach((r, i) => {
    const h = r1.out.result.areasHa[i];
    if (h == null) return;
    assert.ok(Math.abs(r.LUASAKTUAL - h) <= 0.00005 + 1e-12);
  });
  console.log("PASS proses ulang: kolom LUASAKTUAL ditimpa");
}

// 3e. Layer bukan poligon ditolak
{
  const pt = makeShpZip("titik", {
    type: "FeatureCollection",
    features: [{ type: "Feature", properties: { A: 1 }, geometry: { type: "Point", coordinates: [110, -7] } }],
  });
  await assert.rejects(L.inspectLuas(pt.zip, JSZip), /hanya untuk layer Polygon/);
  console.log("PASS layer titik ditolak");
}

// ── 4. Perbandingan luas tertulis & laporan XLSX ─────────────────────
{
  // LUASTERTUL (m²) dibuat dari luas aktual: +2% (dalam ambang), ×1,5 (melebihi), 0 (kosong).
  const aktual = r1.out.result.areasHa;
  const faktor = [1.02, 1.02, 1.5, 1, 0.98, null];
  const gj = {
    type: "FeatureCollection",
    features: features.map((f, i) => ({
      type: "Feature",
      properties: {
        NIB: f.NIB,
        TIPEHAK: "Hak Milik",
        LUASTERTUL: faktor[i] == null || aktual[i] == null ? 0 : aktual[i] * 10000 * faktor[i],
      },
      geometry: f.geometry,
    })),
  };
  const z = makeShpZip("bidang_banding", gj);
  const a = await L.inspectLuas(z.zip, JSZip);
  const res = L.computeLuas(a, a.autoTarget);
  assert.deepEqual(L.listLuasFields(a), ["LUASTERTUL"]);
  const raw = L.readLuasTertulis(a, "LUASTERTUL");
  assert.equal(L.guessUnit(raw, res.areasHa), "m2", "satuan m² terdeteksi");
  assert.equal(L.guessUnit(raw.map((v) => v / 10000), res.areasHa), "ha", "satuan Ha terdeteksi");

  const c = L.compareLuas(a, res, { field: "LUASTERTUL", unit: "m2", threshold: 5 });
  const st = c.rows.map((r) => r.status);
  assert.deepEqual(st, ["ok", "ok", "over", "nogeom", "ok", "notertulis"]);
  for (const r of c.rows) {
    if (r.status !== "ok" && r.status !== "over") continue;
    assert.ok(Math.abs(r.selisih - (r.aktual - r.tertulis)) < 1e-9);
    assert.ok(Math.abs(r.pct - (r.selisih / r.tertulis) * 100) < 1e-9);
  }
  assert.ok(Math.abs(c.rows[0].pct - (1 / 1.02 - 1) * 100) < 1e-6, "selisih −1,96%");
  const T = c.totals;
  const sum = (k) => c.rows.reduce((n, r) => n + (r[k] || 0), 0);
  assert.ok(Math.abs(T.tertulisHa - sum("tertulis")) < 1e-9 && Math.abs(T.aktualHa - sum("aktual")) < 1e-9);
  assert.ok(Math.abs(T.selisihHa - (T.aktualHa - T.tertulisHa)) < 1e-9);
  assert.equal(T.over, 1);
  assert.equal(T.missingTertulis, 1);
  assert.equal(T.nullGeom, 1);
  assert.equal(L.compareLuas(a, res, { field: "LUASTERTUL", unit: "m2", threshold: 60 }).totals.over, 0, "ambang dipakai");

  const rep = await L.buildLuasReport(a, a.autoTarget, { field: "LUASTERTUL", unit: "m2", threshold: 5, fileName: "x.zip" }, JSZip);
  assert.equal(rep.fileName, "bidang_banding_laporan_luas_utm49s.xlsx");
  const xlsx = path.join(z.dir, rep.fileName);
  fs.writeFileSync(xlsx, rep.data);
  const sheet = (name, extra = []) =>
    run("ogr2ogr", ["-f", "CSV", "/vsistdout/", xlsx, name, ...extra]).trim().split(/\r?\n/);
  const rincian = sheet("Rincian");
  assert.equal(rincian.length, 1 + features.length, "Rincian: satu baris per bidang");
  assert.match(rincian[0], /LUASTERTUL \(m²\).*Luas aktual \(Ha\).*Selisih \(%\).*Keterangan/);
  assert.match(rincian[3], /Selisih melebihi ambang/);
  const ringkas = sheet("Ringkasan", ["-oo", "HEADERS=DISABLE"]).find((l) => l.startsWith("Semua bidang"));
  const nums = ringkas.match(/-?\d+(\.\d+)?(e-?\d+)?/g).map(Number);
  assert.ok(Math.abs(nums[1] - T.tertulisHa) < 1e-6 && Math.abs(nums[2] - T.aktualHa) < 1e-6, "total di Ringkasan");
  console.log(`PASS luas tertulis vs aktual + laporan XLSX (${rincian.length - 1} baris)`);
}

console.log("\nSemua uji Penghitung Luas lulus.");
