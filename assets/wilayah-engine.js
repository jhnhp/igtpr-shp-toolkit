(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./wilayah-ref.js"), require("./shp-engine.js"));
  } else {
    root.WilayahEngine = factory(root.WilayahRef, root.KonversiBidangEngine);
  }
})(typeof self !== "undefined" ? self : this, function (REF, ShpEngine) {
  "use strict";

  // Ambang kemiripan (0..1) untuk saran otomatis.
  const FUZZY_MIN = 0.8;
  const FUZZY_MIN_LINTAS_PROVINSI = 0.88;

  // ── Normalisasi ────────────────────────────────────────────

  function fold(s) {
    return String(s == null ? "" : s)
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[`'’‘]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  /** Kunci pembanding: huruf kecil, "Kep." → "kepulauan", tanpa spasi & tanda baca. */
  function keyOf(s) {
    return fold(s)
      .replace(/\bkep\b\.?/g, "kepulauan")
      .replace(/\bsumatra\b/g, "sumatera")
      .replace(/[^a-z0-9]/g, "");
  }

  /**
   * Pisahkan awalan administratif.
   * type: "kab" | "kota" | null; adm: true bila ada "Adm./Administrasi".
   */
  function parseKabKota(raw) {
    let s = fold(raw).replace(/\.(?=\S)/g, ". ");
    let type = null;
    let adm = false;
    let prefix = "";
    let m;
    if ((m = s.match(/^(kabupaten|kab\.|kab)\s+((administrasi|adm\.?)\s+)?/))) {
      type = "kab";
      adm = Boolean(m[2]);
    } else if ((m = s.match(/^(kota\s*madya|kodya|kotamadya)\s+/))) {
      type = "kota";
    } else if ((m = s.match(/^kota\s+((administrasi|adm\.?)\s+)?/))) {
      type = "kota";
      adm = Boolean(m[1]);
    } else if ((m = s.match(/^(administrasi|adm\.?)\s+/))) {
      type = "kab";
      adm = true;
    }
    if (m) {
      prefix = m[0];
      s = s.slice(m[0].length);
    }
    return { type, adm, prefix: prefix.trim(), base: keyOf(s), full: keyOf(raw) };
  }

  function stripProvPrefix(raw) {
    return fold(raw).replace(/^(provinsi|propinsi|prov\.?|prop\.?)\s+/, "");
  }

  // ── Indeks acuan ───────────────────────────────────────────

  const PROV_ALIAS = {
    dki: "31", jakarta: "31", dkijakarta: "31", daerahkhususibukotajakarta: "31",
    daerahkhususjakarta: "31", dkj: "31",
    diy: "34", yogyakarta: "34", diyogyakarta: "34", jogja: "34", jogjakarta: "34",
    daerahistimewayogyakarta: "34", yogya: "34",
    nad: "11", nanggroeacehdarussalam: "11", acehdarussalam: "11",
    babel: "19", bangkabelitung: "19",
    kepri: "21",
    ntb: "52", ntt: "53",
    sumut: "12", sumbar: "13", sumsel: "16",
    jabar: "32", jateng: "33", jatim: "35",
    kalbar: "61", kalteng: "62", kalsel: "63", kaltim: "64", kaltara: "65",
    sulut: "71", sulteng: "72", sulsel: "73", sultra: "74", sulbar: "76",
    malut: "82", pabar: "92", pbd: "96",
  };

  // Nama lama / populer kab/kota → kode acuan.
  const KAB_ALIAS = {
    tobasamosir: "12.12",
    malukutenggarabarat: "81.03",
    sitaro: "71.09",
    pangkep: "73.10",
    tidore: "82.72",
  };

  const provinsi = REF.provinsi.map(([kode, nama]) => ({ kode, nama, key: keyOf(nama) }));
  const provByKode = new Map(provinsi.map((p) => [p.kode, p]));
  const provByKey = new Map(provinsi.map((p) => [p.key, p]));

  const kabkota = REF.kabkota.map(([kode, kodeProv, nama]) => {
    const p = parseKabKota(nama);
    return {
      kode,
      kodeProv,
      nama,
      provinsi: provByKode.get(kodeProv).nama,
      type: p.type === "kota" ? "kota" : "kab",
      adm: p.adm,
      base: p.base,
      full: p.full,
    };
  });
  const kabByKode = new Map(kabkota.map((k) => [k.kode, k]));
  for (const kode of Object.values(KAB_ALIAS)) {
    if (!kabByKode.has(kode)) throw new Error(`KAB_ALIAS menunjuk kode tak dikenal: ${kode}`);
  }

  // ── Di Luar Garis Pantai (bidang di laut/perairan) ─────────

  const LGP_KODE = "00.00";
  const lgpKab = kabByKode.get(LGP_KODE) || null;
  const lgpProv = lgpKab ? provByKode.get(lgpKab.kodeProv) : null;
  const LAUT_RE =
    /\b(laut|lautan|perairan|pantai|samudra|samudera|selat|offshore|sea|ocean|zee|zona ekonomi eksklusif|landas kontinen)\b/;
  // Nama wilayah darat yang memuat kata laut (Tanah Laut, Banggai Laut) bukan perairan.
  const kabBerkataLaut = kabkota.filter((k) => k !== lgpKab && LAUT_RE.test(fold(k.nama)));

  /** Nilai WADMPR/WADMKK yang menunjukkan laut/pantai/perairan. */
  function isLaut(raw) {
    const f = fold(raw);
    if (!f || !LAUT_RE.test(f)) return false;
    const key = keyOf(f);
    return !kabBerkataLaut.some((k) => key.includes(k.base));
  }

  // ── Kemiripan ──────────────────────────────────────────────

  function levenshtein(a, b) {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;
    let prev = new Array(b.length + 1);
    let cur = new Array(b.length + 1);
    for (let j = 0; j <= b.length; j++) prev[j] = j;
    for (let i = 1; i <= a.length; i++) {
      cur[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      }
      [prev, cur] = [cur, prev];
    }
    return prev[b.length];
  }

  function similarity(a, b) {
    if (!a || !b) return 0;
    return 1 - levenshtein(a, b) / Math.max(a.length, b.length);
  }

  function writingReason(asal, nama) {
    return fold(asal) === fold(nama)
      ? "Perbaiki huruf besar/kecil"
      : "Perbaiki penulisan (spasi/ejaan/tanda baca)";
  }

  // ── Pencocokan provinsi ────────────────────────────────────

  /**
   * status: ok | fix | fuzzy | unknown | empty
   */
  function matchProvinsi(raw) {
    const asal = String(raw == null ? "" : raw).trim();
    if (!asal) return { status: "empty", asal, ref: null, alasan: ["WADMPR kosong"] };

    const stripped = stripProvPrefix(asal);
    const hadPrefix = stripped !== fold(asal);
    const key = keyOf(stripped);
    let ref = provByKey.get(key) || null;
    let viaAlias = false;
    if (!ref && PROV_ALIAS[key]) {
      ref = provByKode.get(PROV_ALIAS[key]);
      viaAlias = true;
    }

    if (ref) {
      if (asal === ref.nama) return { status: "ok", asal, ref, alasan: [] };
      const alasan = [];
      if (hadPrefix) alasan.push("Hapus awalan “Provinsi”");
      if (viaAlias) alasan.push(`Singkatan/nama lain → “${ref.nama}”`);
      if (!alasan.length) alasan.push(writingReason(stripped, ref.nama));
      return { status: "fix", asal, ref, alasan };
    }

    const ranked = provinsi
      .map((p) => ({ p, score: similarity(key, p.key) }))
      .sort((a, b) => b.score - a.score);
    const best = ranked[0];
    if (best && best.score >= FUZZY_MIN) {
      return {
        status: "fuzzy",
        asal,
        ref: best.p,
        score: best.score,
        alasan: [`Mirip “${best.p.nama}” (${Math.round(best.score * 100)}%)`],
      };
    }
    return {
      status: "unknown",
      asal,
      ref: null,
      kandidat: ranked.slice(0, 3).map((r) => ({ nama: r.p.nama, score: r.score })),
      alasan: ["Provinsi tidak dikenali"],
    };
  }

  // ── Pencocokan kabupaten/kota ──────────────────────────────

  function pickByType(list, parsed) {
    if (!list.length) return null;
    if (parsed.type) {
      const same = list.find((k) => k.type === parsed.type);
      if (same) return { ref: same, typeMismatch: false };
      return { ref: list[0], typeMismatch: true };
    }
    // Tanpa awalan: konvensi tabel → nama polos = Kabupaten.
    return { ref: list.find((k) => k.type === "kab") || list[0], typeMismatch: false };
  }

  function exactLookup(parsed, scope) {
    let hit = pickByType(scope.filter((k) => k.base === parsed.base), parsed);
    if (hit) return hit;
    hit = pickByType(scope.filter((k) => k.full === parsed.full), { type: null });
    if (hit) return hit;
    hit = pickByType(scope.filter((k) => k.base === "kepulauan" + parsed.base), parsed);
    if (hit) return hit;
    const aliasKode = KAB_ALIAS[parsed.base] || KAB_ALIAS[parsed.full];
    if (aliasKode) {
      const k = kabByKode.get(aliasKode);
      if (scope.includes(k)) return { ref: k, typeMismatch: false, viaAlias: true };
    }
    return null;
  }

  function fuzzyLookup(parsed, scope) {
    const ranked = scope
      .map((k) => {
        let score = Math.max(similarity(parsed.base, k.base), similarity(parsed.full, k.full));
        if (parsed.type && parsed.type !== k.type) score -= 0.05;
        return { k, score };
      })
      .sort((a, b) => b.score - a.score);
    return ranked;
  }

  function explainKab(asal, parsed, ref, extra) {
    const alasan = [];
    if (parsed.type === "kab" && ref.type === "kab" && !ref.adm) {
      alasan.push("Hapus awalan “Kabupaten”");
    }
    if (ref.type === "kota" && ref.adm) {
      if (!/^kota adm\. /i.test(asal)) alasan.push("Gunakan awalan “Kota Adm.”");
    } else if (ref.type === "kota" && !parsed.type) {
      alasan.push("Kota wajib diawali “Kota”");
    }
    if (ref.type === "kab" && ref.adm) alasan.push(`Tulis sesuai tabel: “${ref.nama}”`);
    if (/\bKep\. /.test(ref.nama) && /kepulauan/i.test(asal)) alasan.push("Singkat “Kepulauan” → “Kep.”");
    if (extra) alasan.push(...extra);
    if (!alasan.length) alasan.push(writingReason(asal, ref.nama));
    return alasan;
  }

  /** Kab/kota bernama sama (setelah normalisasi) di provinsi lain. */
  function kembarLain(ref, parsed) {
    return kabkota.filter(
      (k) =>
        k.kodeProv !== ref.kodeProv &&
        (k.base === ref.base || k.base === parsed.base || k.full === parsed.full)
    );
  }

  function catatanKembar(kembar) {
    return "Nama serupa juga ada: " + kembar.map((k) => `“${k.nama}” (${k.provinsi})`).join(", ");
  }

  /**
   * Cocokkan WADMKK, dibatasi provinsi hasil matchProvinsi bila ada.
   * Mengembalikan juga `provinsiDariKab` bila kab/kota hanya ditemukan di provinsi lain.
   */
  function matchKabKota(raw, provRef) {
    const asal = String(raw == null ? "" : raw).trim();
    if (!asal) return { status: "empty", asal, ref: null, alasan: ["WADMKK kosong"] };

    const parsed = parseKabKota(asal);
    const scopeProv = provRef ? kabkota.filter((k) => k.kodeProv === provRef.kode) : kabkota;

    // 1. Cocok persis (setelah normalisasi) di dalam provinsi.
    let hit = exactLookup(parsed, scopeProv);
    if (hit) {
      const ref = hit.ref;
      // Tanpa provinsi, nama yang juga ada di provinsi lain tidak bisa dipastikan.
      const kembar = provRef ? [] : kembarLain(ref, parsed);
      if (kembar.length) {
        return {
          status: "fuzzy",
          asal,
          ref,
          kembar,
          alasan: [
            ...explainKab(asal, parsed, ref).filter((a) => !a.startsWith("Perbaiki")),
            catatanKembar(kembar) + " — pastikan WADMPR",
          ],
        };
      }
      if (asal === ref.nama) return { status: "ok", asal, ref, alasan: [] };
      const extra = [];
      // Nama yang sama juga ada di provinsi lain (mis. Banjar Kalsel vs Kota Banjar Jabar).
      const kembarProv = provRef ? kembarLain(ref, parsed) : [];
      if (hit.viaAlias) extra.push(`Nama lama/singkatan → “${ref.nama}”`);
      if (hit.typeMismatch) {
        extra.push(
          parsed.type === "kota"
            ? `Tidak ada Kota ${ref.nama} di tabel; yang ada Kabupaten`
            : `Tidak ada Kabupaten dengan nama ini; yang ada “${ref.nama}”`
        );
      }
      if (kembarProv.length) extra.push(catatanKembar(kembarProv) + " — pastikan bukan itu maksudnya");
      return {
        status: hit.typeMismatch ? "fuzzy" : "fix",
        asal,
        ref,
        alasan: explainKab(asal, parsed, ref, extra),
      };
    }

    // 2. Cocok persis di provinsi lain (WADMPR salah / pemekaran).
    if (provRef) {
      const elsewhere = exactLookup(parsed, kabkota);
      if (elsewhere) {
        const ref = elsewhere.ref;
        const kembar = kembarLain(ref, parsed);
        const extra = [`Tidak ada di provinsi “${provRef.nama}”`];
        if (kembar.length) extra.push(catatanKembar(kembar));
        return {
          status: "fuzzy",
          asal,
          ref,
          kembar,
          provinsiDariKab: provByKode.get(ref.kodeProv),
          alasan: explainKab(asal, parsed, ref, extra).filter((a) => !a.startsWith("Perbaiki")),
        };
      }
    }

    // 3. Kemiripan di dalam provinsi, lalu lintas provinsi dengan ambang lebih ketat.
    const ranked = fuzzyLookup(parsed, scopeProv);
    const best = ranked[0];
    if (best && best.score >= (provRef ? FUZZY_MIN : FUZZY_MIN_LINTAS_PROVINSI)) {
      return {
        status: "fuzzy",
        asal,
        ref: best.k,
        score: best.score,
        provinsiDariKab: provRef ? null : provByKode.get(best.k.kodeProv),
        alasan: [`Mirip “${best.k.nama}” (${Math.round(best.score * 100)}%)`],
      };
    }
    if (provRef) {
      const all = fuzzyLookup(parsed, kabkota);
      if (all[0] && all[0].score >= FUZZY_MIN_LINTAS_PROVINSI) {
        const ref = all[0].k;
        return {
          status: "fuzzy",
          asal,
          ref,
          score: all[0].score,
          provinsiDariKab: provByKode.get(ref.kodeProv),
          alasan: [
            `Mirip “${ref.nama}” (${Math.round(all[0].score * 100)}%) di provinsi “${ref.provinsi}”`,
          ],
        };
      }
    }

    return {
      status: "unknown",
      asal,
      ref: null,
      kandidat: (provRef ? [...ranked.slice(0, 3), ...fuzzyLookup(parsed, kabkota).slice(0, 3)] : ranked.slice(0, 3))
        .filter((r, i, arr) => arr.findIndex((x) => x.k === r.k) === i)
        .sort((a, b) => b.score - a.score)
        .slice(0, 3)
        .map((r) => ({
          kode: r.k.kode,
          nama: provRef && r.k.kodeProv !== provRef.kode ? `${r.k.nama} [${r.k.provinsi}]` : r.k.nama,
          score: r.score,
        })),
      alasan: ["Kabupaten/kota tidak dikenali di tabel acuan"],
    };
  }

  // ── Pencarian daftar acuan ─────────────────────────────────

  function findProvinsi(q) {
    const key = keyOf(stripProvPrefix(q));
    if (!key) return null;
    return provByKey.get(key) || (PROV_ALIAS[key] ? provByKode.get(PROV_ALIAS[key]) : null);
  }

  const JENIS_KATA = { kota: "kota", kab: "kab", "kab.": "kab", kabupaten: "kab" };

  /**
   * Cari kabupaten/kota di tabel acuan.
   * opts: { kodeProv, jenis: "kab" | "kota" }
   * Mengembalikan { items: [{ ref, score }], saran, jenis }.
   * `saran` = hasil pencocokan teks query (penulisan yang benar), bila ada.
   */
  function searchKabKota(query, opts) {
    const o = opts || {};
    const q = String(query == null ? "" : query).trim();
    let jenis = o.jenis || null;
    const qFold = fold(q);
    let text = q;
    if (JENIS_KATA[qFold]) {
      jenis = jenis || JENIS_KATA[qFold];
      text = "";
    }

    let scope = kabkota;
    if (o.kodeProv) scope = scope.filter((k) => k.kodeProv === o.kodeProv);
    if (jenis) scope = scope.filter((k) => k.type === jenis);

    if (!text) {
      return { items: scope.map((ref) => ({ ref, score: 1 })), saran: null, jenis };
    }

    const parsed = parseKabKota(text);
    const qKey = keyOf(text);
    const provHit = findProvinsi(text);
    const items = [];
    for (const k of scope) {
      let score = 0;
      if (parsed.base && k.base.includes(parsed.base)) {
        score = k.base === parsed.base ? 1 : k.base.startsWith(parsed.base) ? 0.9 : 0.8;
        if (parsed.type && parsed.type !== k.type) score -= 0.15;
      } else if (qKey && k.full.includes(qKey)) {
        score = 0.8;
      } else if (provHit && k.kodeProv === provHit.kode) {
        score = 0.7;
      } else if (qKey.length >= 3 && keyOf(k.provinsi).includes(qKey)) {
        score = 0.6;
      }
      if (score > 0) items.push({ ref: k, score });
    }

    // Toleransi salah ketik bila tidak ada yang cocok sebagian.
    if (!items.length && qKey.length >= 3) {
      for (const k of scope) {
        const sim = Math.max(similarity(parsed.base, k.base), similarity(qKey, k.full));
        if (sim >= 0.7) items.push({ ref: k, score: sim * 0.7, mirip: sim });
      }
    }
    items.sort((a, b) => b.score - a.score || a.ref.kode.localeCompare(b.ref.kode));

    let saran = null;
    if (provHit) {
      const m = matchProvinsi(text);
      saran = { jenis: "provinsi", status: m.status, nama: provHit.nama, alasan: m.alasan, asal: q };
    } else {
      const m = matchKabKota(text, null);
      if (m.ref && m.status !== "unknown") {
        saran = {
          jenis: "kabkota",
          status: m.status,
          nama: m.ref.nama,
          provinsi: m.ref.provinsi,
          kode: m.ref.kode,
          alasan: m.alasan,
          asal: q,
        };
      }
    }
    return { items, saran, jenis };
  }

  /** Daftar provinsi + jumlah kab/kota, disaring dengan query (nama/singkatan). */
  function searchProvinsi(query) {
    const q = String(query == null ? "" : query).trim();
    const key = keyOf(stripProvPrefix(q));
    const alias = findProvinsi(q);
    return provinsi
      .filter((p) => !key || p.key.includes(key) || (alias && alias.kode === p.kode))
      .map((p) => {
        const anggota = kabkota.filter((k) => k.kodeProv === p.kode);
        return {
          ref: p,
          kab: anggota.filter((k) => k.type === "kab").length,
          kota: anggota.filter((k) => k.type === "kota").length,
        };
      });
  }

  const STATUS_RANK = { ok: 0, fix: 1, fuzzy: 2, empty: 3, unknown: 4 };

  /**
   * WADMPR atau WADMKK berupa laut/pantai/perairan → “Di Luar Garis Pantai”.
   * Bila kolom lainnya justru wilayah darat yang dikenali, saran tetap ke
   * “Di Luar Garis Pantai” tetapi berstatus Periksa.
   */
  function matchLaut(rawPr, rawKk, prLaut, kkLaut) {
    const nama = lgpKab.nama;
    const asalPr = String(rawPr == null ? "" : rawPr).trim();
    const asalKk = String(rawKk == null ? "" : rawKk).trim();
    const keLgp = (asal) => `“${asal}” berupa laut/perairan → “${nama}”`;

    let prStatus, prAlasan;
    if (asalPr === lgpProv.nama) [prStatus, prAlasan] = ["ok", []];
    else if (prLaut) [prStatus, prAlasan] = ["fix", [keLgp(asalPr)]];
    else if (!asalPr) [prStatus, prAlasan] = ["fix", [`Diisi dari WADMKK “${asalKk}” (laut/perairan)`]];
    else {
      const m = matchProvinsi(asalPr);
      prStatus = m.ref ? "fuzzy" : "fix";
      prAlasan = [
        m.ref
          ? `WADMKK “${asalKk}” berupa laut/perairan, tetapi “${m.ref.nama}” provinsi darat — pastikan bidang memang di laut`
          : `Disesuaikan dengan WADMKK “${asalKk}” (laut/perairan)`,
      ];
    }

    let kkStatus, kkAlasan;
    if (asalKk === nama) [kkStatus, kkAlasan] = ["ok", []];
    else if (kkLaut) [kkStatus, kkAlasan] = ["fix", [keLgp(asalKk)]];
    else if (!asalKk) [kkStatus, kkAlasan] = ["fix", [`Diisi dari WADMPR “${asalPr}” (laut/perairan)`]];
    else {
      const m = matchKabKota(asalKk, null);
      const darat = m.ref && m.status !== "unknown" && m.ref !== lgpKab;
      kkStatus = darat ? "fuzzy" : "fix";
      kkAlasan = [
        darat
          ? `WADMPR “${asalPr}” berupa laut/perairan, tetapi “${m.ref.nama}” (${m.ref.provinsi}) wilayah darat — pilih lewat Ubah bila bidang memang di darat`
          : `Disesuaikan dengan WADMPR “${asalPr}” (laut/perairan)`,
      ];
    }

    const status = STATUS_RANK[kkStatus] > STATUS_RANK[prStatus] ? kkStatus : prStatus;
    return {
      status,
      provinsiTidakCocok: false,
      luarGarisPantai: true,
      wadmpr: { status: prStatus, asal: asalPr, ref: lgpProv, alasan: prAlasan },
      wadmkk: { status: kkStatus, asal: asalKk, ref: lgpKab, alasan: kkAlasan },
      saran: { kode: lgpKab.kode, wadmpr: lgpProv.nama, wadmkk: nama },
      saranProvinsiSaja: null,
    };
  }

  /** Cocokkan satu pasangan (WADMPR, WADMKK). */
  function matchPair(rawPr, rawKk) {
    if (lgpKab) {
      const prLaut = isLaut(rawPr);
      const kkLaut = isLaut(rawKk);
      if (prLaut || kkLaut) return matchLaut(rawPr, rawKk, prLaut, kkLaut);
    }
    const pr = matchProvinsi(rawPr);
    const kk = matchKabKota(rawKk, pr.ref);

    // Kab/kota memastikan provinsi bila WADMPR kosong/tak dikenal/berbeda.
    let provFinal = pr.ref;
    let prOut = pr;
    // WADMPR terisi & dikenali, tetapi kab/kota-nya milik provinsi lain.
    const provinsiTidakCocok = Boolean(pr.ref && kk.ref && pr.ref.kode !== kk.ref.kodeProv);
    if (kk.ref && (!pr.ref || pr.ref.kode !== kk.ref.kodeProv)) {
      provFinal = provByKode.get(kk.ref.kodeProv);
      prOut = {
        ...pr,
        status: "fuzzy",
        ref: provFinal,
        alasan: [
          pr.status === "empty"
            ? `Diisi dari kab/kota “${kk.ref.nama}”`
            : provinsiTidakCocok
              ? `“${kk.ref.nama}” bukan bagian dari “${pr.ref.nama}” → “${provFinal.nama}”`
              : `Disesuaikan dengan kab/kota “${kk.ref.nama}”`,
        ],
      };
    }

    const status = [prOut.status, kk.status].reduce((a, b) =>
      STATUS_RANK[b] > STATUS_RANK[a] ? b : a
    );
    return {
      status,
      provinsiTidakCocok,
      wadmpr: prOut,
      wadmkk: kk,
      saran: kk.ref
        ? { kode: kk.ref.kode, wadmpr: provFinal.nama, wadmkk: kk.ref.nama }
        : null,
      saranProvinsiSaja: !kk.ref && provFinal ? provFinal.nama : null,
    };
  }

  // ── Analisis SHP ───────────────────────────────────────────

  async function inspectWilayah(arrayBuffer, JSZipLib) {
    const info = await ShpEngine.inspectShpZip(arrayBuffer, JSZipLib);
    const dbf = info._raw.dbf;
    const fPr = dbf.findField("wadmpr");
    const fKk = dbf.findField("wadmkk");
    if (!fPr && !fKk) {
      throw new Error("Kolom WADMPR dan WADMKK tidak ditemukan di tabel atribut (.dbf).");
    }

    const prVals = fPr ? dbf.readColumnValues(fPr) : null;
    const kkVals = fKk ? dbf.readColumnValues(fKk) : null;
    const comboIndex = new Int32Array(dbf.numRecords);
    const byKey = new Map();
    const combos = [];
    for (let i = 0; i < dbf.numRecords; i++) {
      const pr = prVals ? prVals[i] : "";
      const kk = kkVals ? kkVals[i] : "";
      const key = pr + "\u0000" + kk;
      let idx = byKey.get(key);
      if (idx === undefined) {
        idx = combos.length;
        byKey.set(key, idx);
        combos.push({ wadmprAsal: pr, wadmkkAsal: kk, jumlah: 0, barisPertama: i + 1 });
      }
      combos[idx].jumlah++;
      comboIndex[i] = idx;
    }

    for (const c of combos) {
      const m = matchPair(fPr ? c.wadmprAsal : "", c.wadmkkAsal);
      if (!fPr) {
        // Tanpa kolom WADMPR: nilai provinsi tidak dinilai.
        m.wadmpr = { status: "ok", asal: "", ref: m.wadmpr.ref, alasan: [] };
        m.status = m.wadmkk.status;
      }
      if (!fKk) {
        m.wadmkk = { status: "ok", asal: "", ref: null, alasan: [] };
        m.status = m.wadmpr.status;
        m.saran = m.wadmpr.ref ? { kode: null, wadmpr: m.wadmpr.ref.nama, wadmkk: null } : null;
      }
      Object.assign(c, m);
    }

    const order = { unknown: 0, empty: 1, fuzzy: 2, fix: 3, ok: 4 };
    const sortedIdx = combos
      .map((_, i) => i)
      .sort((a, b) => order[combos[a].status] - order[combos[b].status] || combos[b].jumlah - combos[a].jumlah);

    return {
      info,
      fieldPr: fPr ? fPr.name : null,
      fieldKk: fKk ? fKk.name : null,
      combos,
      sortedIdx,
      comboIndex,
    };
  }

  /**
   * keputusan[i] = { wadmpr, wadmkk } nilai akhir untuk kombinasi i,
   * atau null untuk membiarkan nilai asli.
   */
  function planRowValues(analysis, keputusan) {
    const n = analysis.comboIndex.length;
    const prOut = new Array(n).fill(null);
    const kkOut = new Array(n).fill(null);
    let rowsChanged = 0;
    for (let i = 0; i < n; i++) {
      const c = analysis.combos[analysis.comboIndex[i]];
      const k = keputusan[analysis.comboIndex[i]];
      if (!k) continue;
      let changed = false;
      if (analysis.fieldPr && k.wadmpr != null && k.wadmpr !== c.wadmprAsal) {
        prOut[i] = k.wadmpr;
        changed = true;
      }
      if (analysis.fieldKk && k.wadmkk != null && k.wadmkk !== c.wadmkkAsal) {
        kkOut[i] = k.wadmkk;
        changed = true;
      }
      if (changed) rowsChanged++;
    }
    return { prOut, kkOut, rowsChanged };
  }

  async function buildFixedZip(analysis, keputusan, options, JSZipLib) {
    const JSZipImpl = JSZipLib || (typeof JSZip !== "undefined" ? JSZip : null);
    const opts = options || {};
    const raw = analysis.info._raw;
    const dbf = raw.dbf;
    const plan = planRowValues(analysis, keputusan);

    const updates = [];
    if (analysis.fieldPr) updates.push({ field: dbf.findField(analysis.fieldPr), values: plan.prOut });
    if (analysis.fieldKk) updates.push({ field: dbf.findField(analysis.fieldKk), values: plan.kkOut });
    const newDbf = ShpEngine.rewriteDbfColumns(raw.dbfBytes, dbf, updates);

    const zip = new JSZipImpl();
    const dbfPath = raw.comp.dbf.path;
    for (const e of raw.comp.entries) {
      if (e.path === dbfPath) zip.file(e.path, newDbf);
      else zip.file(e.path, await e.entry.async("uint8array"));
    }
    const data = await zip.generateAsync({
      type: opts.outputType || "uint8array",
      compression: "DEFLATE",
      compressionOptions: { level: 6 },
    });
    return {
      fileName: `${analysis.info.layerName}_wilayah.zip`,
      data,
      size: data.size !== undefined ? data.size : data.byteLength,
      rowsChanged: plan.rowsChanged,
    };
  }

  function csvCell(v) {
    const s = String(v == null ? "" : v);
    return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  function buildReportCsv(analysis, keputusan) {
    const head = [
      "jumlah_bidang", "status", "beda_provinsi", "tindakan", "wadmpr_asal", "wadmkk_asal",
      "wadmpr_akhir", "wadmkk_akhir", "kode_kabkota", "keterangan",
    ];
    const lines = [head.join(",")];
    for (const i of analysis.sortedIdx) {
      const c = analysis.combos[i];
      const k = keputusan[i];
      const pr = analysis.fieldPr && k && k.wadmpr != null ? k.wadmpr : c.wadmprAsal;
      const kk = analysis.fieldKk && k && k.wadmkk != null ? k.wadmkk : c.wadmkkAsal;
      const changed = pr !== c.wadmprAsal || kk !== c.wadmkkAsal;
      const alasan = [
        ...(analysis.fieldPr ? c.wadmpr.alasan || [] : []).map((a) => "PR: " + a),
        ...(analysis.fieldKk ? c.wadmkk.alasan || [] : []).map((a) => "KK: " + a),
      ].join("; ");
      lines.push(
        [
          c.jumlah, c.status, c.provinsiTidakCocok ? "ya" : "", changed ? (k && k.manual ? "diubah manual" : "diubah") : "tetap",
          c.wadmprAsal, c.wadmkkAsal, pr, kk, k && k.kode ? k.kode : "", alasan,
        ]
          .map(csvCell)
          .join(",")
      );
    }
    return "\uFEFF" + lines.join("\r\n") + "\r\n";
  }

  return {
    provinsi,
    kabkota,
    kabByKode,
    keyOf,
    parseKabKota,
    similarity,
    matchProvinsi,
    matchKabKota,
    matchPair,
    isLaut,
    LUAR_GARIS_PANTAI: lgpKab ? lgpKab.nama : null,
    searchKabKota,
    searchProvinsi,
    inspectWilayah,
    planRowValues,
    buildFixedZip,
    buildReportCsv,
  };
});
