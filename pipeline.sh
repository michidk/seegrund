#!/bin/sh
# Reproducible build for one lake: ./pipeline.sh lakes/<slug>.json -> output/<slug>/. Steps are idempotent; downloads are cached under source/.
L=${1:?usage: ./pipeline.sh lakes/<slug>.json}
set -e
PY=.venv/bin/python
if grep -q '"bathy"' $L; then
  $PY -I build_lake_grid.py $L                             # measured survey grid (swissBATHY3D) -> lake_mesh.json/.obj (Delatin, inferred faces last)
else
  [ -f source/dtk50.gpkg ] || $PY -I extract.py        # DTK50 Vektor GeoPackage (3 GB) streamed from the LDBV zip
  $PY -I build_lake_mesh.py $L                             # water contours -> lake_mesh.json/.obj (TIN between adjacent contours only)
fi
$PY -I build_terrain.py $L                                 # DGM5 or swissALTI3D tiles -> terrain.json / terrain_embed.json (lake blanked)
$PY -I build_texture.py $L                                 # DOP40 or SWISSIMAGE WMS -> tex/ tiles + land masks, water.jpg, terrain_embed.jpg
$PY -I build_pois.py $L                                    # OSM POIs via Overpass -> pois.json
$PY -I build_osm.py $L                                     # OSM buildings, single trees, woodland fill via Overpass -> osm.json
$PY -I build_pages.py $L                                   # templates -> output/<slug>/*.html, app.json, output/lakes.json
# simplified tree models for 650 m to 1.2 km from the camera (meshoptimizer gltfpack: 30 % of the triangles, seams ignored)
for t in european-beech norway-spruce scots-pine silver-birch white-willow black-alder hazel-shrub reed-clump; do
  [ -f assets/models/$t-lod.glb ] || bunx gltfpack@0.22.0 -i assets/models/$t.glb -o assets/models/$t-lod.glb -si 0.3 -sa -noq
done
mkdir -p output/models && cp assets/models/*.glb output/models/  # Sticks & Clay models (trees, shore objects)
(cd app && bun install --frozen-lockfile && bun run build)  # Babylon.js viewer -> output/app/
