#!/usr/bin/env bash
# Downloads the raw data (about 115 MB) into the folder given as $1
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); out=${1:?usage: fetch.sh <raw dir>}; mkdir -p "$out/lidar"
curl -fsS -A "campus-3d-prototype/0.1" --data-urlencode "data@$here/area.overpassql" https://overpass-api.de/api/interpreter -o "$out/area.json"
curl -fsS -A "campus-3d-prototype/0.1" --data-urlencode "data@$here/nearby.overpassql" https://overpass-api.de/api/interpreter -o "$out/nearby.json"
curl -fsS -A "campus-3d-prototype/0.1" --data-urlencode "data@$here/indoor.overpassql" https://overpass-api.de/api/interpreter -o "$out/indoor.json"
mkdir -p "$out/plans"
for p in assets/visit/campus-maps/{sbgroundforweb,sbfloor1forweb,sbfloor2forweb,sbfloor3forweb,sbbasement2forweb,kblevel1forweb,kblevel2forweb,kblevel4uforweb}.pdf core-assets/maps/Floor-plans/Strand-campus/Kings-Building/Kings-Building-GF-D.pdf library/assets/floor-plans/maughan-all-floors.pdf; do
  curl -fsSL "https://www.kcl.ac.uk/$p" -o "$out/plans/$(basename "$p")"
done
get() { curl -fsS --retry 2 -G "https://environment.data.gov.uk/spatialdata/$2/wcs" -d service=WCS -d version=2.0.1 -d request=GetCoverage \
  --data-urlencode "coverageId=$3" -d format=image/tiff --data-urlencode "subset=E($4,$5)" --data-urlencode "subset=N(179050,181450)" -o "$out/lidar/$1_$4.tif"; }
pids=()
for r in "530200 531725" "531725 533250"; do
  get dtm lidar-composite-digital-terrain-model-dtm-1m 13787b9a-26a4-4775-8523-806d13af58fc__Lidar_Composite_Elevation_DTM_1m $r & pids+=($!)
  get fz lidar-composite-digital-surface-model-first-return-dsm-1m df4e3ec3-315e-48aa-aaaf-b5ae74d7b2bb__Lidar_Composite_Elevation_FZ_DSM_1m $r & pids+=($!)
  get lz lidar-composite-digital-surface-model-last-return-dsm-1m 9ba4d5ac-d596-445a-9056-dae3ddec0178__Lidar_Composite_Elevation_LZ_DSM_1m $r & pids+=($!)
done
for p in "${pids[@]}"; do wait "$p"; done
