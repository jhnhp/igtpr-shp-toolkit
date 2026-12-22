#!/usr/bin/env python3
"""Bangun assets/wilayah-ref.js dari tabel acuan wilayah_kabupaten_kotas.xlsx.

Pemakaian:
    python3 scripts/build-wilayah-ref.py [path/ke/wilayah_kabupaten_kotas.xlsx]

Kolom yang dibaca: kode_provinsi, nama_provinsi, nama, kode.
Baris tanpa kode provinsi dilewati. Entri khusus "Di Luar Garis Pantai"
(untuk bidang di laut/perairan) selalu ditambahkan dengan kode seperti di
Directus produksi: provinsi "0", kabupaten/kota "00.00".
"""
import json
import sys
from pathlib import Path

import openpyxl

DEFAULT_SRC = Path("/home/jhn/projects/SPPR/Mitraeka/IGTPR-2025/wilayah_kabupaten_kotas.xlsx")
LUAR_GARIS_PANTAI = "Di Luar Garis Pantai"
LGP_KODE_PROV = "0"
LGP_KODE_KAB = "00.00"

OUT = Path(__file__).resolve().parent.parent / "assets" / "wilayah-ref.js"


def main() -> None:
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_SRC
    ws = openpyxl.load_workbook(src, read_only=True).active
    rows = ws.iter_rows(values_only=True)
    header = [str(h).strip() for h in next(rows)]
    col = {name: header.index(name) for name in ("kode_provinsi", "nama_provinsi", "nama", "kode")}

    provinsi = {LGP_KODE_PROV: LUAR_GARIS_PANTAI}
    kabkota = [[LGP_KODE_KAB, LGP_KODE_PROV, LUAR_GARIS_PANTAI]]
    for r in rows:
        kode_prov, nama_prov, nama, kode = (r[col[k]] for k in ("kode_provinsi", "nama_provinsi", "nama", "kode"))
        if str(nama or "").strip().lower() == LUAR_GARIS_PANTAI.lower():
            continue  # sudah ditambahkan di atas
        if not kode_prov or not nama_prov or not nama or not kode:
            continue
        kode_prov, nama_prov, nama, kode = (str(v).strip() for v in (kode_prov, nama_prov, nama, kode))
        prev = provinsi.setdefault(kode_prov, nama_prov)
        if prev != nama_prov:
            raise SystemExit(f"Nama provinsi tidak konsisten untuk kode {kode_prov}: {prev!r} vs {nama_prov!r}")
        kabkota.append([kode, kode_prov, nama])

    kabkota.sort(key=lambda k: k[0])
    prov_list = [[k, provinsi[k]] for k in sorted(provinsi, key=lambda k: (k != LGP_KODE_PROV, k))]

    body = (
        "/* AUTO-GENERATED oleh scripts/build-wilayah-ref.py — jangan edit manual.\n"
        f" * Sumber: {src.name} ({len(prov_list)} provinsi, {len(kabkota)} kabupaten/kota).\n"
        " * provinsi: [kode, nama]  ·  kabkota: [kode, kode_provinsi, nama]\n"
        " */\n"
        "(function (root, data) {\n"
        '  if (typeof module === "object" && module.exports) module.exports = data;\n'
        "  else root.WilayahRef = data;\n"
        '})(typeof self !== "undefined" ? self : this, {\n'
        f'  sumber: {json.dumps(src.name)},\n'
        f"  provinsi: {json.dumps(prov_list, ensure_ascii=False)},\n"
        "  kabkota: [\n"
        + ",\n".join("    " + json.dumps(k, ensure_ascii=False) for k in kabkota)
        + "\n  ],\n});\n"
    )
    OUT.write_text(body, encoding="utf-8")
    print(f"Ditulis {OUT} — {len(prov_list)} provinsi, {len(kabkota)} kabupaten/kota")


if __name__ == "__main__":
    main()
