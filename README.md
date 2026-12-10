# Thailand Monitoring – VIIRS Nightfire & Boat Detections

This repository collects and publishes daily alert products for Thailand from the Earth Observation Group (EOG), Colorado School of Mines.

Data viewer: https://racorus.github.io/EOG-Product-Thailand/

## Products

| Type | Product folder | EOG alert | What it contains |
|---|---|---|---|
| **VBD** – VIIRS Boat Detections | `regional` | Thailand Regional | Boats and offshore lights detected at night (VIIRS Day/Night Band) in the seas around Thailand. File tag `tha-all`. |
| **VBD** – VIIRS Boat Detections | `marine-parks` | Marine National Parks | The same boat detections, limited to Thailand's Marine National Parks. File tag `tha-nprk`. |
| **VNF** – VIIRS Nightfire | `all-thailand` | Thailand All Region | Night-time thermal anomalies / active fires (SWIR/LWIR) over all of Thailand. File tag `tha-all` (EOG may also use `thai-all`). |
| **VNF** – VIIRS Nightfire | `national-parks` | National Parks | Nightfire detections inside Thailand's National Parks. File tag `thai-nprk`. |

Each product per day can have:
- `*.csv` – detection table (location, time, radiance/temperature, satellite pass …)
- `*.kmz` – Google Earth overlay
- `*.png` – map image from the alert email (`*_mrk_YYYYMMDD.png` or `*_cov_YYYYMMDD.png`)

Satellites: Suomi NPP (`npp`) and NOAA-20 / JPSS-1 (`j01`), VIIRS sensor. The satellite code is part of the CSV/KMZ file name, e.g. `VBD_npp_d20260424_…`.

## Folder structure

Files are stored by **data date** (the date in the file name, `dYYYYMMDD` for CSV/KMZ and `_YYYYMMDD` for images), not the day they were uploaded. Original EOG file names are kept.

```text
EOG-Product-Thailand/
├── data/
│   ├── VBD/
│   │   ├── regional/<YYYY>/<YYYY-MM-DD>/        ← VBD Thailand Regional
│   │   └── marine-parks/<YYYY>/<YYYY-MM-DD>/    ← VBD Marine National Parks
│   └── VNF/
│       ├── all-thailand/<YYYY>/<YYYY-MM-DD>/    ← VNF Thailand All Region
│       └── national-parks/<YYYY>/<YYYY-MM-DD>/  ← VNF National Parks
├── catalog/files.csv          ← one row per data file
├── scripts/
│   ├── build_catalog.py       ← rebuilds catalog/files.csv from data/
│   └── migrate_layout.py      ← one-off move from the old upload-day layout
├── index.html                 ← GitHub Pages data viewer
└── README.md
```

Example: `data/VBD/regional/2026/2026-04-24/VBD_npp_d20260424_tha-khm_noaa_ops_v23.tha-all.csv`

## Catalog

`catalog/files.csv` lists every file under `data/`:

| Column | Meaning |
|---|---|
| `data_date` | Data date, `YYYY-MM-DD` |
| `type` | `VBD` or `VNF` |
| `product` | `regional`, `marine-parks`, `all-thailand`, `national-parks` |
| `satellite` | `npp`, `j01`, … from the file name (empty for images) |
| `kind` | `csv`, `kmz` or `image` |
| `path` | Path in this repository |
| `bytes` | File size |

Rebuild it after adding files (Python 3, standard library only):

```bash
python3 scripts/build_catalog.py
```

Load it for processing, for example with pandas:

```python
import pandas as pd
base = "https://raw.githubusercontent.com/racorus/EOG-Product-Thailand/main/"
cat = pd.read_csv(base + "catalog/files.csv")
csvs = cat[(cat.type == "VBD") & (cat.product == "regional") & (cat.kind == "csv")]
boats = pd.concat([pd.read_csv(base + p).assign(data_date=d) for p, d in zip(csvs.path, csvs.data_date)])
```

## How to use

- **Browse:** open the data viewer, pick VNF or VBD, optionally a product, then a date. CSV files can be previewed as a table; all files can be downloaded.
- **Google Earth:** download the `.kmz` and open it in Google Earth Pro or Google Earth web.
- **Analysis:** use `catalog/files.csv` to select files by date, product or satellite.

## Data pipeline

An n8n workflow watches Gmail for EOG alert emails (`eog@mines.edu`):
1. It reads the CSV and KMZ download links from the email body.
2. It downloads the files and uploads them to this repository; new files belong under `data/<TYPE>/<product>/<YYYY>/<YYYY-MM-DD>/` (data date), then `scripts/build_catalog.py` refreshes the catalog.
3. Images attached to the email are saved next to the data files.

**Note:** the download links in EOG alert emails expire after **14 days**. Files that were not downloaded within that time cannot be recovered from the email.

## Data source

- **Provider:** Earth Observation Group (EOG), Colorado School of Mines
- **Products:** VIIRS Boat Detections (VBD) and VIIRS Nightfire (VNF)
- **Sensor:** VIIRS on Suomi NPP and NOAA-20
