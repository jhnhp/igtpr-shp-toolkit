(function () {
  "use strict";

  const L = window.LuasEngine;
  if (!L) {
    alert("Gagal memuat mesin penghitung luas.");
    return;
  }

  const $ = (id) => document.getElementById(id);
  const dropzone = $("dropzone");
  const fileInput = $("fileInput");
  const fileSelectedBar = $("fileSelectedBar");
  const selectedFileName = $("selectedFileName");
  const selectedFileSize = $("selectedFileSize");
  const inspectError = $("inspectError");
  const sectionResult = $("sectionResult");
  const sectionOutput = $("sectionOutput");
  const zoneSelect = $("zoneSelect");
  const tertulisSelect = $("tertulisSelect");
  const unitSelect = $("unitSelect");
  const thrInput = $("thrInput");
  const sortSelect = $("sortSelect");
  const buildError = $("buildError");
  const buildResult = $("buildResult");
  const xlsxResult = $("xlsxResult");
  const btnBuild = $("btnBuild");
  const btnXlsx = $("btnXlsx");

  const TABLE_LIMIT = 500;
  const PREVIEW_ID_COLUMNS = ["nib", "tipehak", "id_bidang", "id"];

  let fileName = "";
  let analysis = null;
  let target = null;
  let result = null;
  let cmp = null;
  let idColumns = [];
  let filter = "all";

  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }
  const fmt = (n) => Number(n || 0).toLocaleString("id-ID");
  const fmtHa = (v) =>
    v == null ? "" : v.toLocaleString("id-ID", { minimumFractionDigits: 4, maximumFractionDigits: 4 });
  const fmtSigned = (v, f) => (v == null ? "" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${f(Math.abs(v))}`);
  const fmtPct = (v) =>
    v == null ? "" : fmtSigned(v, (x) => `${x.toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`);
  const fmtM2 = (ha) => `${(ha * 10000).toLocaleString("id-ID", { maximumFractionDigits: 0 })} m²`;
  function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  const zoneKey = (t) => `${t.zone}${t.south ? "S" : "N"}`;
  const parseZoneKey = (k) => ({ zone: Number(k.slice(0, -1)), south: k.endsWith("S") });
  const errText = (err) => esc(err && err.message ? err.message : String(err));

  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function callout(kind, title, body) {
    return `<div class="callout callout-${kind}"><div class="callout-title">${title}</div><div>${body}</div></div>`;
  }

  function compareOpts() {
    const thr = Number(thrInput.value);
    return {
      field: tertulisSelect.value || null,
      unit: unitSelect.value,
      threshold: Number.isFinite(thr) && thr >= 0 ? thr : 5,
    };
  }

  // ── Pilihan ────────────────────────────────────────────────

  function renderZoneOptions() {
    const auto = analysis.autoTarget;
    const keys = [];
    for (const south of [true, false]) {
      for (let z = 46; z <= 54; z++) keys.push(zoneKey({ zone: z, south }));
    }
    if (!keys.includes(zoneKey(auto))) keys.unshift(zoneKey(auto));
    zoneSelect.innerHTML = keys
      .map((k) => {
        const t = parseZoneKey(k);
        const isAuto = k === zoneKey(auto);
        return `<option value="${k}"${isAuto ? " selected" : ""}>UTM ${k} · EPSG:${L.utmEpsg(t)}${isAuto ? " (otomatis)" : ""}</option>`;
      })
      .join("");
    const span = analysis.zoneSpan;
    const lokasi = analysis.geoBbox
      ? `Bujur ${analysis.geoBbox[0].toFixed(3)}°–${analysis.geoBbox[2].toFixed(3)}°, lintang ${analysis.geoBbox[1].toFixed(3)}°–${analysis.geoBbox[3].toFixed(3)}°`
      : "Tanpa geometri";
    $("zoneHint").textContent =
      span && span[0] !== span[1] ? `${lokasi} · melintasi zona ${span[0]}–${span[1]}` : lokasi;
  }

  function renderTertulisOptions() {
    const fields = L.listLuasFields(analysis);
    tertulisSelect.innerHTML =
      fields.map((f) => `<option value="${esc(f)}">${esc(f)}</option>`).join("") +
      '<option value="">— tanpa pembanding —</option>';
    tertulisSelect.value = fields[0] || "";
    guessUnitForField();
  }

  function guessUnitForField() {
    const field = tertulisSelect.value;
    unitSelect.disabled = !field;
    if (!field || !result) return;
    unitSelect.value = L.guessUnit(L.readLuasTertulis(analysis, field), result.areasHa);
  }

  // ── Render ─────────────────────────────────────────────────

  function renderSummary() {
    const s = result.stats;
    const T = cmp.totals;
    const has = Boolean(cmp.field);
    const unit = cmp.unit === "ha" ? "Ha" : "m²";

    $("mRows").textContent = fmt(s.total);
    $("mRowsSub").textContent = s.nullCount ? `${fmt(s.nullCount)} tanpa geometri` : "semua bergeometri";
    $("mTertulis").textContent = has ? `${fmtHa(T.tertulisHa)} Ha` : "-";
    $("mTertulisSub").textContent = has
      ? T.missingTertulis
        ? `${cmp.field} (${unit}) · ${fmt(T.missingTertulis)} bidang kosong`
        : `${cmp.field} (${unit})`
      : "tidak ada kolom pembanding";
    $("mAktual").textContent = `${fmtHa(T.aktualHa)} Ha`;
    $("mAktualSub").textContent = `${fmtM2(T.aktualHa)} · ${zoneKey(result.target)}`;
    $("mSelisih").textContent = has ? `${fmtSigned(T.selisihHa, fmtHa)} Ha` : "-";
    $("mSelisihSub").textContent = has
      ? `${fmtPct(T.selisihPct)} · ${fmt(T.over)} bidang > ±${cmp.threshold}%`
      : "-";
    $("resultBadge").textContent = result.label;

    const alerts = [];
    const crs = analysis.crs;
    if (crs.assumed) {
      alerts.push(callout("warn", "Tidak ada file .prj", "Koordinat berupa derajat sehingga dianggap <strong>WGS 84</strong>. Pastikan memang benar."));
    }
    if (crs.datumWarning) alerts.push(callout("warn", "Datum asal bukan WGS 84", esc(crs.datumWarning)));
    if (!result.transformed) {
      alerts.push(
        callout("ok", "Sudah dalam proyeksi ini", `SHP asal sudah <strong>${esc(result.label)}</strong> — koordinat tidak diubah, hanya kolom luas yang ditambahkan.`)
      );
    }
    if (has && T.missingTertulis && T.withBoth) {
      alerts.push(
        callout(
          "warn",
          `${fmt(T.missingTertulis)} bidang tanpa luas tertulis`,
          `Selisih total di atas membandingkan <em>semua</em> bidang. Bila hanya bidang yang punya luas tertulis: tertulis ${fmtHa(
            T.withBothTertulisHa
          )} Ha vs aktual ${fmtHa(T.withBothAktualHa)} Ha, selisih <strong>${fmtSigned(T.withBothSelisihHa, fmtHa)} Ha (${fmtPct(
            T.withBothSelisihPct
          )})</strong>.`
        )
      );
    }
    if (analysis.existingField) {
      const f = analysis.existingField;
      alerts.push(
        callout(
          "warn",
          `Kolom ${esc(f.name)} sudah ada`,
          `Nilainya akan <strong>ditimpa</strong> dengan hasil perhitungan baru${
            f.type !== "N" || f.length !== L.LUAS_LENGTH || f.decimal !== L.LUAS_DECIMAL
              ? ` (tipe kolom diubah dari <code>${esc(f.type)}(${f.length},${f.decimal})</code> menjadi <code>N(${L.LUAS_LENGTH},${L.LUAS_DECIMAL})</code>)`
              : ""
          }.`
        )
      );
    }
    if (s.nullCount) {
      alerts.push(callout("warn", `${fmt(s.nullCount)} bidang tanpa geometri`, "Kolom luas aktualnya dibiarkan kosong."));
    }
    if (s.zeroCount) {
      alerts.push(callout("warn", `${fmt(s.zeroCount)} bidang berluas 0`, "Geometrinya tidak membentuk bidang (titik kurang dari 3 atau segaris). Periksa di aplikasi GIS."));
    }
    if (s.outsideZone) {
      alerts.push(
        callout(
          "warn",
          `${fmt(s.outsideZone)} bidang di luar zona UTM ${esc(zoneKey(result.target))}`,
          "Bidang yang jauh dari meridian tengah zona mendapat distorsi skala lebih besar (luas sedikit membesar, ±0,2% di tepi zona dan bertambah setelahnya). Bila layer melintasi beberapa zona, pertimbangkan memecah SHP per zona."
        )
      );
    }
    $("resultAlerts").innerHTML = alerts.join("");

    $("cntAll").textContent = fmt(T.count);
    $("cntOver").textContent = fmt(T.over);
    $("cntMissing").textContent = fmt(T.missingTertulis);
    document.querySelectorAll(".seg-btn[data-filter]").forEach((b) => {
      b.classList.toggle("hidden", !has && b.dataset.filter !== "all");
    });
    sortSelect.disabled = !has;
  }

  function renderTable() {
    const dbf = analysis.info._raw.dbf;
    const has = Boolean(cmp.field);
    if (!has) filter = "all";
    document.querySelectorAll(".seg-btn[data-filter]").forEach((b) => {
      const on = b.dataset.filter === filter;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
    });

    $("previewHead").innerHTML = `<tr><th class="num">No</th>${idColumns
      .map((f) => `<th>${esc(f.name)}</th>`)
      .join("")}${has ? '<th class="num">Tertulis (Ha)</th>' : ""}<th class="num">Aktual (Ha)</th>${
      has ? '<th class="num">Selisih (Ha)</th><th class="num">Selisih (%)</th>' : ""
    }</tr>`;

    let rows = cmp.rows;
    if (filter !== "all") rows = rows.filter((r) => r.status === filter);
    const sort = has ? sortSelect.value : "asli";
    if (sort !== "asli") {
      const key = sort === "pct" ? "pct" : "selisih";
      rows = rows.slice().sort((a, b) => Math.abs(b[key] ?? -1) - Math.abs(a[key] ?? -1));
    }
    const shown = rows.slice(0, TABLE_LIMIT);
    $("previewBody").innerHTML = shown
      .map((r) => {
        const over = r.status === "over";
        return `<tr class="st-${r.status}"><td class="num">${fmt(r.i + 1)}</td>${idColumns
          .map((f) => `<td>${esc(dbf.readFieldValue(r.i, f))}</td>`)
          .join("")}${has ? `<td class="num">${r.tertulis == null ? '<span class="val-empty">kosong</span>' : fmtHa(r.tertulis)}</td>` : ""}<td class="num"><strong>${
          r.aktual == null ? '<span class="val-empty">kosong</span>' : fmtHa(r.aktual)
        }</strong></td>${
          has
            ? `<td class="num${over ? " diff-over" : ""}">${fmtSigned(r.selisih, fmtHa)}</td><td class="num${
                over ? " diff-over" : ""
              }">${fmtPct(r.pct)}</td>`
            : ""
        }</tr>`;
      })
      .join("");
    $("previewEmpty").classList.toggle("hidden", shown.length > 0);
    $("previewNote").textContent =
      rows.length > shown.length
        ? `Menampilkan ${fmt(shown.length)} dari ${fmt(rows.length)} bidang — daftar lengkap ada di laporan XLSX.`
        : "";
  }

  function renderOutputHint() {
    const fieldName = analysis.existingField ? analysis.existingField.name : L.LUAS_FIELD;
    const suffix = zoneKey(result.target).toLowerCase();
    $("outputHint").innerHTML = `<code>${esc(analysis.info.layerName)}_luas_utm${suffix}.zip</code> · ${esc(
      result.label
    )} · kolom <code>${esc(fieldName)}</code>`;
  }

  function recompare() {
    cmp = L.compareLuas(analysis, result, compareOpts());
    xlsxResult.classList.add("hidden");
    renderSummary();
    renderTable();
  }

  function recompute() {
    try {
      result = L.computeLuas(analysis, target);
    } catch (err) {
      showInspectError(err);
      return false;
    }
    buildError.classList.add("hidden");
    buildResult.classList.add("hidden");
    recompare();
    renderOutputHint();
    return true;
  }

  function showInspectError(err) {
    inspectError.innerHTML = `<div class="callout-title">Gagal membaca file SHP</div><div>${errText(err)}</div>`;
    inspectError.classList.remove("hidden");
    sectionResult.classList.add("hidden");
    sectionOutput.classList.add("hidden");
  }

  // ── Alur ───────────────────────────────────────────────────

  function resetAll() {
    analysis = null;
    result = null;
    cmp = null;
    fileInput.value = "";
    dropzone.classList.remove("hidden");
    fileSelectedBar.classList.add("hidden");
    inspectError.classList.add("hidden");
    sectionResult.classList.add("hidden");
    sectionOutput.classList.add("hidden");
  }

  async function handleFile(file) {
    if (!/\.zip$/i.test(file.name)) {
      inspectError.innerHTML = '<div class="callout-title">Bukan file ZIP</div><div>Kemas SHP (.shp, .shx, .dbf, .prj) dalam satu file <code>.zip</code>.</div>';
      inspectError.classList.remove("hidden");
      return;
    }
    fileName = file.name;
    inspectError.classList.add("hidden");
    sectionResult.classList.add("hidden");
    sectionOutput.classList.add("hidden");
    selectedFileName.textContent = file.name;
    selectedFileSize.textContent = `${formatBytes(file.size)} — membaca & menghitung secara lokal...`;
    dropzone.classList.add("hidden");
    fileSelectedBar.classList.remove("hidden");

    try {
      const buf = await file.arrayBuffer();
      analysis = await L.inspectLuas(buf, window.JSZip);
      const dbf = analysis.info._raw.dbf;
      idColumns = PREVIEW_ID_COLUMNS.map((c) => dbf.findField(c)).filter(Boolean).slice(0, 2);
      target = { ...analysis.autoTarget };
      filter = "all";
      selectedFileSize.textContent = `${formatBytes(file.size)} • Layer: ${analysis.info.layerName} • ${fmt(
        analysis.info.numRecords
      )} bidang • CRS asal: ${analysis.crs.name}`;
      renderZoneOptions();
      result = L.computeLuas(analysis, target);
      renderTertulisOptions();
      if (!recompute()) return;
      sectionResult.classList.remove("hidden");
      sectionOutput.classList.remove("hidden");
    } catch (err) {
      analysis = null;
      selectedFileSize.textContent = formatBytes(file.size);
      showInspectError(err);
    }
  }

  async function withBusy(btn, label, fn) {
    const old = btn.textContent;
    btn.disabled = true;
    btn.textContent = label;
    try {
      await fn();
    } finally {
      btn.disabled = false;
      btn.textContent = old;
    }
  }

  async function buildZip() {
    if (!analysis) return;
    buildError.classList.add("hidden");
    buildResult.classList.add("hidden");
    await withBusy(btnBuild, "Memproses...", async () => {
      try {
        const out = await L.buildLuasZip(analysis, target, { outputType: "blob" }, window.JSZip);
        download(out.data, out.fileName);
        const s = out.result.stats;
        buildResult.innerHTML = `<div class="callout-title">ZIP SHP selesai — ${fmt(s.measured)} bidang, total ${fmtHa(s.totalHa)} Ha</div>
          <div><code>${esc(out.fileName)}</code> (${formatBytes(out.size)}) dalam <strong>${esc(out.result.label)}</strong> dengan kolom <code>${esc(
            out.fieldName
          )}</code> (Ha).${out.dropped.length ? ` File yang dibuang karena basi: ${out.dropped.map((d) => `<code>${esc(d)}</code>`).join(", ")}.` : ""}</div>`;
        buildResult.classList.remove("hidden");
      } catch (err) {
        buildError.innerHTML = `<div class="callout-title">Gagal membuat ZIP</div><div>${errText(err)}</div>`;
        buildError.classList.remove("hidden");
      }
    });
  }

  async function buildXlsx() {
    if (!analysis) return;
    buildError.classList.add("hidden");
    xlsxResult.classList.add("hidden");
    await withBusy(btnXlsx, "Menyusun...", async () => {
      try {
        const out = await L.buildLuasReport(
          analysis,
          target,
          { ...compareOpts(), fileName, outputType: "blob" },
          window.JSZip
        );
        download(out.data, out.fileName);
        xlsxResult.innerHTML = `<div class="callout-title">Laporan XLSX selesai</div>
          <div><code>${esc(out.fileName)}</code> (${formatBytes(out.size)}) — sheet <strong>Ringkasan</strong> &amp; <strong>Rincian</strong> (${fmt(
            out.comparison.rows.length
          )} bidang).</div>`;
        xlsxResult.classList.remove("hidden");
      } catch (err) {
        buildError.innerHTML = `<div class="callout-title">Gagal membuat laporan XLSX</div><div>${errText(err)}</div>`;
        buildError.classList.remove("hidden");
      }
    });
  }

  // ── Event ──────────────────────────────────────────────────

  $("btnPickFile").addEventListener("click", (e) => {
    e.stopPropagation();
    fileInput.click();
  });
  dropzone.addEventListener("click", () => fileInput.click());
  dropzone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      fileInput.click();
    }
  });
  dropzone.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropzone.classList.add("is-dragover");
  });
  dropzone.addEventListener("dragleave", () => dropzone.classList.remove("is-dragover"));
  dropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropzone.classList.remove("is-dragover");
    const file = e.dataTransfer && e.dataTransfer.files ? e.dataTransfer.files[0] : null;
    if (file) handleFile(file);
  });
  fileInput.addEventListener("change", () => {
    const file = fileInput.files ? fileInput.files[0] : null;
    if (file) handleFile(file);
  });
  $("btnReset").addEventListener("click", resetAll);
  zoneSelect.addEventListener("change", () => {
    if (!analysis) return;
    target = parseZoneKey(zoneSelect.value);
    recompute();
  });
  tertulisSelect.addEventListener("change", () => {
    if (!analysis) return;
    guessUnitForField();
    recompare();
  });
  unitSelect.addEventListener("change", () => analysis && recompare());
  thrInput.addEventListener("input", () => analysis && recompare());
  sortSelect.addEventListener("change", () => analysis && renderTable());
  document.querySelectorAll(".seg-btn[data-filter]").forEach((b) =>
    b.addEventListener("click", () => {
      filter = b.dataset.filter;
      renderTable();
    })
  );
  btnBuild.addEventListener("click", buildZip);
  btnXlsx.addEventListener("click", buildXlsx);
})();
