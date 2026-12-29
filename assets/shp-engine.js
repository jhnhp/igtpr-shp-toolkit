(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.KonversiBidangEngine = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const WGS84_PRJ =
    'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433],AUTHORITY["EPSG","4326"]]';

  const SHAPE_TYPE_NAMES = {
    0: "Null Shape (Tanpa Geometri)",
    1: "Point",
    3: "PolyLine",
    5: "Polygon",
    8: "MultiPoint",
    11: "PointZ",
    13: "PolyLineZ",
    15: "PolygonZ",
    18: "MultiPointZ",
    21: "PointM",
    23: "PolyLineM",
    25: "PolygonM",
    28: "MultiPointM",
    31: "MultiPatch",
  };

  function generateUuid32Hex() {
    const bytes = new Uint8Array(16);
    if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
      crypto.getRandomValues(bytes);
    } else if (typeof require === "function") {
      const nodeCrypto = require("crypto");
      const buf = nodeCrypto.randomBytes(16);
      for (let i = 0; i < 16; i++) bytes[i] = buf[i];
    } else {
      for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    // RFC 4122 version 4 bits
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    let hex = "";
    for (let i = 0; i < 16; i++) {
      hex += bytes[i].toString(16).padStart(2, "0");
    }
    return hex.toUpperCase();
  }

  function resolveDecoder(cpgText) {
    const raw = String(cpgText || "").trim().toUpperCase();
    let label = "utf-8";
    if (raw === "UTF-8" || raw === "UTF8" || raw === "65001" || raw === "CP65001") {
      label = "utf-8";
    } else if (
      raw === "ISO-8859-1" ||
      raw === "LATIN1" ||
      raw === "ANSI" ||
      raw === "1252" ||
      raw === "CP1252" ||
      raw === "WINDOWS-1252"
    ) {
      label = "windows-1252";
    } else if (raw) {
      try {
        new TextDecoder(raw.toLowerCase());
        label = raw.toLowerCase();
      } catch (_) {
        label = "utf-8";
      }
    }
    try {
      return new TextDecoder(label, { fatal: false });
    } catch (_) {
      return new TextDecoder("utf-8", { fatal: false });
    }
  }

  function decodeAscii(bytes, start, end) {
    let out = "";
    for (let i = start; i < end; i++) {
      const b = bytes[i];
      if (b === 0) break;
      out += String.fromCharCode(b);
    }
    return out.trim();
  }

  function parseDbf(dbfBytes, cpgText) {
    if (!dbfBytes || dbfBytes.byteLength < 33) {
      throw new Error("File .dbf terlalu kecil atau rusak.");
    }
    const view = new DataView(dbfBytes.buffer, dbfBytes.byteOffset, dbfBytes.byteLength);
    const version = view.getUint8(0);
    const numRecords = view.getUint32(4, true);
    const headerLength = view.getUint16(8, true);
    const recordLength = view.getUint16(10, true);
    const ldid = view.getUint8(29);

    if (headerLength < 33 || headerLength > dbfBytes.byteLength) {
      throw new Error("Header file .dbf tidak valid.");
    }
    if (recordLength < 1) {
      throw new Error("Panjang record .dbf tidak valid.");
    }

    const fields = [];
    let fieldOffsetInRecord = 1; // byte 0 is deletion flag
    for (let pos = 32; pos + 32 <= headerLength; pos += 32) {
      if (dbfBytes[pos] === 0x0d) break;
      const name = decodeAscii(dbfBytes, pos, pos + 11);
      const type = String.fromCharCode(dbfBytes[pos + 11]);
      const length = dbfBytes[pos + 16];
      const decimal = dbfBytes[pos + 17];
      if (!name) break;
      fields.push({
        name,
        nameLower: name.toLowerCase(),
        type,
        length,
        decimal,
        offset: fieldOffsetInRecord,
        descriptorOffset: pos,
      });
      fieldOffsetInRecord += length;
    }

    if (fields.length === 0) {
      throw new Error("Tidak ada definisi kolom ditemukan pada file .dbf.");
    }

    const decoder = resolveDecoder(cpgText);

    function readFieldValue(recordIndex, field) {
      const recStart = headerLength + recordIndex * recordLength;
      if (recStart + field.offset + field.length > dbfBytes.byteLength) {
        return "";
      }
      const slice = dbfBytes.subarray(
        recStart + field.offset,
        recStart + field.offset + field.length
      );
      // Trim trailing NULs and spaces
      let end = slice.length;
      while (end > 0 && (slice[end - 1] === 0x20 || slice[end - 1] === 0x00)) {
        end--;
      }
      let start = 0;
      while (start < end && (slice[start] === 0x20 || slice[start] === 0x00)) {
        start++;
      }
      if (start >= end) return "";
      return decoder.decode(slice.subarray(start, end)).trim();
    }

    function readColumnValues(field) {
      const out = new Array(numRecords);
      for (let i = 0; i < numRecords; i++) {
        out[i] = readFieldValue(i, field);
      }
      return out;
    }

    function findField(nameLower) {
      return fields.find((f) => f.nameLower === nameLower.toLowerCase()) || null;
    }

    return {
      version,
      numRecords,
      headerLength,
      recordLength,
      ldid,
      fields,
      readFieldValue,
      readColumnValues,
      findField,
    };
  }

  function inspectShpAndShx(shpBytes, shxBytes) {
    if (!shpBytes || shpBytes.byteLength < 100) {
      throw new Error("File .shp terlalu kecil atau rusak.");
    }
    const shpView = new DataView(shpBytes.buffer, shpBytes.byteOffset, shpBytes.byteLength);
    const fileCode = shpView.getInt32(0, false);
    if (fileCode !== 9994) {
      throw new Error("Format file .shp tidak dikenali (file code bukan 9994).");
    }
    const shapeType = shpView.getInt32(32, true);
    const bbox = [
      shpView.getFloat64(36, true),
      shpView.getFloat64(44, true),
      shpView.getFloat64(52, true),
      shpView.getFloat64(60, true),
    ];

    let shxRecordCount = 0;
    let nullGeomCount = 0;

    if (shxBytes && shxBytes.byteLength >= 100) {
      const shxView = new DataView(shxBytes.buffer, shxBytes.byteOffset, shxBytes.byteLength);
      shxRecordCount = Math.floor((shxBytes.byteLength - 100) / 8);
      for (let i = 0; i < shxRecordCount; i++) {
        const wordOffset = shxView.getInt32(100 + i * 8, false);
        const byteOffset = wordOffset * 2;
        if (byteOffset + 12 <= shpBytes.byteLength) {
          const recShapeType = shpView.getInt32(byteOffset + 8, true);
          if (recShapeType === 0) nullGeomCount++;
        }
      }
    }

    const isPolygon = shapeType === 5 || shapeType === 15 || shapeType === 25;
    const isNullType = shapeType === 0;
    const hasNonZeroBbox = bbox.some((v) => Number.isFinite(v) && Math.abs(v) > 1e-9);
    const bboxLooksDegrees =
      !hasNonZeroBbox ||
      (bbox[0] >= -180.01 && bbox[2] <= 180.01 && bbox[1] >= -90.01 && bbox[3] <= 90.01);

    return {
      shapeType,
      shapeTypeName: SHAPE_TYPE_NAMES[shapeType] || `Tipe #${shapeType}`,
      isPolygon,
      isNullType,
      bbox,
      hasNonZeroBbox,
      bboxLooksDegrees,
      shxRecordCount,
      nullGeomCount,
    };
  }

  function inspectProjection(prjText, shpInfo) {
    const text = String(prjText || "").trim();
    if (!text) {
      return {
        present: false,
        name: "Tidak ada file .prj",
        isWgs84: false,
        isProjected: !shpInfo.bboxLooksDegrees,
        raw: "",
      };
    }

    const projMatch = text.match(/PROJCS\s*\[\s*"([^"]+)"/i);
    const geogMatch = text.match(/GEOGCS\s*\[\s*"([^"]+)"/i);
    const isProjected = Boolean(projMatch);
    const name = projMatch ? projMatch[1] : geogMatch ? geogMatch[1] : "CRS tidak dikenali";

    // Mirror Geoportal ShapefilePreflightService::detectProjection()
    const isWgs84 =
      !isProjected &&
      (/wgs[\s_-]*(19)?84/i.test(name) || /AUTHORITY\s*\[\s*"EPSG"\s*,\s*"4326"\s*\]/i.test(text)) &&
      !/utm|mercator|tm[\s_-]*3/i.test(name);

    return {
      present: true,
      name,
      isWgs84,
      isProjected,
      raw: text,
    };
  }

  function analyzeColumnUniqueness(values) {
    const counts = new Map();
    let emptyCount = 0;
    for (let i = 0; i < values.length; i++) {
      const norm = String(values[i] || "").trim().toUpperCase();
      if (!norm) {
        emptyCount++;
        continue;
      }
      counts.set(norm, (counts.get(norm) || 0) + 1);
    }

    let duplicateGroups = 0;
    let duplicateExtraRows = 0;
    let topDup = null;

    for (const [val, cnt] of counts.entries()) {
      if (cnt > 1) {
        duplicateGroups++;
        duplicateExtraRows += cnt - 1;
        if (!topDup || cnt > topDup.count) {
          topDup = { value: val, count: cnt };
        }
      }
    }

    return {
      total: values.length,
      nonEmpty: values.length - emptyCount,
      emptyCount,
      uniqueCount: counts.size,
      duplicateGroups,
      duplicateExtraRows,
      topDup,
      isValidUnique: emptyCount === 0 && duplicateGroups === 0 && values.length > 0,
    };
  }

  function findZipComponents(zip) {
    const entries = [];
    zip.forEach((relativePath, zipEntry) => {
      if (zipEntry.dir) return;
      if (/(^|\/)__MACOSX\//i.test(relativePath)) return;
      const baseName = relativePath.split("/").pop();
      if (!baseName || baseName.startsWith("._")) return;
      entries.push({ path: relativePath, entry: zipEntry });
    });

    const shpEntries = entries.filter((e) => /\.shp$/i.test(e.path));
    if (shpEntries.length === 0) {
      throw new Error("ZIP tidak berisi file .shp.");
    }
    if (shpEntries.length > 1) {
      throw new Error(
        `ZIP berisi ${shpEntries.length} file .shp. Masukkan tepat satu layer SHP per ZIP.`
      );
    }

    const shpPath = shpEntries[0].path;
    const stem = shpPath.slice(0, -4); // path without .shp
    const stemLower = stem.toLowerCase();
    const lastSlash = stem.lastIndexOf("/");
    const folderPrefix = lastSlash >= 0 ? stem.slice(0, lastSlash + 1) : "";
    const layerName = lastSlash >= 0 ? stem.slice(lastSlash + 1) : stem;

    function findExt(ext) {
      const target = stemLower + "." + ext.toLowerCase();
      return entries.find((e) => e.path.toLowerCase() === target) || null;
    }

    return {
      entries,
      stem,
      folderPrefix,
      layerName,
      shp: shpEntries[0],
      shx: findExt("shx"),
      dbf: findExt("dbf"),
      prj: findExt("prj"),
      cpg: findExt("cpg"),
      shpXml: findExt("shp.xml"),
    };
  }

  async function inspectShpZip(arrayBuffer, JSZipLib) {
    const JSZipImpl = JSZipLib || (typeof JSZip !== "undefined" ? JSZip : null);
    if (!JSZipImpl) {
      throw new Error("Library JSZip tidak tersedia.");
    }

    const zip = await JSZipImpl.loadAsync(arrayBuffer);
    const comp = findZipComponents(zip);

    const missing = [];
    if (!comp.shx) missing.push("SHX");
    if (!comp.dbf) missing.push("DBF");
    if (missing.length > 0) {
      throw new Error(`Komponen SHP wajib tidak ditemukan: ${missing.join(", ")}.`);
    }

    const [shpBytes, shxBytes, dbfBytes, prjText, cpgText] = await Promise.all([
      comp.shp.entry.async("uint8array"),
      comp.shx.entry.async("uint8array"),
      comp.dbf.entry.async("uint8array"),
      comp.prj ? comp.prj.entry.async("string") : Promise.resolve(""),
      comp.cpg ? comp.cpg.entry.async("string") : Promise.resolve(""),
    ]);

    const shpInfo = inspectShpAndShx(shpBytes, shxBytes);
    const prjInfo = inspectProjection(prjText, shpInfo);
    const dbf = parseDbf(dbfBytes, cpgText);

    const idBidangField = dbf.findField("id_bidang");
    const idField = dbf.findField("id");
    const activeIdField = idBidangField || idField || null;

    const idBidangStats = idBidangField
      ? analyzeColumnUniqueness(dbf.readColumnValues(idBidangField))
      : null;
    const idStats = idField ? analyzeColumnUniqueness(dbf.readColumnValues(idField)) : null;

    const nibField = dbf.findField("nib");
    const nib1Field = dbf.findField("nib_1");
    const joinCountField = dbf.findField("join_count");
    const targetFidField = dbf.findField("target_fid");
    const spatialJoinDetected = Boolean(joinCountField || targetFidField || (nibField && nib1Field));

    // Check how many duplicate ID groups have an authentic NIB.endsWith(NIB_1) owner
    let spatialJoinOwnerMatches = 0;
    if (idField && nibField && nib1Field && idStats && idStats.duplicateGroups > 0) {
      const idVals = dbf.readColumnValues(idField);
      const nibVals = dbf.readColumnValues(nibField);
      const nib1Vals = dbf.readColumnValues(nib1Field);
      const grouped = new Map();
      for (let i = 0; i < dbf.numRecords; i++) {
        const k = idVals[i].toUpperCase();
        if (!k) continue;
        if (!grouped.has(k)) grouped.set(k, []);
        grouped.get(k).push(i);
      }
      for (const idxs of grouped.values()) {
        if (idxs.length <= 1) continue;
        const hasOwner = idxs.some((i) => nib1Vals[i] && nibVals[i].endsWith(nib1Vals[i]));
        if (hasOwner) spatialJoinOwnerMatches++;
      }
    }

    // Collect sample rows (first 10 rows)
    const previewCols = [];
    for (const candidate of ["id_bidang", "id", "nib", "nib_1", "wadmpr", "wadmkk", "statbid", "luastertul"]) {
      const f = dbf.findField(candidate);
      if (f) previewCols.push(f);
    }
    if (previewCols.length < 4) {
      for (const f of dbf.fields) {
        if (!previewCols.includes(f)) previewCols.push(f);
        if (previewCols.length >= 6) break;
      }
    }

    const previewRows = [];
    const previewLimit = Math.min(10, dbf.numRecords);
    for (let i = 0; i < previewLimit; i++) {
      const row = { _row: i + 1 };
      for (const f of previewCols) {
        row[f.name] = dbf.readFieldValue(i, f);
      }
      previewRows.push(row);
    }

    return {
      layerName: comp.layerName,
      folderPrefix: comp.folderPrefix,
      stem: comp.stem,
      fileSizes: {
        shp: shpBytes.byteLength,
        shx: shxBytes.byteLength,
        dbf: dbfBytes.byteLength,
      },
      numRecords: dbf.numRecords,
      fields: dbf.fields.map((f) => ({
        name: f.name,
        type: f.type,
        length: f.length,
        decimal: f.decimal,
      })),
      cpg: String(cpgText || "").trim() || "UTF-8 (default)",
      shpInfo,
      prjInfo,
      hasIdBidang: Boolean(idBidangField),
      hasId: Boolean(idField),
      activeIdColumn: activeIdField ? activeIdField.name : null,
      idBidangStats,
      idStats,
      activeIdStats: idBidangField ? idBidangStats : idStats,
      spatialJoinDetected,
      spatialJoinOwnerMatches,
      previewColumns: previewCols.map((f) => f.name),
      previewRows,
      // internal binary references for instant conversion without re-unzipping
      _raw: {
        comp,
        shpBytes,
        shxBytes,
        dbfBytes,
        prjText,
        cpgText,
        dbf,
      },
    };
  }

  function planUniqueIds(dbf, options) {
    const mode = (options && options.mode) || "fix_id";
    const keepSpatialJoinOwner =
      options && typeof options.keepSpatialJoinOwner === "boolean"
        ? options.keepSpatialJoinOwner
        : true;

    const numRecords = dbf.numRecords;
    const idBidangField = dbf.findField("id_bidang");
    const idField = dbf.findField("id");
    const nibField = dbf.findField("nib");
    const nib1Field = dbf.findField("nib_1");

    let targetColumnName;
    let sourceField = null;

    if (mode === "add_id_bidang") {
      targetColumnName = idBidangField ? idBidangField.name : "id_bidang";
      sourceField = idBidangField || idField || null;
    } else if (mode === "regenerate_id") {
      targetColumnName = idField ? idField.name : "ID";
      sourceField = null;
    } else {
      // mode === 'fix_id'
      targetColumnName = idField ? idField.name : "ID";
      sourceField = idField || null;
    }

    const origValues = sourceField ? dbf.readColumnValues(sourceField) : new Array(numRecords).fill("");
    const nibValues = nibField ? dbf.readColumnValues(nibField) : null;
    const nib1Values = nib1Field ? dbf.readColumnValues(nib1Field) : null;

    const existingSet = new Set();
    const groups = new Map();

    if (sourceField) {
      for (let i = 0; i < numRecords; i++) {
        const norm = String(origValues[i] || "").trim().toUpperCase();
        if (!norm) continue;
        existingSet.add(norm);
        if (!groups.has(norm)) groups.set(norm, []);
        groups.get(norm).push(i);
      }
    }

    // Decide which record indices keep their original ID
    const keepIndices = new Set();
    if (sourceField) {
      for (const idxs of groups.values()) {
        if (idxs.length === 1) {
          keepIndices.add(idxs[0]);
        } else {
          let chosen = idxs[0];
          if (keepSpatialJoinOwner && nibValues && nib1Values) {
            const ownerIdx = idxs.find(
              (idx) => nib1Values[idx] && nibValues[idx].endsWith(nib1Values[idx])
            );
            if (ownerIdx !== undefined) {
              chosen = ownerIdx;
            }
          }
          keepIndices.add(chosen);
        }
      }
    }

    const finalValues = new Array(numRecords);
    const used = new Set();
    let keptCount = 0;
    let reassignedCount = 0;
    let emptyReplacedCount = 0;
    const sampleChanges = [];

    for (let i = 0; i < numRecords; i++) {
      const origNorm = String(origValues[i] || "").trim().toUpperCase();
      if (keepIndices.has(i) && origNorm && !used.has(origNorm)) {
        finalValues[i] = origNorm;
        used.add(origNorm);
        keptCount++;
      } else {
        let candidate;
        do {
          candidate = generateUuid32Hex();
        } while (used.has(candidate) || existingSet.has(candidate));
        finalValues[i] = candidate;
        used.add(candidate);
        reassignedCount++;
        if (!origNorm) emptyReplacedCount++;
        if (sampleChanges.length < 10) {
          sampleChanges.push({
            row: i + 1,
            nib: nibValues ? nibValues[i] : "",
            before: origNorm || "(kosong)",
            after: candidate,
          });
        }
      }
    }

    return {
      mode,
      targetColumnName,
      finalValues,
      stats: {
        total: numRecords,
        kept: keptCount,
        reassigned: reassignedCount,
        emptyReplaced: emptyReplacedCount,
        uniqueTotal: used.size,
      },
      sampleChanges,
    };
  }

  function writeAsciiPadded(target, offset, str, length) {
    const s = String(str || "");
    const writeLen = Math.min(s.length, length);
    for (let i = 0; i < writeLen; i++) {
      const code = s.charCodeAt(i);
      target[offset + i] = code < 128 ? code : 0x3f; // '?'
    }
    for (let i = writeLen; i < length; i++) {
      target[offset + i] = 0x20; // space padding
    }
  }

  function writeDbfWithColumn(origDbfBytes, parsedDbf, colName, values) {
    const cleanColName = String(colName).slice(0, 10);
    let maxValLen = 32;
    for (let i = 0; i < values.length; i++) {
      if (values[i].length > maxValLen) maxValLen = values[i].length;
    }
    const requiredLen = Math.min(254, Math.max(32, maxValLen));

    const existingField = parsedDbf.findField(cleanColName);
    const now = new Date();
    const yy = now.getFullYear() - 1900;
    const mm = now.getMonth() + 1;
    const dd = now.getDate();

    // Fast path: existing Character field already wide enough — edit in place!
    if (existingField && existingField.type === "C" && existingField.length >= requiredLen) {
      const out = new Uint8Array(origDbfBytes.byteLength);
      out.set(origDbfBytes);
      out[1] = yy & 0xff;
      out[2] = mm & 0xff;
      out[3] = dd & 0xff;

      for (let i = 0; i < parsedDbf.numRecords; i++) {
        const recStart = parsedDbf.headerLength + i * parsedDbf.recordLength;
        writeAsciiPadded(out, recStart + existingField.offset, values[i], existingField.length);
      }
      return out;
    }

    // Rebuild DBF cleanly (either widening an existing column or appending a new column)
    const newFields = [];
    let replacedExisting = false;
    for (const f of parsedDbf.fields) {
      if (existingField && f === existingField) {
        newFields.push({
          name: f.name,
          type: "C",
          length: Math.max(36, requiredLen),
          decimal: 0,
          sourceField: null, // populated from values[]
          isTarget: true,
        });
        replacedExisting = true;
      } else {
        newFields.push({
          name: f.name,
          type: f.type,
          length: f.length,
          decimal: f.decimal,
          sourceField: f,
          isTarget: false,
        });
      }
    }

    if (!replacedExisting) {
      newFields.push({
        name: cleanColName,
        type: "C",
        length: Math.max(36, requiredLen),
        decimal: 0,
        sourceField: null,
        isTarget: true,
      });
    }

    const newHeaderLength = 32 + newFields.length * 32 + 1;
    let newRecordLength = 1; // deletion flag
    for (const f of newFields) {
      f.newOffset = newRecordLength;
      newRecordLength += f.length;
    }

    const totalSize = newHeaderLength + parsedDbf.numRecords * newRecordLength + 1; // +1 for 0x1A EOF
    const out = new Uint8Array(totalSize);
    const outView = new DataView(out.buffer);

    // Copy base 32-byte header metadata, update date/lengths
    out.set(origDbfBytes.subarray(0, 32), 0);
    out[1] = yy & 0xff;
    out[2] = mm & 0xff;
    out[3] = dd & 0xff;
    outView.setUint32(4, parsedDbf.numRecords, true);
    outView.setUint16(8, newHeaderLength, true);
    outView.setUint16(10, newRecordLength, true);

    // Write field descriptors
    for (let idx = 0; idx < newFields.length; idx++) {
      const f = newFields[idx];
      const pos = 32 + idx * 32;
      if (f.sourceField) {
        // Preserve original descriptor bytes verbatim
        out.set(
          origDbfBytes.subarray(f.sourceField.descriptorOffset, f.sourceField.descriptorOffset + 32),
          pos
        );
      } else {
        for (let k = 0; k < Math.min(10, f.name.length); k++) {
          out[pos + k] = f.name.charCodeAt(k) & 0x7f;
        }
        out[pos + 11] = f.type.charCodeAt(0);
        out[pos + 16] = f.length & 0xff;
        out[pos + 17] = f.decimal & 0xff;
      }
    }
    out[newHeaderLength - 1] = 0x0d; // header terminator

    // Copy records preserving every untouched field byte-for-byte
    for (let i = 0; i < parsedDbf.numRecords; i++) {
      const srcRecStart = parsedDbf.headerLength + i * parsedDbf.recordLength;
      const dstRecStart = newHeaderLength + i * newRecordLength;

      // Deletion flag (normally 0x20)
      out[dstRecStart] =
        srcRecStart < origDbfBytes.byteLength ? origDbfBytes[srcRecStart] : 0x20;

      for (const f of newFields) {
        if (f.isTarget) {
          writeAsciiPadded(out, dstRecStart + f.newOffset, values[i], f.length);
        } else {
          const sf = f.sourceField;
          out.set(
            origDbfBytes.subarray(srcRecStart + sf.offset, srcRecStart + sf.offset + sf.length),
            dstRecStart + f.newOffset
          );
        }
      }
    }

    out[totalSize - 1] = 0x1a; // dBASE EOF
    return out;
  }

  /**
   * Rewrites selected existing Character (C) columns of a DBF.
   * updates: [{ field, values }] where `field` comes from parseDbf().fields and
   * `values[i]` is the new ASCII string for row i, or null/undefined to keep the
   * original bytes untouched. Columns are widened (max 254) only when a new
   * value does not fit; every other byte of the table is preserved verbatim.
   */
  function rewriteDbfColumns(origDbfBytes, parsedDbf, updates) {
    const plan = new Map();
    for (const u of updates) {
      if (!u || !u.field) continue;
      if (u.field.type !== "C") {
        throw new Error(`Kolom ${u.field.name} bertipe ${u.field.type}, bukan teks (C).`);
      }
      let maxLen = 0;
      for (let i = 0; i < parsedDbf.numRecords; i++) {
        const v = u.values[i];
        if (v != null && v.length > maxLen) maxLen = v.length;
      }
      if (maxLen > 254) {
        throw new Error(`Nilai baru untuk kolom ${u.field.name} melebihi 254 karakter.`);
      }
      plan.set(u.field, { values: u.values, length: Math.max(u.field.length, maxLen) });
    }

    const now = new Date();
    const stampDate = (out) => {
      out[1] = (now.getFullYear() - 1900) & 0xff;
      out[2] = (now.getMonth() + 1) & 0xff;
      out[3] = now.getDate() & 0xff;
    };

    const needsWiden = [...plan.entries()].some(([f, p]) => p.length > f.length);

    if (!needsWiden) {
      const out = new Uint8Array(origDbfBytes.byteLength);
      out.set(origDbfBytes);
      stampDate(out);
      for (const [f, p] of plan.entries()) {
        for (let i = 0; i < parsedDbf.numRecords; i++) {
          const v = p.values[i];
          if (v == null) continue;
          const recStart = parsedDbf.headerLength + i * parsedDbf.recordLength;
          writeAsciiPadded(out, recStart + f.offset, v, f.length);
        }
      }
      return out;
    }

    const newFields = parsedDbf.fields.map((f) => {
      const p = plan.get(f);
      return { src: f, length: p ? p.length : f.length, plan: p || null };
    });
    const newHeaderLength = 32 + newFields.length * 32 + 1;
    let newRecordLength = 1;
    for (const nf of newFields) {
      nf.newOffset = newRecordLength;
      newRecordLength += nf.length;
    }
    const totalSize = newHeaderLength + parsedDbf.numRecords * newRecordLength + 1;
    const out = new Uint8Array(totalSize);
    const outView = new DataView(out.buffer);

    out.set(origDbfBytes.subarray(0, 32), 0);
    stampDate(out);
    outView.setUint32(4, parsedDbf.numRecords, true);
    outView.setUint16(8, newHeaderLength, true);
    outView.setUint16(10, newRecordLength, true);

    newFields.forEach((nf, idx) => {
      const pos = 32 + idx * 32;
      out.set(origDbfBytes.subarray(nf.src.descriptorOffset, nf.src.descriptorOffset + 32), pos);
      out[pos + 16] = nf.length & 0xff;
    });
    out[newHeaderLength - 1] = 0x0d;

    for (let i = 0; i < parsedDbf.numRecords; i++) {
      const srcRec = parsedDbf.headerLength + i * parsedDbf.recordLength;
      const dstRec = newHeaderLength + i * newRecordLength;
      out[dstRec] = srcRec < origDbfBytes.byteLength ? origDbfBytes[srcRec] : 0x20;
      for (const nf of newFields) {
        const v = nf.plan ? nf.plan.values[i] : null;
        if (v != null) {
          writeAsciiPadded(out, dstRec + nf.newOffset, v, nf.length);
        } else {
          const s = srcRec + nf.src.offset;
          out.set(origDbfBytes.subarray(s, s + nf.src.length), dstRec + nf.newOffset);
          out.fill(0x20, dstRec + nf.newOffset + nf.src.length, dstRec + nf.newOffset + nf.length);
        }
      }
    }
    out[totalSize - 1] = 0x1a;
    return out;
  }

  /**
   * Builds a minimal dBASE III (.dbf) containing ONLY the unique ID column,
   * making *_baseline.zip drastically smaller and faster to import into baseline_features.
   */
  function writeIdOnlyDbf(numRecords, colName, values, ldid) {
    const cleanColName = String(colName).slice(0, 10);
    let maxValLen = 32;
    for (let i = 0; i < values.length; i++) {
      if (values[i].length > maxValLen) maxValLen = values[i].length;
    }
    const fieldLen = Math.min(254, Math.max(36, maxValLen));
    const headerLength = 32 + 32 + 1; // 65 bytes
    const recordLength = 1 + fieldLen;
    const totalSize = headerLength + numRecords * recordLength + 1; // +1 EOF

    const out = new Uint8Array(totalSize);
    const view = new DataView(out.buffer);
    const now = new Date();

    out[0] = 0x03; // dBASE III without memo
    out[1] = (now.getFullYear() - 1900) & 0xff;
    out[2] = (now.getMonth() + 1) & 0xff;
    out[3] = now.getDate() & 0xff;
    view.setUint32(4, numRecords, true);
    view.setUint16(8, headerLength, true);
    view.setUint16(10, recordLength, true);
    out[29] = typeof ldid === "number" ? ldid : 0x00;

    // Single field descriptor at offset 32
    for (let k = 0; k < Math.min(10, cleanColName.length); k++) {
      out[32 + k] = cleanColName.charCodeAt(k) & 0x7f;
    }
    out[32 + 11] = "C".charCodeAt(0);
    out[32 + 16] = fieldLen & 0xff;
    out[32 + 17] = 0;
    out[headerLength - 1] = 0x0d; // header terminator

    for (let i = 0; i < numRecords; i++) {
      const recStart = headerLength + i * recordLength;
      out[recStart] = 0x20; // active record
      writeAsciiPadded(out, recStart + 1, values[i], fieldLen);
    }

    out[totalSize - 1] = 0x1a; // EOF
    return out;
  }

  /**
   * Builds a valid ESRI Shapefile (.shp + .shx) with header Shape Type = Polygon (5)
   * and every record encoded as Null Shape (type 0, 4 bytes content = 12 bytes/record).
   * Matches `ogr2ogr -f "ESRI Shapefile" -nlt POLYGON -sql "SELECT ..., CAST(NULL AS BLOB) AS geometry"`
   * tested by Geoportal's KompilasiUnggahBidangTest & ShapefilePreflightService.
   */
  function buildNullShapeFiles(numRecords) {
    const shpByteLen = 100 + numRecords * 12;
    const shxByteLen = 100 + numRecords * 8;

    const shp = new Uint8Array(shpByteLen);
    const shpView = new DataView(shp.buffer);
    shpView.setInt32(0, 9994, false); // file code
    shpView.setInt32(24, shpByteLen / 2, false); // length in 16-bit words
    shpView.setInt32(28, 1000, true); // version
    shpView.setInt32(32, 5, true); // Polygon shape type

    const shx = new Uint8Array(shxByteLen);
    const shxView = new DataView(shx.buffer);
    shxView.setInt32(0, 9994, false);
    shxView.setInt32(24, shxByteLen / 2, false);
    shxView.setInt32(28, 1000, true);
    shxView.setInt32(32, 5, true);

    for (let i = 0; i < numRecords; i++) {
      const shpPos = 100 + i * 12;
      shpView.setInt32(shpPos, i + 1, false); // 1-based record number (BE)
      shpView.setInt32(shpPos + 4, 2, false); // content length = 2 words = 4 bytes (BE)
      shpView.setInt32(shpPos + 8, 0, true); // Shape Type 0 = Null Shape (LE)

      const shxPos = 100 + i * 8;
      shxView.setInt32(shxPos, 50 + i * 6, false); // offset in 16-bit words (BE)
      shxView.setInt32(shxPos + 4, 2, false); // content length = 2 words (BE)
    }

    return { shp, shx };
  }

  async function buildOutputZips(inspection, options, JSZipLib) {
    const JSZipImpl = JSZipLib || (typeof JSZip !== "undefined" ? JSZip : null);
    if (!JSZipImpl) {
      throw new Error("Library JSZip tidak tersedia.");
    }

    const opts = options || {};
    const generateBaseline = opts.generateBaseline !== false;
    const generateNoGeom = opts.generateNoGeom !== false;
    const generateFull = opts.generateFull === true; // SHP lengkap: geometri + seluruh atribut
    const baselineIdOnly = opts.baselineIdOnly !== false; // default: true (geometri + ID saja)
    const outputType = opts.outputType || "uint8array"; // 'blob' in browser, 'uint8array' in Node
    const onProgress = typeof opts.onProgress === "function" ? opts.onProgress : function () {};

    const raw = inspection._raw;
    onProgress("Menyiapkan ID unik untuk setiap bidang...", 15);
    const idPlan = planUniqueIds(raw.dbf, opts);

    let fullDbfBytes = null;
    let baselineDbfBytes = null;

    if (generateNoGeom || generateFull || (generateBaseline && !baselineIdOnly)) {
      onProgress("Menulis ulang tabel atribut lengkap (.dbf)...", 35);
      fullDbfBytes = writeDbfWithColumn(
        raw.dbfBytes,
        raw.dbf,
        idPlan.targetColumnName,
        idPlan.finalValues
      );
    }

    if (generateBaseline) {
      if (baselineIdOnly) {
        onProgress("Membuat tabel .dbf ringkas (hanya kolom ID) untuk Baseline...", 45);
        baselineDbfBytes = writeIdOnlyDbf(
          raw.dbf.numRecords,
          idPlan.targetColumnName,
          idPlan.finalValues,
          raw.dbf.ldid
        );
      } else {
        baselineDbfBytes = fullDbfBytes;
      }
    }

    const baseLayerName = inspection.layerName;
    const cpgContent = raw.cpgText && raw.cpgText.trim() ? raw.cpgText : "UTF-8";
    const prjHasEpsg4326 = /AUTHORITY\s*\[\s*"EPSG"\s*,\s*"4326"\s*\]/i.test(raw.prjText || "");
    const prjForNoGeom = inspection.prjInfo.isWgs84 && prjHasEpsg4326 ? raw.prjText : WGS84_PRJ;
    const prjForBaseline = raw.prjText || WGS84_PRJ;
    const xmlContent = raw.comp.shpXml ? await raw.comp.shpXml.entry.async("uint8array") : null;

    let baselineZip = null;
    let baselineFileName = null;
    let baselineSize = 0;

    if (generateBaseline) {
      onProgress("Mengemas ZIP Baseline (dengan geometri)...", 60);
      const zBase = new JSZipImpl();
      const baseStem = `${baseLayerName}_baseline`;
      zBase.file(`${baseStem}.shp`, raw.shpBytes);
      zBase.file(`${baseStem}.shx`, raw.shxBytes);
      zBase.file(`${baseStem}.dbf`, baselineDbfBytes);
      zBase.file(`${baseStem}.prj`, prjForBaseline);
      zBase.file(`${baseStem}.cpg`, cpgContent);
      if (xmlContent && !baselineIdOnly) {
        zBase.file(`${baseStem}.shp.xml`, xmlContent);
      }
      baselineZip = await zBase.generateAsync({
        type: outputType,
        compression: "DEFLATE",
        compressionOptions: { level: 6 },
      });
      baselineFileName = `${baseStem}.zip`;
      baselineSize = baselineZip.size !== undefined ? baselineZip.size : baselineZip.byteLength;
    }

    let noGeomZip = null;
    let noGeomFileName = null;
    let noGeomSize = 0;

    if (generateNoGeom) {
      onProgress("Mengemas ZIP Kompilasi Tanpa Geometri (no_geom)...", 82);
      const { shp: nullShp, shx: nullShx } = buildNullShapeFiles(raw.dbf.numRecords);
      const zNoGeom = new JSZipImpl();
      const noGeomStem = `${baseLayerName}_no_geom`;
      zNoGeom.file(`${noGeomStem}.shp`, nullShp);
      zNoGeom.file(`${noGeomStem}.shx`, nullShx);
      zNoGeom.file(`${noGeomStem}.dbf`, fullDbfBytes);
      zNoGeom.file(`${noGeomStem}.prj`, prjForNoGeom);
      zNoGeom.file(`${noGeomStem}.cpg`, cpgContent);
      noGeomZip = await zNoGeom.generateAsync({
        type: outputType,
        compression: "DEFLATE",
        compressionOptions: { level: 6 },
      });
      noGeomFileName = `${noGeomStem}.zip`;
      noGeomSize = noGeomZip.size !== undefined ? noGeomZip.size : noGeomZip.byteLength;
    }

    let fullZip = null;
    let fullFileName = null;
    let fullSize = 0;

    if (generateFull) {
      onProgress("Mengemas ZIP SHP lengkap (geometri + atribut)...", 92);
      const zFull = new JSZipImpl();
      const fullStem = `${baseLayerName}_lengkap`;
      zFull.file(`${fullStem}.shp`, raw.shpBytes);
      zFull.file(`${fullStem}.shx`, raw.shxBytes);
      zFull.file(`${fullStem}.dbf`, fullDbfBytes);
      zFull.file(`${fullStem}.prj`, prjForBaseline);
      zFull.file(`${fullStem}.cpg`, cpgContent);
      if (xmlContent) zFull.file(`${fullStem}.shp.xml`, xmlContent);
      fullZip = await zFull.generateAsync({
        type: outputType,
        compression: "DEFLATE",
        compressionOptions: { level: 6 },
      });
      fullFileName = `${fullStem}.zip`;
      fullSize = fullZip.size !== undefined ? fullZip.size : fullZip.byteLength;
    }

    onProgress("Selesai!", 100);

    return {
      idPlan,
      baselineIdOnly,
      baselineDbfSize: baselineDbfBytes ? baselineDbfBytes.byteLength : 0,
      fixedDbfSize: fullDbfBytes ? fullDbfBytes.byteLength : 0,
      baseline: generateBaseline
        ? {
            fileName: baselineFileName,
            data: baselineZip,
            size: baselineSize,
          }
        : null,
      noGeom: generateNoGeom
        ? {
            fileName: noGeomFileName,
            data: noGeomZip,
            size: noGeomSize,
          }
        : null,
      full: generateFull
        ? {
            fileName: fullFileName,
            data: fullZip,
            size: fullSize,
          }
        : null,
    };
  }

  return {
    WGS84_PRJ,
    inspectShpZip,
    buildOutputZips,
    parseDbf,
    writeDbfWithColumn,
    rewriteDbfColumns,
    writeIdOnlyDbf,
    buildNullShapeFiles,
    planUniqueIds,
    analyzeColumnUniqueness,
    inspectProjection,
    generateUuid32Hex,
  };
});
