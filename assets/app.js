(function () {
  "use strict";

  const Engine = window.KonversiBidangEngine;
  if (!Engine) {
    alert("Gagal memuat mesin konversi SHP.");
    return;
  }

  // DOM elements
  const dropzone = document.getElementById("dropzone");
  const fileInput = document.getElementById("fileInput");
  const btnPickFile = document.getElementById("btnPickFile");
  const btnReset = document.getElementById("btnReset");
  const fileSelectedBar = document.getElementById("fileSelectedBar");
  const selectedFileName = document.getElementById("selectedFileName");
  const selectedFileSize = document.getElementById("selectedFileSize");
  const inspectError = document.getElementById("inspectError");

  const sectionInspect = document.getElementById("sectionInspect");
  const inspectStatusBadge = document.getElementById("inspectStatusBadge");
  const mFeatureCount = document.getElementById("mFeatureCount");
  const mGeomType = document.getElementById("mGeomType");
  const mCrs = document.getElementById("mCrs");
  const mCrsSub = document.getElementById("mCrsSub");
  const mIdCol = document.getElementById("mIdCol");
  const mIdSub = document.getElementById("mIdSub");
  const mSizes = document.getElementById("mSizes");
  const mSizesSub = document.getElementById("mSizesSub");
  const diagnosticAlerts = document.getElementById("diagnosticAlerts");
  const colCount = document.getElementById("colCount");
  const columnsList = document.getElementById("columnsList");
  const previewTable = document.getElementById("previewTable");

  const sectionOptions = document.getElementById("sectionOptions");
  const optBaseline = document.getElementById("optBaseline");
  const optNoGeom = document.getElementById("optNoGeom");
  const optFull = document.getElementById("optFull");
  const optBaselineIdOnly = document.getElementById("optBaselineIdOnly");
  const wrapBaselineIdOnly = document.getElementById("wrapBaselineIdOnly");
  const optKeepOwner = document.getElementById("optKeepOwner");
  const wrapKeepOwner = document.getElementById("wrapKeepOwner");
  const optionHint = document.getElementById("optionHint");
  const btnConvert = document.getElementById("btnConvert");
  const progressWrap = document.getElementById("progressWrap");
  const progressText = document.getElementById("progressText");
  const progressFill = document.getElementById("progressFill");
  const convertError = document.getElementById("convertError");

  const sectionResult = document.getElementById("sectionResult");
  const btnDownloadAll = document.getElementById("btnDownloadAll");
  const resultSummary = document.getElementById("resultSummary");
  const downloadsGrid = document.getElementById("downloadsGrid");
  const changesDetails = document.getElementById("changesDetails");
  const changesTable = document.getElementById("changesTable");

  let currentFile = null;
  let currentInspection = null;
  let activeUrls = [];

  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatNumber(n) {
    return Number(n || 0).toLocaleString("id-ID");
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return "-";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function clearObjectUrls() {
    for (const url of activeUrls) {
      try {
        URL.revokeObjectURL(url);
      } catch (_) {}
    }
    activeUrls = [];
  }

  function triggerDownload(url, filename) {
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  function getSelectedMode() {
    const checked = document.querySelector('input[name="idMode"]:checked');
    return checked ? checked.value : "fix_id";
  }

  function updateOptionState() {
    const mode = getSelectedMode();
    wrapKeepOwner.classList.toggle("hidden", mode === "regenerate_id");
    wrapBaselineIdOnly.classList.toggle("hidden", !optBaseline.checked);
    const wantAny = optBaseline.checked || optNoGeom.checked || optFull.checked;
    btnConvert.disabled = !currentInspection || !wantAny;

    if (!wantAny) {
      optionHint.textContent = "Pilih minimal satu file output (Baseline, No-Geom, atau Lengkap).";
    } else if (currentInspection) {
      const targetCol = mode === "add_id_bidang" ? "id_bidang" : "ID";
      optionHint.textContent = `Kolom target: ${targetCol} • ${formatNumber(currentInspection.numRecords)} baris akan diproses lokal.`;
    } else {
      optionHint.textContent = "";
    }
  }

  function resetAll() {
    clearObjectUrls();
    currentFile = null;
    currentInspection = null;
    fileInput.value = "";
    dropzone.classList.remove("hidden");
    fileSelectedBar.classList.add("hidden");
    inspectError.classList.add("hidden");
    sectionInspect.classList.add("hidden");
    sectionOptions.classList.add("hidden");
    sectionResult.classList.add("hidden");
    convertError.classList.add("hidden");
    progressWrap.classList.add("hidden");
  }

  function renderInspection(info) {
    mFeatureCount.textContent = formatNumber(info.numRecords);
    const geomNote =
      info.shpInfo.nullGeomCount > 0
        ? `${info.shpInfo.shapeTypeName} (${formatNumber(info.shpInfo.nullGeomCount)} kosong)`
        : info.shpInfo.shapeTypeName;
    mGeomType.textContent = geomNote;

    mCrs.textContent = info.prjInfo.isWgs84 ? "WGS 84" : info.prjInfo.present ? "Non-WGS84" : "Tanpa .prj";
    mCrsSub.textContent = info.prjInfo.isWgs84 ? "EPSG:4326 (Sesuai)" : info.prjInfo.name;

    if (info.activeIdColumn && info.activeIdStats) {
      mIdCol.textContent = info.activeIdColumn;
      const st = info.activeIdStats;
      if (st.isValidUnique) {
        mIdSub.textContent = `${formatNumber(st.uniqueCount)} unik (Aman)`;
      } else {
        const parts = [];
        if (st.duplicateGroups > 0) parts.push(`${formatNumber(st.duplicateGroups)} nilai duplikat`);
        if (st.emptyCount > 0) parts.push(`${formatNumber(st.emptyCount)} kosong`);
        mIdSub.textContent = parts.join(", ");
      }
    } else {
      mIdCol.textContent = "Belum ada";
      mIdSub.textContent = "Tidak ada kolom ID / id_bidang";
    }

    mSizes.textContent = formatBytes(info.fileSizes.shp + info.fileSizes.dbf + info.fileSizes.shx);
    mSizesSub.textContent = `.shp ${formatBytes(info.fileSizes.shp)} • .dbf ${formatBytes(info.fileSizes.dbf)}`;

    // Overall status badge
    const hasIdProblem = !info.activeIdColumn || !info.activeIdStats || !info.activeIdStats.isValidUnique;
    const hasCrsProblem = !info.prjInfo.isWgs84;

    if (!hasIdProblem && !hasCrsProblem) {
      inspectStatusBadge.className = "tag tag-ok";
      inspectStatusBadge.textContent = "ID Unik · WGS 84";
    } else if (hasIdProblem) {
      inspectStatusBadge.className = "tag tag-warn";
      inspectStatusBadge.textContent = "ID Perlu Diperbaiki";
    } else {
      inspectStatusBadge.className = "tag tag-warn";
      inspectStatusBadge.textContent = "Periksa CRS";
    }

    // Diagnostic alerts
    const alerts = [];

    if (!info.activeIdColumn) {
      alerts.push({
        type: "warn",
        title: "Kolom ID bidang belum ada",
        body: "File ini tidak memiliki kolom <code>id_bidang</code> maupun <code>ID</code>. Tool ini akan otomatis menambahkan kolom ID unik pada kedua file keluaran.",
      });
    } else if (info.activeIdStats && !info.activeIdStats.isValidUnique) {
      const st = info.activeIdStats;
      let detail = `Kolom <code>${escapeHtml(info.activeIdColumn)}</code> memiliki `;
      const issues = [];
      if (st.duplicateGroups > 0) {
        issues.push(
          `<strong>${formatNumber(st.duplicateGroups)} nilai berulang</strong> (${formatNumber(st.duplicateExtraRows)} baris duplikat${
            st.topDup
              ? `, terbanyak <code>${escapeHtml(st.topDup.value)}</code> muncul ${formatNumber(st.topDup.count)}×`
              : ""
          })`
        );
      }
      if (st.emptyCount > 0) {
        issues.push(`<strong>${formatNumber(st.emptyCount)} baris kosong</strong>`);
      }
      detail += issues.join(" dan ") + ". File ini akan ditolak oleh Geoportal jika diunggah langsung sebagai baseline.";

      if (info.spatialJoinDetected) {
        detail += `<br/>Terdeteksi ciri file hasil <strong>Spatial Join</strong>`;
        if (info.spatialJoinOwnerMatches > 0) {
          detail += ` (${formatNumber(info.spatialJoinOwnerMatches)} dari ${formatNumber(st.duplicateGroups)} grup duplikat cocok dengan pasangan <code>NIB</code> ↔ <code>NIB_1</code> dan ID pemilik aslinya akan dipertahankan).`;
        } else {
          detail += ".";
        }
      }
      alerts.push({
        type: "warn",
        title: "Nilai ID tidak unik — siap diperbaiki",
        body: detail,
      });
    } else {
      alerts.push({
        type: "success",
        title: `Kolom ${escapeHtml(info.activeIdColumn)} sudah 100% unik`,
        body: `Seluruh ${formatNumber(info.numRecords)} bidang sudah memiliki ID unik. Anda tetap dapat langsung memproses file ini untuk membuat pasangan <code>*_no_geom.zip</code>.`,
      });
    }

    if (!info.prjInfo.isWgs84) {
      const crsDetail = !info.prjInfo.present
        ? "File <code>.prj</code> tidak ditemukan di dalam ZIP. Geoportal mewajibkan sistem koordinat <strong>WGS 84 (EPSG:4326)</strong>."
        : `Sistem koordinat terdeteksi <strong>${escapeHtml(info.prjInfo.name)}</strong>. Geoportal mewajibkan <strong>WGS 84 (EPSG:4326)</strong> — reproyeksi dulu di QGIS (<em>Export → Save Features As → EPSG:4326</em>) jika akan diunggah ke Geoportal.`;
      alerts.push({
        type: info.shpInfo.bboxLooksDegrees ? "warn" : "danger",
        title: "Peringatan Sistem Koordinat (CRS)",
        body: crsDetail,
      });
    }

    if (info.shpInfo.shxRecordCount > 0 && info.shpInfo.shxRecordCount !== info.numRecords) {
      alerts.push({
        type: "danger",
        title: "Jumlah record .shx dan .dbf tidak sama",
        body: `Terbaca ${formatNumber(info.shpInfo.shxRecordCount)} fitur di <code>.shx</code>, tetapi ${formatNumber(info.numRecords)} baris di <code>.dbf</code>. Periksa kembali integritas SHP di QGIS.`,
      });
    }

    if (!info.shpInfo.isPolygon && !info.shpInfo.isNullType) {
      alerts.push({
        type: "warn",
        title: `Tipe geometri bukan Polygon (${escapeHtml(info.shpInfo.shapeTypeName)})`,
        body: "Baseline bidang tanah pada umumnya bertipe <strong>Polygon</strong>. Pastikan layer yang dipilih memang layer bidang.",
      });
    }

    const typeMap = { success: "ok", warn: "warn", danger: "danger", info: "ok" };
    diagnosticAlerts.innerHTML = alerts
      .map(
        (a) =>
          `<div class="callout callout-${typeMap[a.type] || "warn"}"><div class="callout-title">${a.title}</div><div>${a.body}</div></div>`
      )
      .join("");

    // Columns chips
    colCount.textContent = formatNumber(info.fields.length);
    columnsList.innerHTML = info.fields
      .map((f) => {
        const isKey = f.name.toLowerCase() === "id" || f.name.toLowerCase() === "id_bidang";
        return `<span class="col-chip${isKey ? " is-key" : ""}">${escapeHtml(f.name)} (${escapeHtml(f.type)}${f.length})</span>`;
      })
      .join("");

    // Preview table
    const cols = info.previewColumns;
    let thead = "<thead><tr><th>#</th>" + cols.map((c) => `<th>${escapeHtml(c)}</th>`).join("") + "</tr></thead>";
    let tbody =
      "<tbody>" +
      info.previewRows
        .map(
          (r) =>
            `<tr><td class="mono">${r._row}</td>` +
            cols.map((c) => `<td class="mono">${escapeHtml(r[c] || "-")}</td>`).join("") +
            "</tr>"
        )
        .join("") +
      "</tbody>";
    previewTable.innerHTML = thead + tbody;

    // Smart default mode: if id_bidang already exists (and has issues or is valid), select add_id_bidang; else fix_id
    const defaultMode = info.hasIdBidang ? "add_id_bidang" : "fix_id";
    const radio = document.querySelector(`input[name="idMode"][value="${defaultMode}"]`);
    if (radio) radio.checked = true;

    // If source SHP is already no-geom (all null geometries), uncheck baseline by default? No, keep checked unless all null
    if (info.shpInfo.isNullType || (info.numRecords > 0 && info.shpInfo.nullGeomCount === info.numRecords)) {
      optBaseline.checked = false;
      optNoGeom.checked = true;
      optFull.checked = false;
    } else {
      optBaseline.checked = true;
      optNoGeom.checked = true;
      optFull.checked = true;
    }

    sectionInspect.classList.remove("hidden");
    sectionOptions.classList.remove("hidden");
    sectionResult.classList.add("hidden");
    updateOptionState();
  }

  async function handleFile(file) {
    if (!file) return;
    if (!/\.zip$/i.test(file.name)) {
      inspectError.innerHTML =
        "<div class='callout-title'>Format tidak didukung</div><div>Pilih file berekstensi <code>.zip</code> yang berisi Shapefile (<code>.shp</code>, <code>.shx</code>, <code>.dbf</code>, <code>.prj</code>).</div>";
      inspectError.classList.remove("hidden");
      return;
    }

    clearObjectUrls();
    currentFile = file;
    inspectError.classList.add("hidden");
    convertError.classList.add("hidden");
    sectionInspect.classList.add("hidden");
    sectionOptions.classList.add("hidden");
    sectionResult.classList.add("hidden");

    selectedFileName.textContent = file.name;
    selectedFileSize.textContent = `${formatBytes(file.size)} — membaca isi ZIP secara lokal...`;
    dropzone.classList.add("hidden");
    fileSelectedBar.classList.remove("hidden");

    try {
      const buf = await file.arrayBuffer();
      const inspection = await Engine.inspectShpZip(buf, window.JSZip);
      currentInspection = inspection;
      selectedFileSize.textContent = `${formatBytes(file.size)} • Layer: ${inspection.layerName} • ${formatNumber(inspection.numRecords)} bidang`;
      renderInspection(inspection);
    } catch (err) {
      currentInspection = null;
      selectedFileSize.textContent = formatBytes(file.size);
      inspectError.innerHTML = `<div class="callout-title">Gagal membaca file SHP</div><div>${escapeHtml(
        err && err.message ? err.message : String(err)
      )}</div>`;
      inspectError.classList.remove("hidden");
    }
  }

  async function runConversion() {
    if (!currentInspection) return;
    clearObjectUrls();
    convertError.classList.add("hidden");
    sectionResult.classList.add("hidden");
    btnConvert.disabled = true;
    progressWrap.classList.remove("hidden");
    progressText.textContent = "Memulai proses lokal...";
    progressFill.style.width = "5%";

    // Yield one frame so progress UI paints immediately
    await new Promise((r) => setTimeout(r, 20));

    try {
      const result = await Engine.buildOutputZips(
        currentInspection,
        {
          mode: getSelectedMode(),
          keepSpatialJoinOwner: optKeepOwner.checked,
          generateBaseline: optBaseline.checked,
          generateNoGeom: optNoGeom.checked,
          generateFull: optFull.checked,
          baselineIdOnly: optBaselineIdOnly.checked,
          outputType: "blob",
          onProgress: (label, pct) => {
            progressText.textContent = label;
            progressFill.style.width = `${pct}%`;
          },
        },
        window.JSZip
      );

      renderResult(result);
    } catch (err) {
      convertError.innerHTML = `<div class="callout-title">Konversi gagal</div><div>${escapeHtml(
        err && err.message ? err.message : String(err)
      )}</div>`;
      convertError.classList.remove("hidden");
    } finally {
      updateOptionState();
    }
  }

  function renderResult(result) {
    const st = result.idPlan.stats;
    resultSummary.innerHTML = `<div class="callout-title">Selesai — ${formatNumber(st.uniqueTotal)} / ${formatNumber(st.total)} ID unik terverifikasi</div>
      <div>Kolom <code>${escapeHtml(result.idPlan.targetColumnName)}</code>: <strong>${formatNumber(st.kept)}</strong> ID dipertahankan, <strong>${formatNumber(st.reassigned)}</strong> ID baru dibuat (0 duplikat, 0 kosong).</div>`;

    downloadsGrid.innerHTML = "";
    const readyDownloads = [];

    if (result.baseline) {
      const url = URL.createObjectURL(result.baseline.data);
      activeUrls.push(url);
      readyDownloads.push({ url, fileName: result.baseline.fileName });

      const box = document.createElement("div");
      box.className = "download-row";
      const baseDesc = result.baselineIdOnly
        ? `Geometri poligon + 1 kolom <code>${escapeHtml(result.idPlan.targetColumnName)}</code> saja (<code>.dbf</code> ${formatBytes(result.baselineDbfSize)}). Unggah via <strong>ikon awan hijau</strong> pada <code>BASELINE BIDANG TANAH</code>.`
        : `Geometri poligon + semua atribut dengan <code>${escapeHtml(result.idPlan.targetColumnName)}</code> unik. Unggah via <strong>ikon awan hijau</strong> pada <code>BASELINE BIDANG TANAH</code>.`;
      box.innerHTML = `
        <div class="download-info">
          <div class="download-head">
            <span class="download-label">Baseline (${result.baselineIdOnly ? "Geometri + ID" : "Lengkap"})</span>
            <span class="tag">${formatBytes(result.baseline.size)}</span>
          </div>
          <div class="download-filename">${escapeHtml(result.baseline.fileName)}</div>
          <p class="download-desc">${baseDesc}</p>
        </div>
        <button type="button" class="btn btn-primary btn-sm">Unduh Baseline</button>
      `;
      box.querySelector("button").addEventListener("click", () => {
        triggerDownload(url, result.baseline.fileName);
      });
      downloadsGrid.appendChild(box);
    }

    if (result.noGeom) {
      const url = URL.createObjectURL(result.noGeom.data);
      activeUrls.push(url);
      readyDownloads.push({ url, fileName: result.noGeom.fileName });

      const origZipSize = currentFile ? currentFile.size : 0;
      const savedPct =
        origZipSize > 0 && result.noGeom.size < origZipSize
          ? Math.round(((origZipSize - result.noGeom.size) / origZipSize) * 100)
          : 0;

      const box = document.createElement("div");
      box.className = "download-row is-nogeom";
      box.innerHTML = `
        <div class="download-info">
          <div class="download-head">
            <span class="download-label">Kompilasi (Tanpa Geometri)</span>
            <span class="tag tag-ok">${formatBytes(result.noGeom.size)}${savedPct > 5 ? ` · −${savedPct}%` : ""}</span>
          </div>
          <div class="download-filename">${escapeHtml(result.noGeom.fileName)}</div>
          <p class="download-desc">Atribut lengkap + <code>${escapeHtml(result.idPlan.targetColumnName)}</code> identik tanpa geometri (Null Shape, WGS 84). Unggah di <strong>Kompilasi Data</strong>.</p>
        </div>
        <button type="button" class="btn btn-accent btn-sm">Unduh No-Geom</button>
      `;
      box.querySelector("button").addEventListener("click", () => {
        triggerDownload(url, result.noGeom.fileName);
      });
      downloadsGrid.appendChild(box);
    }

    if (result.full) {
      const url = URL.createObjectURL(result.full.data);
      activeUrls.push(url);
      readyDownloads.push({ url, fileName: result.full.fileName });

      const box = document.createElement("div");
      box.className = "download-row";
      box.innerHTML = `
        <div class="download-info">
          <div class="download-head">
            <span class="download-label">SHP Lengkap (Geometri + Atribut)</span>
            <span class="tag">${formatBytes(result.full.size)}</span>
          </div>
          <div class="download-filename">${escapeHtml(result.full.fileName)}</div>
          <p class="download-desc">Geometri asli + seluruh kolom atribut, dengan <code>${escapeHtml(result.idPlan.targetColumnName)}</code> yang sudah unik (sama persis dengan Baseline &amp; No-Geom). Untuk arsip atau diolah lanjut di GIS.</p>
        </div>
        <button type="button" class="btn btn-outline btn-sm">Unduh Lengkap</button>
      `;
      box.querySelector("button").addEventListener("click", () => {
        triggerDownload(url, result.full.fileName);
      });
      downloadsGrid.appendChild(box);
    }

    if (readyDownloads.length >= 2) {
      btnDownloadAll.classList.remove("hidden");
      btnDownloadAll.textContent = readyDownloads.length === 2 ? "Unduh Keduanya" : "Unduh Semua";
      btnDownloadAll.onclick = () => {
        readyDownloads.forEach((d, i) => setTimeout(() => triggerDownload(d.url, d.fileName), i * 350));
      };
    } else {
      btnDownloadAll.classList.add("hidden");
    }

    // Render sample ID changes
    const changes = result.idPlan.sampleChanges || [];
    if (changes.length > 0) {
      changesTable.innerHTML =
        "<thead><tr><th>Baris</th><th>NIB</th><th>ID Sebelum</th><th>ID Baru (Unik)</th></tr></thead><tbody>" +
        changes
          .map(
            (c) =>
              `<tr><td class="mono">${c.row}</td><td class="mono">${escapeHtml(c.nib || "-")}</td><td class="mono">${escapeHtml(c.before)}</td><td class="mono">${escapeHtml(c.after)}</td></tr>`
          )
          .join("") +
        "</tbody>";
      changesDetails.classList.remove("hidden");
    } else {
      changesDetails.classList.add("hidden");
    }

    sectionResult.classList.remove("hidden");
    sectionResult.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  // Event wiring
  btnPickFile.addEventListener("click", (e) => {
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

  dropzone.addEventListener("dragleave", () => {
    dropzone.classList.remove("is-dragover");
  });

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

  btnReset.addEventListener("click", resetAll);

  document.querySelectorAll('input[name="idMode"]').forEach((r) => {
    r.addEventListener("change", updateOptionState);
  });
  optBaseline.addEventListener("change", updateOptionState);
  optNoGeom.addEventListener("change", updateOptionState);
  optFull.addEventListener("change", updateOptionState);

  btnConvert.addEventListener("click", runConversion);

  // Lightbox perbesar gambar panduan
  const guideBaselineImg = document.getElementById("guideBaselineImg");
  const imgLightbox = document.getElementById("imgLightbox");
  const imgLightboxTarget = document.getElementById("imgLightboxTarget");
  if (guideBaselineImg && imgLightbox && imgLightboxTarget) {
    guideBaselineImg.addEventListener("click", () => {
      imgLightboxTarget.src = guideBaselineImg.src;
      imgLightbox.classList.remove("hidden");
    });
    imgLightbox.addEventListener("click", () => {
      imgLightbox.classList.add("hidden");
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !imgLightbox.classList.contains("hidden")) {
        imgLightbox.classList.add("hidden");
      }
    });
  }
})();
