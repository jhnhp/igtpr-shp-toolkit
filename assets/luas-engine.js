(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./shp-engine.js"), require("./xlsx-writer.js"));
  } else {
    root.LuasEngine = factory(root.KonversiBidangEngine, root.XlsxWriter);
  }
})(typeof self !== "undefined" ? self : this, function (ShpEngine, XlsxWriter) {
  "use strict";

  // ── Ellipsoid & Transverse Mercator (deret Krüger, orde n^6) ─────────
  // Ketelitian < 1 mm dalam ±3.000 km dari meridian tengah.

  const WGS84 = { name: "WGS_1984", a: 6378137.0, invf: 298.257223563 };
  const LUAS_FIELD = "LUASAKTUAL";
  const LUAS_LENGTH = 16;
  const LUAS_DECIMAL = 4;

  const tmCache = new Map();

  function tmConstants(a, invf) {
    const key = `${a}/${invf}`;
    if (tmCache.has(key)) return tmCache.get(key);
    const f = invf ? 1 / invf : 0;
    const n = f / (2 - f);
    const n2 = n * n, n3 = n2 * n, n4 = n3 * n, n5 = n4 * n, n6 = n5 * n;
    const c = {
      a,
      e: Math.sqrt(f * (2 - f)),
      A: (a / (1 + n)) * (1 + n2 / 4 + n4 / 64 + n6 / 256),
      alpha: [
        n / 2 - (2 * n2) / 3 + (5 * n3) / 16 + (41 * n4) / 180 - (127 * n5) / 288 + (7891 * n6) / 37800,
        (13 * n2) / 48 - (3 * n3) / 5 + (557 * n4) / 1440 + (281 * n5) / 630 - (1983433 * n6) / 1935360,
        (61 * n3) / 240 - (103 * n4) / 140 + (15061 * n5) / 26880 + (167603 * n6) / 181440,
        (49561 * n4) / 161280 - (179 * n5) / 168 + (6601661 * n6) / 7257600,
        (34729 * n5) / 80640 - (3418889 * n6) / 1995840,
        (212378941 * n6) / 319334400,
      ],
      beta: [
        n / 2 - (2 * n2) / 3 + (37 * n3) / 96 - n4 / 360 - (81 * n5) / 512 + (96199 * n6) / 604800,
        n2 / 48 + n3 / 15 - (437 * n4) / 1440 + (46 * n5) / 105 - (1118711 * n6) / 3870720,
        (17 * n3) / 480 - (37 * n4) / 840 - (209 * n5) / 4480 + (5569 * n6) / 90720,
        (4397 * n4) / 161280 - (11 * n5) / 504 - (830251 * n6) / 7257600,
        (4583 * n5) / 161280 - (108847 * n6) / 3991680,
        (20648693 * n6) / 638668800,
      ],
    };
    tmCache.set(key, c);
    return c;
  }

  const DEG = Math.PI / 180;

  // tan(φ) → tan(χ), χ = lintang konform
  function tauPrime(tau, e) {
    const s = Math.hypot(1, tau);
    const sig = Math.sinh(e * Math.atanh((e * tau) / s));
    return tau * Math.hypot(1, sig) - sig * s;
  }

  // tan(χ) → tan(φ), Newton (Karney 2011)
  function tauFromTauPrime(tp, e) {
    const e2m = 1 - e * e;
    let tau = tp / e2m;
    for (let i = 0; i < 6; i++) {
      const t1 = tauPrime(tau, e);
      const d =
        ((tp - t1) * (1 + e2m * tau * tau)) / (e2m * Math.hypot(1, tau) * Math.hypot(1, t1));
      tau += d;
      if (Math.abs(d) < 1e-14 * Math.max(1, Math.abs(tau))) break;
    }
    return tau;
  }

  /** Membuat fungsi proyeksi TM. p: { a, invf, lon0, lat0, k0, fe, fn } (derajat/meter). */
  function makeTm(p) {
    const c = tmConstants(p.a, p.invf);
    const lon0 = p.lon0 * DEG;
    const kA = p.k0 * c.A;

    function rawForward(lonDeg, latDeg) {
      const phi = latDeg * DEG;
      const lam = lonDeg * DEG - lon0;
      const t = tauPrime(Math.tan(phi), c.e);
      const xi1 = Math.atan2(t, Math.cos(lam));
      const eta1 = Math.asinh(Math.sin(lam) / Math.hypot(t, Math.cos(lam)));
      let xi = xi1;
      let eta = eta1;
      for (let j = 0; j < 6; j++) {
        const k = 2 * (j + 1);
        xi += c.alpha[j] * Math.sin(k * xi1) * Math.cosh(k * eta1);
        eta += c.alpha[j] * Math.cos(k * xi1) * Math.sinh(k * eta1);
      }
      return [kA * eta, kA * xi];
    }

    const n0 = p.lat0 ? rawForward(p.lon0, p.lat0)[1] : 0;

    return {
      forward(lonDeg, latDeg) {
        const r = rawForward(lonDeg, latDeg);
        return [p.fe + r[0], p.fn + r[1] - n0];
      },
      inverse(x, y) {
        const xi = (y - p.fn + n0) / kA;
        const eta = (x - p.fe) / kA;
        let xi1 = xi;
        let eta1 = eta;
        for (let j = 0; j < 6; j++) {
          const k = 2 * (j + 1);
          xi1 -= c.beta[j] * Math.sin(k * xi) * Math.cosh(k * eta);
          eta1 -= c.beta[j] * Math.cos(k * xi) * Math.sinh(k * eta);
        }
        const sx = Math.sin(xi1);
        const cx = Math.cos(xi1);
        const sh = Math.sinh(eta1);
        const tp = sx / Math.hypot(sh, cx);
        const tau = tauFromTauPrime(tp, c.e);
        const lam = Math.atan2(sh, cx);
        return [(lon0 + lam) / DEG, Math.atan(tau) / DEG];
      },
    };
  }

  // ── UTM ──────────────────────────────────────────────────────────────

  function utmZoneOf(lon) {
    let z = Math.floor((lon + 180) / 6) + 1;
    if (z < 1) z = 1;
    if (z > 60) z = 60;
    return z;
  }

  function utmParams(zone, south) {
    return {
      a: WGS84.a,
      invf: WGS84.invf,
      lon0: zone * 6 - 183,
      lat0: 0,
      k0: 0.9996,
      fe: 500000,
      fn: south ? 10000000 : 0,
    };
  }

  function utmLabel(t) {
    return `WGS 84 / UTM zona ${t.zone}${t.south ? "S" : "N"}`;
  }

  function utmEpsg(t) {
    return (t.south ? 32700 : 32600) + t.zone;
  }

  function utmPrj(t) {
    const p = utmParams(t.zone, t.south);
    return (
      `PROJCS["WGS_1984_UTM_Zone_${t.zone}${t.south ? "S" : "N"}",` +
      'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],' +
      'PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],' +
      'PROJECTION["Transverse_Mercator"],' +
      `PARAMETER["False_Easting",500000.0],PARAMETER["False_Northing",${p.fn.toFixed(1)}],` +
      `PARAMETER["Central_Meridian",${p.lon0.toFixed(1)}],PARAMETER["Scale_Factor",0.9996],` +
      'PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]'
    );
  }

  // ── Membaca CRS asal dari .prj ───────────────────────────────────────

  function wktNum(text, re) {
    const m = text.match(re);
    return m ? Number(m[1]) : null;
  }

  function wktParam(text, names) {
    for (const n of names) {
      const v = wktNum(text, new RegExp(`PARAMETER\\s*\\[\\s*"${n}"\\s*,\\s*([-+0-9.eE]+)`, "i"));
      if (v != null && Number.isFinite(v)) return v;
    }
    return null;
  }

  /**
   * Menafsirkan isi .prj. Mengembalikan:
   *  { kind: "geographic" | "tm", name, datum, ellipsoid: {name,a,invf}, tm?: params, unitFactor, datumWarning }
   * atau melempar Error bila CRS tidak didukung.
   */
  function parseCrs(prjText, shpBbox) {
    const text = String(prjText || "").trim();
    if (!text) {
      const looksDeg =
        shpBbox &&
        shpBbox[0] >= -180.01 && shpBbox[2] <= 180.01 && shpBbox[1] >= -90.01 && shpBbox[3] <= 90.01;
      if (!looksDeg) {
        throw new Error(
          "Tidak ada file .prj dan koordinatnya bukan derajat — sistem koordinat asal tidak bisa ditentukan. Sertakan file .prj di dalam ZIP."
        );
      }
      return {
        kind: "geographic",
        name: "Tanpa .prj (dianggap WGS 84)",
        datum: "WGS_1984",
        ellipsoid: { ...WGS84 },
        assumed: true,
        datumWarning: null,
      };
    }

    if (/^\s*(GEOGCRS|PROJCRS|GEODCRS|BOUNDCRS|COMPOUNDCRS)\b/i.test(text)) {
      throw new Error("File .prj memakai format WKT2. Simpan ulang SHP dengan .prj format ESRI/WKT1.");
    }

    const projMatch = text.match(/PROJCS\s*\[\s*"([^"]*)"/i);
    const geogMatch = text.match(/GEOGCS\s*\[\s*"([^"]*)"/i);
    const datumMatch = text.match(/DATUM\s*\[\s*"([^"]*)"/i);
    const sph = text.match(/SPHEROID\s*\[\s*"([^"]*)"\s*,\s*([-+0-9.eE]+)\s*,\s*([-+0-9.eE]+)/i);
    const ellipsoid = sph
      ? { name: sph[1], a: Number(sph[2]), invf: Number(sph[3]) }
      : { ...WGS84 };
    const datum = datumMatch ? datumMatch[1] : "";

    // Datum yang praktis berimpit dengan WGS 84 (selisih < 1 m): WGS 84, DGN95, SRGI2013, ITRF, GRS 1980.
    const nearWgs =
      /wgs[\s_-]*(19)?84|dgn[\s_-]*(19)?95|srgi|itrf|grs[\s_-]*(19)?80|etrs|nad[\s_-]*(19)?83|gda/i.test(
        datum + " " + ellipsoid.name
      ) ||
      (Math.abs(ellipsoid.a - WGS84.a) < 0.5 && Math.abs(ellipsoid.invf - WGS84.invf) < 0.001);
    const datumWarning = nearWgs
      ? null
      : `Datum asal "${datum || ellipsoid.name}" tidak dikonversi (tanpa transformasi datum) — posisi bisa bergeser puluhan meter, namun luas hampir tidak terpengaruh.`;

    if (!projMatch) {
      if (!geogMatch) throw new Error("Isi file .prj tidak dikenali.");
      return {
        kind: "geographic",
        name: geogMatch[1],
        datum,
        ellipsoid,
        assumed: false,
        datumWarning,
      };
    }

    const projName = projMatch[1];
    const method = (text.match(/PROJECTION\s*\[\s*"([^"]*)"/i) || [])[1] || "";
    if (!/transverse[\s_]*mercator|gauss[\s_]*kruger/i.test(method)) {
      throw new Error(
        `Proyeksi asal "${projName}" (${method || "tidak diketahui"}) belum didukung. Gunakan SHP dalam WGS 84 (EPSG:4326) atau proyeksi Transverse Mercator (UTM / TM-3).`
      );
    }
    // UNIT terakhir pada PROJCS = satuan linear
    const units = [...text.matchAll(/UNIT\s*\[\s*"([^"]*)"\s*,\s*([-+0-9.eE]+)/gi)];
    const unitFactor = units.length ? Number(units[units.length - 1][2]) : 1;
    if (!(Math.abs(unitFactor - 1) < 1e-9)) {
      throw new Error(`Satuan proyeksi asal bukan meter (faktor ${unitFactor}). Belum didukung.`);
    }
    const tm = {
      a: ellipsoid.a,
      invf: ellipsoid.invf,
      lon0: wktParam(text, ["central_meridian", "longitude_of_center", "longitude_of_origin"]) ?? 0,
      lat0: wktParam(text, ["latitude_of_origin", "latitude_of_center"]) ?? 0,
      k0: wktParam(text, ["scale_factor", "scale_factor_at_natural_origin"]) ?? 1,
      fe: wktParam(text, ["false_easting"]) ?? 0,
      fn: wktParam(text, ["false_northing"]) ?? 0,
    };
    return { kind: "tm", name: projName, datum, ellipsoid, tm, assumed: false, datumWarning };
  }

  function sameTm(a, b) {
    return (
      Math.abs(a.a - b.a) < 1e-6 &&
      Math.abs(a.invf - b.invf) < 1e-9 &&
      Math.abs(a.lon0 - b.lon0) < 1e-12 &&
      Math.abs(a.lat0 - b.lat0) < 1e-12 &&
      Math.abs(a.k0 - b.k0) < 1e-12 &&
      Math.abs(a.fe - b.fe) < 1e-6 &&
      Math.abs(a.fn - b.fn) < 1e-6
    );
  }

  /** Fungsi (x, y) asal → [lon, lat] derajat. */
  function toGeographicFn(crs) {
    if (crs.kind === "geographic") return (x, y) => [x, y];
    const tm = makeTm(crs.tm);
    return (x, y) => tm.inverse(x, y);
  }

  /** Fungsi (x, y) asal → [E, N] UTM; null bila identik (tanpa transformasi). */
  function toUtmFn(crs, target) {
    const tp = utmParams(target.zone, target.south);
    if (crs.kind === "tm" && sameTm(crs.tm, tp)) return null;
    const out = makeTm(tp);
    if (crs.kind === "geographic") return (x, y) => out.forward(x, y);
    const src = makeTm(crs.tm);
    return (x, y) => {
      const g = src.inverse(x, y);
      return out.forward(g[0], g[1]);
    };
  }

  // ── Membaca record poligon dari .shp ────────────────────────────────

  const POLYGON_TYPES = new Set([5, 15, 25]);

  /** Offset byte tiap record di .shp, diambil dari .shx (urutan = baris .dbf). */
  function recordOffsets(shpBytes, shxBytes) {
    const shxView = new DataView(shxBytes.buffer, shxBytes.byteOffset, shxBytes.byteLength);
    const count = Math.floor((shxBytes.byteLength - 100) / 8);
    const offsets = new Array(count);
    for (let i = 0; i < count; i++) {
      const off = shxView.getInt32(100 + i * 8, false) * 2;
      const len = shxView.getInt32(100 + i * 8 + 4, false) * 2;
      if (off < 100 || off + 8 + len > shpBytes.byteLength) {
        throw new Error(`Indeks .shx rusak pada record #${i + 1}.`);
      }
      offsets[i] = off;
    }
    return offsets;
  }

  /** Luas bertanda (shoelace) ring dari koordinat terproyeksi; positif = berlawanan jarum jam. */
  function ringSignedArea(xs, ys, start, end) {
    const n = end - start;
    if (n < 3) return 0;
    const x0 = xs[start];
    const y0 = ys[start];
    let s = 0;
    for (let i = start; i < end - 1; i++) {
      s += (xs[i] - x0) * (ys[i + 1] - y0) - (xs[i + 1] - x0) * (ys[i] - y0);
    }
    // tutup ring bila titik terakhir ≠ titik pertama
    s += (xs[end - 1] - x0) * (ys[start] - y0) - (xs[start] - x0) * (ys[end - 1] - y0);
    return s / 2;
  }

  function pointInRing(px, py, xs, ys, start, end) {
    let inside = false;
    for (let i = start, j = end - 1; i < end; j = i++) {
      const yi = ys[i], yj = ys[j];
      if (yi > py !== yj > py) {
        const xint = ((xs[j] - xs[i]) * (py - yi)) / (yj - yi) + xs[i];
        if (px < xint) inside = !inside;
      }
    }
    return inside;
  }

  /**
   * Luas poligon (m²) dari ring-ring terproyeksi.
   * Standar ESRI: ring luar searah jarum jam, lubang berlawanan. Bila semua ring
   * searah (penulis non-standar), lubang ditentukan dari kedalaman bersarang.
   */
  function polygonArea(xs, ys, parts, numPoints) {
    const rings = [];
    for (let r = 0; r < parts.length; r++) {
      const start = parts[r];
      const end = r + 1 < parts.length ? parts[r + 1] : numPoints;
      if (end - start < 3) continue;
      rings.push({ start, end, signed: ringSignedArea(xs, ys, start, end) });
    }
    if (rings.length === 0) return 0;
    if (rings.length === 1) return Math.abs(rings[0].signed);

    const cw = rings.filter((r) => r.signed < 0).length;
    if (cw > 0 && cw < rings.length) {
      // orientasi campuran → ikuti aturan ESRI
      let s = 0;
      for (const r of rings) s -= r.signed;
      return Math.abs(s);
    }
    let total = 0;
    for (const r of rings) {
      let depth = 0;
      for (const o of rings) {
        if (o === r) continue;
        if (Math.abs(o.signed) <= Math.abs(r.signed)) continue;
        if (pointInRing(xs[r.start], ys[r.start], xs, ys, o.start, o.end)) depth++;
      }
      total += (depth % 2 === 0 ? 1 : -1) * Math.abs(r.signed);
    }
    return Math.abs(total);
  }

  // ── Inspeksi ────────────────────────────────────────────────────────

  function bboxCenterGeo(crs, bbox) {
    const toGeo = toGeographicFn(crs);
    const pts = [
      [bbox[0], bbox[1]], [bbox[2], bbox[1]], [bbox[0], bbox[3]], [bbox[2], bbox[3]],
      [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2],
    ].map((p) => toGeo(p[0], p[1]));
    const lons = pts.map((p) => p[0]);
    const lats = pts.map((p) => p[1]);
    return {
      center: pts[4],
      geoBbox: [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)],
    };
  }

  function autoTarget(centerLonLat) {
    return { zone: utmZoneOf(centerLonLat[0]), south: centerLonLat[1] < 0 };
  }

  async function inspectLuas(arrayBuffer, JSZipLib) {
    const info = await ShpEngine.inspectShpZip(arrayBuffer, JSZipLib);
    const raw = info._raw;
    if (!info.shpInfo.isPolygon) {
      throw new Error(
        `Tipe geometri layer adalah ${info.shpInfo.shapeTypeName}. Penghitung luas hanya untuk layer Polygon.`
      );
    }
    const offsets = recordOffsets(raw.shpBytes, raw.shxBytes);
    if (offsets.length !== info.numRecords) {
      throw new Error(
        `Jumlah record .shp/.shx (${offsets.length}) tidak sama dengan jumlah baris .dbf (${info.numRecords}). SHP rusak — perbaiki dulu (mis. Repair Geometry / simpan ulang).`
      );
    }
    const crs = parseCrs(raw.prjText, info.shpInfo.bbox);
    if (crs.kind === "geographic" && !info.shpInfo.bboxLooksDegrees) {
      throw new Error(
        `File .prj menyatakan koordinat geografis (${crs.name}) tetapi nilai koordinatnya bukan derajat. Periksa .prj SHP.`
      );
    }
    const hasGeom = info.shpInfo.hasNonZeroBbox && info.shpInfo.nullGeomCount < info.numRecords;
    const geo = hasGeom ? bboxCenterGeo(crs, info.shpInfo.bbox) : null;
    if (geo && (Math.abs(geo.center[1]) > 84 || !Number.isFinite(geo.center[0]))) {
      throw new Error("Lokasi layer di luar jangkauan UTM (lintang > 84°).");
    }
    const auto = geo ? autoTarget(geo.center) : { zone: 49, south: true };
    const existing = raw.dbf.findField(LUAS_FIELD);
    return {
      info,
      crs,
      offsets,
      geoBbox: geo ? geo.geoBbox : null,
      autoTarget: auto,
      zoneSpan: geo ? [utmZoneOf(geo.geoBbox[0]), utmZoneOf(geo.geoBbox[2])] : null,
      existingField: existing ? { name: existing.name, type: existing.type, length: existing.length, decimal: existing.decimal } : null,
      _cache: new Map(),
    };
  }

  // ── Hitung: proyeksikan ke UTM + luas ───────────────────────────────

  function computeLuas(analysis, target) {
    const key = `${target.zone}${target.south ? "S" : "N"}`;
    if (analysis._cache.has(key)) return analysis._cache.get(key);

    const raw = analysis.info._raw;
    const src = raw.shpBytes;
    const shp = new Uint8Array(src.byteLength);
    shp.set(src);
    const view = new DataView(shp.buffer);
    const project = toUtmFn(analysis.crs, target);
    const toGeo = toGeographicFn(analysis.crs);
    const cm = target.zone * 6 - 183;

    const n = analysis.offsets.length;
    const areasM2 = new Array(n);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    let nullCount = 0;
    let zeroCount = 0;
    let outsideZone = 0;
    let totalM2 = 0;
    let minM2 = Infinity, maxM2 = -Infinity;
    let xs = new Float64Array(1024);
    let ys = new Float64Array(1024);

    for (let i = 0; i < n; i++) {
      const off = analysis.offsets[i] + 8; // lewati header record
      const type = view.getInt32(off, true);
      if (type === 0) {
        areasM2[i] = null;
        nullCount++;
        continue;
      }
      if (!POLYGON_TYPES.has(type)) {
        throw new Error(`Record #${i + 1} bertipe ${type}, bukan Polygon.`);
      }
      const numParts = view.getInt32(off + 36, true);
      const numPoints = view.getInt32(off + 40, true);
      const partsAt = off + 44;
      const ptsAt = partsAt + numParts * 4;
      if (numParts < 0 || numPoints < 0 || ptsAt + numPoints * 16 > shp.byteLength) {
        throw new Error(`Geometri record #${i + 1} rusak.`);
      }
      const parts = new Array(numParts);
      for (let p = 0; p < numParts; p++) parts[p] = view.getInt32(partsAt + p * 4, true);
      if (xs.length < numPoints) {
        xs = new Float64Array(numPoints * 2);
        ys = new Float64Array(numPoints * 2);
      }

      let rMinX = Infinity, rMinY = Infinity, rMaxX = -Infinity, rMaxY = -Infinity;
      for (let k = 0; k < numPoints; k++) {
        const pos = ptsAt + k * 16;
        let x = view.getFloat64(pos, true);
        let y = view.getFloat64(pos + 8, true);
        if (project) {
          const r = project(x, y);
          x = r[0];
          y = r[1];
          view.setFloat64(pos, x, true);
          view.setFloat64(pos + 8, y, true);
        }
        xs[k] = x;
        ys[k] = y;
        if (x < rMinX) rMinX = x;
        if (x > rMaxX) rMaxX = x;
        if (y < rMinY) rMinY = y;
        if (y > rMaxY) rMaxY = y;
      }
      if (numPoints > 0) {
        view.setFloat64(off + 4, rMinX, true);
        view.setFloat64(off + 12, rMinY, true);
        view.setFloat64(off + 20, rMaxX, true);
        view.setFloat64(off + 28, rMaxY, true);
        if (rMinX < minX) minX = rMinX;
        if (rMinY < minY) minY = rMinY;
        if (rMaxX > maxX) maxX = rMaxX;
        if (rMaxY > maxY) maxY = rMaxY;
      }

      const a = polygonArea(xs, ys, parts, numPoints);
      areasM2[i] = a;
      if (a === 0) zeroCount++;
      totalM2 += a;
      if (a < minM2) minM2 = a;
      if (a > maxM2) maxM2 = a;
    }

    // Hitung bidang di luar zona dari bbox record asli (sebelum proyeksi).
    {
      const srcView = new DataView(src.buffer, src.byteOffset, src.byteLength);
      for (let i = 0; i < n; i++) {
        if (areasM2[i] == null) continue;
        const off = analysis.offsets[i] + 8;
        const cx = (srcView.getFloat64(off + 4, true) + srcView.getFloat64(off + 20, true)) / 2;
        const cy = (srcView.getFloat64(off + 12, true) + srcView.getFloat64(off + 28, true)) / 2;
        const lon = toGeo(cx, cy)[0];
        if (Math.abs(lon - cm) > 3.0000001) outsideZone++;
      }
    }

    // Header .shp & .shx: bbox XY baru (rentang Z/M tidak berubah)
    const shx = new Uint8Array(raw.shxBytes.byteLength);
    shx.set(raw.shxBytes);
    const shxView = new DataView(shx.buffer);
    if (minX !== Infinity) {
      for (const v of [view, shxView]) {
        v.setFloat64(36, minX, true);
        v.setFloat64(44, minY, true);
        v.setFloat64(52, maxX, true);
        v.setFloat64(60, maxY, true);
      }
    }

    const areasHa = areasM2.map((a) => (a == null ? null : a / 10000));
    const measured = n - nullCount;
    const result = {
      target: { zone: target.zone, south: target.south },
      label: utmLabel(target),
      epsg: utmEpsg(target),
      transformed: Boolean(project),
      shp,
      shx,
      areasHa,
      stats: {
        total: n,
        measured,
        nullCount,
        zeroCount,
        outsideZone,
        totalHa: totalM2 / 10000,
        minHa: measured ? minM2 / 10000 : 0,
        maxHa: measured ? maxM2 / 10000 : 0,
      },
    };
    analysis._cache.clear(); // simpan hanya hasil terakhir (hemat memori)
    analysis._cache.set(key, result);
    return result;
  }

  // ── DBF: tambah / ganti kolom numerik ───────────────────────────────

  function formatHa(v) {
    return v == null ? "" : v.toFixed(LUAS_DECIMAL);
  }

  function writeDbfWithNumber(origBytes, dbf, colName, length, decimal, strValues) {
    const existing = dbf.findField(colName);
    const fields = dbf.fields.map((f) =>
      f === existing
        ? { name: f.name, length, decimal, target: true }
        : { src: f, length: f.length, target: false }
    );
    if (!existing) fields.push({ name: colName, length, decimal, target: true });

    const headerLength = 32 + fields.length * 32 + 1;
    let recordLength = 1;
    for (const f of fields) {
      f.newOffset = recordLength;
      recordLength += f.length;
    }
    if (recordLength > 65535) throw new Error("Baris .dbf terlalu panjang setelah kolom luas ditambahkan.");
    const n = dbf.numRecords;
    const out = new Uint8Array(headerLength + n * recordLength + 1);
    const ov = new DataView(out.buffer);
    out.set(origBytes.subarray(0, 32), 0);
    const now = new Date();
    out[1] = (now.getFullYear() - 1900) & 0xff;
    out[2] = (now.getMonth() + 1) & 0xff;
    out[3] = now.getDate() & 0xff;
    ov.setUint32(4, n, true);
    ov.setUint16(8, headerLength, true);
    ov.setUint16(10, recordLength, true);

    fields.forEach((f, idx) => {
      const pos = 32 + idx * 32;
      if (!f.target) {
        out.set(origBytes.subarray(f.src.descriptorOffset, f.src.descriptorOffset + 32), pos);
      } else {
        const nm = String(f.name).slice(0, 10);
        for (let k = 0; k < nm.length; k++) out[pos + k] = nm.charCodeAt(k) & 0x7f;
        out[pos + 11] = 0x4e; // 'N'
        out[pos + 16] = f.length;
        out[pos + 17] = f.decimal;
      }
    });
    out[headerLength - 1] = 0x0d;

    for (let i = 0; i < n; i++) {
      const src = dbf.headerLength + i * dbf.recordLength;
      const dst = headerLength + i * recordLength;
      out[dst] = src < origBytes.byteLength ? origBytes[src] : 0x20;
      for (const f of fields) {
        const at = dst + f.newOffset;
        if (f.target) {
          const s = strValues[i] || "";
          if (s.length > f.length) throw new Error(`Nilai luas "${s}" melebihi lebar kolom ${colName}.`);
          out.fill(0x20, at, at + f.length - s.length);
          for (let k = 0; k < s.length; k++) out[at + f.length - s.length + k] = s.charCodeAt(k);
        } else {
          const s = src + f.src.offset;
          out.set(origBytes.subarray(s, s + f.src.length), at);
        }
      }
    }
    out[out.length - 1] = 0x1a;
    return out;
  }

  // ── ZIP keluaran ─────────────────────────────────────────────────────

  // Indeks spasial & metadata yang menjadi basi setelah koordinat berubah.
  const DROP_EXT = /\.(sbn|sbx|qix|fbn|fbx|ain|aih|atx|ixs|mxs|shp\.xml|qmd)$/i;

  async function buildLuasZip(analysis, target, options, JSZipLib) {
    const JSZipImpl = JSZipLib || (typeof JSZip !== "undefined" ? JSZip : null);
    if (!JSZipImpl) throw new Error("Library JSZip tidak tersedia.");
    const opts = options || {};
    const res = computeLuas(analysis, target);
    const raw = analysis.info._raw;
    const comp = raw.comp;

    const dbfBytes = writeDbfWithNumber(
      raw.dbfBytes,
      raw.dbf,
      analysis.existingField ? analysis.existingField.name : LUAS_FIELD,
      LUAS_LENGTH,
      LUAS_DECIMAL,
      res.areasHa.map(formatHa)
    );

    const zip = new JSZipImpl();
    const replaced = new Map([
      [comp.shp.path, res.shp],
      [comp.shx.path, res.shx],
      [comp.dbf.path, dbfBytes],
    ]);
    const prjPath = comp.prj ? comp.prj.path : `${comp.stem}.prj`;
    const dropped = [];
    for (const e of comp.entries) {
      if (replaced.has(e.path)) zip.file(e.path, replaced.get(e.path));
      else if (e.path === prjPath) continue;
      else if (e.path.toLowerCase().startsWith(comp.stem.toLowerCase() + ".") && DROP_EXT.test(e.path)) {
        dropped.push(e.path.split("/").pop());
      } else zip.file(e.path, await e.entry.async("uint8array"));
    }
    zip.file(prjPath, utmPrj(target));
    if (!comp.cpg) zip.file(`${comp.stem}.cpg`, "UTF-8");

    const data = await zip.generateAsync({
      type: opts.outputType || "uint8array",
      compression: "DEFLATE",
      compressionOptions: { level: 6 },
    });
    const suffix = `${target.zone}${target.south ? "s" : "n"}`;
    return {
      fileName: `${analysis.info.layerName}_luas_utm${suffix}.zip`,
      data,
      size: data.size !== undefined ? data.size : data.byteLength,
      fieldName: analysis.existingField ? analysis.existingField.name : LUAS_FIELD,
      dropped,
      result: res,
    };
  }

  // ── Perbandingan dengan luas tertulis ───────────────────────────────

  /** Kolom identitas yang ikut ke laporan bila ada (urutan tampil). */
  const REPORT_COLUMNS = ["id_bidang", "id", "nib", "tipehak", "penggunaan", "wadmkk", "wadmkc", "wadmkd"];

  /** Kolom kandidat luas tertulis: nama mengandung "luas", selain kolom hasil. LUASTERTUL diutamakan. */
  function listLuasFields(analysis) {
    const out = analysis.info._raw.dbf.fields
      .filter((f) => /luas/i.test(f.name) && f.nameLower !== LUAS_FIELD.toLowerCase())
      .filter((f) => "NFCI".includes(f.type))
      .map((f) => f.name);
    out.sort((a, b) => (b.toLowerCase() === "luastertul") - (a.toLowerCase() === "luastertul"));
    return out;
  }

  function parseNumber(str) {
    let t = String(str == null ? "" : str).trim();
    if (!t) return null;
    if (t.includes(",") && !t.includes(".")) t = t.replace(",", ".");
    else t = t.replace(/,/g, "");
    const v = Number(t);
    return Number.isFinite(v) ? v : null;
  }

  /** Nilai mentah kolom luas tertulis per baris (angka atau null). */
  function readLuasTertulis(analysis, fieldName) {
    const dbf = analysis.info._raw.dbf;
    const f = fieldName ? dbf.findField(fieldName) : null;
    if (!f) return null;
    return dbf.readColumnValues(f).map(parseNumber);
  }

  /** Menebak satuan luas tertulis dari median rasio terhadap luas aktual (Ha). */
  function guessUnit(raw, areasHa) {
    const ratios = [];
    for (let i = 0; i < raw.length; i++) {
      const t = raw[i];
      const a = areasHa[i];
      if (t > 0 && a > 0) ratios.push(t / a);
    }
    if (!ratios.length) return "m2";
    ratios.sort((x, y) => x - y);
    const lg = Math.log10(ratios[ratios.length >> 1]);
    return Math.abs(lg - 4) < Math.abs(lg) ? "m2" : "ha";
  }

  /**
   * Membandingkan luas tertulis dengan LUASAKTUAL.
   * opts: { field, unit: "m2"|"ha", threshold (persen, mis. 5) }
   * Selisih = aktual − tertulis; persen terhadap luas tertulis.
   */
  function compareLuas(analysis, res, opts) {
    const o = opts || {};
    const raw = o.field ? readLuasTertulis(analysis, o.field) : null;
    const factor = o.unit === "ha" ? 1 : 1 / 10000;
    const thr = Number.isFinite(o.threshold) ? Math.abs(o.threshold) : 5;
    const n = res.areasHa.length;
    const rows = new Array(n);
    const t = {
      count: n,
      tertulisHa: 0,
      aktualHa: 0,
      withBoth: 0,
      withBothTertulisHa: 0,
      withBothAktualHa: 0,
      missingTertulis: 0,
      missingTertulisAktualHa: 0,
      nullGeom: 0,
      nullGeomTertulisHa: 0,
      over: 0,
      overTertulisHa: 0,
      overAktualHa: 0,
    };
    for (let i = 0; i < n; i++) {
      const aktual = res.areasHa[i];
      const tRaw = raw ? raw[i] : null;
      const tertulis = tRaw == null ? null : tRaw * factor;
      let selisih = null;
      let pct = null;
      let status = "ok";
      if (aktual == null) {
        status = "nogeom";
        t.nullGeom++;
        if (tertulis != null) t.nullGeomTertulisHa += tertulis;
      } else if (tertulis == null || tertulis === 0) {
        status = "notertulis";
        t.missingTertulis++;
        t.missingTertulisAktualHa += aktual;
      } else {
        selisih = aktual - tertulis;
        pct = (selisih / tertulis) * 100;
        t.withBoth++;
        t.withBothTertulisHa += tertulis;
        t.withBothAktualHa += aktual;
        if (Math.abs(pct) > thr) {
          status = "over";
          t.over++;
          t.overTertulisHa += tertulis;
          t.overAktualHa += aktual;
        }
      }
      if (tertulis != null) t.tertulisHa += tertulis;
      if (aktual != null) t.aktualHa += aktual;
      rows[i] = { i, tertulisRaw: tRaw, tertulis, aktual, selisih, pct, status };
    }
    t.selisihHa = t.aktualHa - t.tertulisHa;
    t.selisihPct = t.tertulisHa ? (t.selisihHa / t.tertulisHa) * 100 : null;
    t.withBothSelisihHa = t.withBothAktualHa - t.withBothTertulisHa;
    t.withBothSelisihPct = t.withBothTertulisHa ? (t.withBothSelisihHa / t.withBothTertulisHa) * 100 : null;
    return { field: raw ? o.field : null, unit: o.unit === "ha" ? "ha" : "m2", threshold: thr, rows, totals: t };
  }

  const STATUS_TEXT = {
    ok: "",
    over: "Selisih melebihi ambang",
    notertulis: "Tanpa luas tertulis",
    nogeom: "Tanpa geometri",
  };

  /** Laporan .xlsx: sheet Ringkasan + Rincian. */
  async function buildLuasReport(analysis, target, opts, JSZipLib) {
    const JSZipImpl = JSZipLib || (typeof JSZip !== "undefined" ? JSZip : null);
    if (!JSZipImpl) throw new Error("Library JSZip tidak tersedia.");
    if (!XlsxWriter) throw new Error("Penulis XLSX tidak tersedia.");
    const o = opts || {};
    const res = computeLuas(analysis, target);
    const cmp = compareLuas(analysis, res, o);
    const T = cmp.totals;
    const dbf = analysis.info._raw.dbf;
    const idCols = REPORT_COLUMNS.map((c) => dbf.findField(c)).filter(Boolean);
    const unitLabel = cmp.unit === "ha" ? "Ha" : "m²";
    const frac = (p) => (p == null ? null : p / 100);
    const now = o.now || new Date();
    const pad = (x) => String(x).padStart(2, "0");
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;

    const H = (v) => ({ v, s: "head" });
    const B = (v) => ({ v, s: "bold" });
    const ha = (v, bold) => ({ v, s: bold ? "haBold" : "ha" });
    const pc = (v, bold) => ({ v: frac(v), s: bold ? "pctBold" : "pct" });
    const int = (v) => ({ v, s: "int" });

    const ringkasan = [
      [{ v: "Laporan Luas Bidang", s: "title" }],
      [],
      [B("File"), o.fileName || `${analysis.info.layerName}.zip`],
      [B("Layer"), analysis.info.layerName],
      [B("Jumlah bidang"), int(T.count)],
      [B("CRS asal"), analysis.crs.name],
      [B("Proyeksi hitung"), `${res.label} (EPSG:${res.epsg})`],
      [B("Kolom luas aktual"), `${analysis.existingField ? analysis.existingField.name : LUAS_FIELD} (Ha)`],
      [B("Kolom luas tertulis"), cmp.field ? `${cmp.field} (${unitLabel})` : "— (tidak ada pembanding)"],
      [B("Ambang selisih"), { v: cmp.threshold / 100, s: "pct" }],
      [B("Rumus selisih"), "Luas aktual − luas tertulis; persen terhadap luas tertulis"],
      [B("Dibuat"), stamp],
      [],
      [H("Kelompok"), H("Jumlah bidang"), H("Luas tertulis (Ha)"), H("Luas aktual (Ha)"), H("Selisih (Ha)"), H("Selisih (%)")],
      [B("Semua bidang"), int(T.count), ha(T.tertulisHa, true), ha(T.aktualHa, true), ha(T.selisihHa, true), pc(T.selisihPct, true)],
      ["Punya luas tertulis & geometri", int(T.withBoth), ha(T.withBothTertulisHa), ha(T.withBothAktualHa), ha(T.withBothSelisihHa), pc(T.withBothSelisihPct)],
      [
        `Selisih melebihi ±${cmp.threshold}%`,
        int(T.over),
        ha(T.overTertulisHa),
        ha(T.overAktualHa),
        ha(T.overAktualHa - T.overTertulisHa),
        pc(T.overTertulisHa ? ((T.overAktualHa - T.overTertulisHa) / T.overTertulisHa) * 100 : null),
      ],
      ["Tanpa luas tertulis", int(T.missingTertulis), null, ha(T.missingTertulisAktualHa), null, null],
      ["Tanpa geometri", int(T.nullGeom), ha(T.nullGeomTertulisHa), null, null, null],
    ];

    const head = [
      H("No"),
      ...idCols.map((f) => H(f.name)),
      ...(cmp.field ? [H(`${cmp.field} (${unitLabel})`), H("Luas tertulis (Ha)")] : []),
      H("Luas aktual (Ha)"),
      ...(cmp.field ? [H("Selisih (Ha)"), H("Selisih (%)")] : []),
      H("Keterangan"),
    ];
    const rincian = [head];
    for (const r of cmp.rows) {
      const warn = r.status === "over";
      rincian.push([
        int(r.i + 1),
        ...idCols.map((f) => dbf.readFieldValue(r.i, f)),
        ...(cmp.field
          ? [{ v: r.tertulisRaw, s: cmp.unit === "ha" ? "ha" : "int" }, ha(r.tertulis)]
          : []),
        ha(r.aktual),
        ...(cmp.field
          ? [{ v: r.selisih, s: warn ? "haWarn" : "ha" }, { v: frac(r.pct), s: warn ? "warn" : "pct" }]
          : []),
        STATUS_TEXT[r.status],
      ]);
    }
    const lastCol = XlsxWriter.colName(head.length - 1);

    const data = await XlsxWriter.buildXlsx(
      [
        {
          name: "Ringkasan",
          columns: [{ width: 32 }, { width: 46 }, { width: 20 }, { width: 20 }, { width: 18 }, { width: 14 }],
          rows: ringkasan,
        },
        {
          name: "Rincian",
          freezeRows: 1,
          autoFilter: `A1:${lastCol}${rincian.length}`,
          columns: head.map((h, i) => ({
            width: i === 0 ? 7 : i <= idCols.length ? Math.min(34, Math.max(12, String(h.v).length + 4)) : 19,
          })),
          rows: rincian,
        },
      ],
      JSZipImpl,
      o.outputType
    );
    const suffix = `${target.zone}${target.south ? "s" : "n"}`;
    return {
      fileName: `${analysis.info.layerName}_laporan_luas_utm${suffix}.xlsx`,
      data,
      size: data.size !== undefined ? data.size : data.byteLength,
      comparison: cmp,
    };
  }

  return {
    LUAS_FIELD,
    LUAS_LENGTH,
    LUAS_DECIMAL,
    makeTm,
    utmZoneOf,
    utmParams,
    utmPrj,
    utmLabel,
    utmEpsg,
    parseCrs,
    polygonArea,
    inspectLuas,
    computeLuas,
    buildLuasZip,
    REPORT_COLUMNS,
    listLuasFields,
    readLuasTertulis,
    guessUnit,
    compareLuas,
    buildLuasReport,
    writeDbfWithNumber,
    formatHa,
  };
});
