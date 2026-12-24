<p align="center">
  <img src="docs/assets/hero.jpg" width="800" alt="Seegrund viewer: the Walchensee basin seen from above, with depth-coloured lake bed under the water surface and orthophoto-draped mountains around it">
</p>

<h1 align="center">Seegrund</h1>

<p align="center">
  <b>Walk, fly and dive through the beds of 22 Bavarian and 22 Swiss lakes, built only from official open survey data.</b><br>
  Lake-bed contours, laser-scanned terrain and aerial photos become a browser 3D scene that keeps measured and inferred depths apart.
</p>

<p align="center">
  <a href="https://michidk.github.io/seegrund/"><b>Open the viewer</b></a> ·
  <a href="https://michidk.github.io/seegrund/app/data.html">Raw data</a> ·
  <a href="https://michidk.github.io/seegrund/app/spec.html">Data spec</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#the-viewer">The viewer</a> ·
  <a href="#lakes">Lakes</a> ·
  <a href="#what-is-measured-and-what-is-inferred">Measured vs. inferred</a> ·
  <a href="#another-lake">Add a lake</a>
</p>

<br>
<p align="center"><img src="docs/assets/separator.svg" width="800" alt=""></p>

Seegrund turns the Bavarian surveying office's open data into a 3D model per lake: the underwater contour lines of the DTK50 topographic map become a triangulated lake bed, DGM5 laser-scan terrain becomes the land around it, and DOP40 orthophotos cover it. OpenStreetMap adds places, buildings, piers and woodland as decoration. Each lake is one config file in `lakes/`, and one script builds it.

The lake bed is only as detailed as the map's contour lines. Nothing is invented between them: every bed vertex lies on a contour or on the shoreline, and anything interpolated is counted and can be tinted in the viewer.

## Quick start

The viewer runs at **<https://michidk.github.io/seegrund/>**. Every push to `main` rebuilds and deploys it to GitHub Pages.

The processed data for all lakes is committed in `output/<slug>/`, so running the viewer locally only needs [Bun](https://bun.sh):

```sh
cd app && bun install && bun run build && cd ..
mkdir -p output/models && cp assets/models/*.glb output/models/
python3 serve.py 8000 output
```

Open <http://localhost:8000/app/?lake=walchensee>. Any static file server works in place of `serve.py`. Orthophotos are not stored in the repository: the viewer loads them from the LDBV WMS while you look around, and the browser caches them.

Rebuilding a lake's data needs Python 3 with `numpy`, `scipy`, `shapely`, `pyproj`, `requests` and `pillow` in `.venv/`:

```sh
python3 -m venv .venv && .venv/bin/pip install numpy scipy shapely pyproj requests pillow
./pipeline.sh lakes/walchensee.json
```

The first build streams the DTK50 GeoPackage (about 3 GB) out of the LDBV archive into `source/` and downloads the DGM5 tiles for the lake; later builds reuse them.

## The viewer

<table align="center">
  <tr>
    <th align="center">Flycam</th>
    <th align="center">Dive</th>
  </tr>
  <tr>
    <td align="center"><img src="docs/assets/flycam.jpg" width="390" alt="Flycam view over a Walchensee peninsula with houses and trees, mountains mirrored in the lake"></td>
    <td align="center"><img src="docs/assets/dive.jpg" width="390" alt="Dive view at 5 m depth: lit lake bed with rocks and white contour lines sloping into deeper water"></td>
  </tr>
</table>

The viewer is a Babylon.js app in `app/`, built to `output/app/`. It has three views, selected in the top bar or with `?view=orbit|fp|dive`:

- **Orbit** circles the whole lake with the bed coloured by depth. Contour lines, depth labels, places and dive spots can be switched on and off, and inferred or flat triangles can be tinted.
- **Flycam** starts in the air above the shore. <kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> move, <kbd>Space</kbd> and <kbd>Ctrl</kbd> climb and sink, <kbd>Shift</kbd> is fast. Clicking the mini map teleports there.
- **Dive** walks and swims at real scale, with adjustable underwater visibility (`?vis=`) and a torch on <kbd>F</kbd>.

`?ve=1…4` exaggerates the vertical scale. The **Quality** setting (Low, Medium, High) sets how many trees and houses are drawn as models, woodland density, resolution and effects; the browser remembers it, and `?q=` overrides it.

<br>
<p align="center"><img src="docs/assets/separator.svg" width="800" alt=""></p>

## Lakes

Depth is the water level minus the deepest contour line on the map, so the real deepest point can be a few metres deeper. Water levels are the DGM5 mean over the lake polygon, not gauge readings; each config records its source in `water_level_source`.

| Lake | Water level (m NHN) | Deepest contour | Contour interval |
| --- | ---: | ---: | ---: |
| Königssee | 603.2 | 183 m | 20 m |
| Walchensee | 800.6 | 181 m | 20 m |
| Starnberger See | 584.1 | 124 m | 10 m |
| Ammersee | 532.8 | 73 m | 10 m |
| Chiemsee | 518.0 | 68 m | 10 m |
| Tegernsee | 725.3 | 65 m | 20 m |
| Kochelsee | 598.5 | 58 m | 20 m |
| Alpsee (Schwangau) | 815.0 | 55 m | 20 m |
| Obersee | 613.8 | 44 m | 10 m |
| Schliersee | 776.7 | 37 m | 20 m |
| Eibsee | 972.7 | 33 m | 20 m |
| Langbürgner See | 530.1 | 30 m | 10 m |
| Wörthsee | 560.3 | 30 m | 10 m |
| Staffelsee | 648.6 | 29 m | 20 m |
| Großer Brombachsee | 408.3 | 28 m | 10 m |
| Großer Ostersee | 588.0 | 28 m | 20 m |
| Rottachsee | 847.7 | 28 m | 10 m |
| Waginger See | 441.9 | 22 m | 10 m |
| Simssee | 469.9 | 20 m | 10 m |
| Pilsensee | 534.3 | 14 m | 10 m |
| Seehamer See | 652.8 | 13 m | 10 m |
| Riegsee | 655.4 | 5 m | one contour |

Riegsee has a single contour line, so most of its bed is an inferred shelf. Land without DGM5 data (Austria, at Eibsee and Alpsee) is left open rather than filled.

### Swiss lakes

The 22 Swiss lakes are built from a measured survey instead of contour lines: swisstopo's swissBATHY3D, a 1 to 3 m sonar and laser grid, averaged to the grid below and simplified with Delatin to at most about 300,000 triangles, which sets the largest vertical error. Heights are in the Swiss levelling system (LN02), not NHN. Water levels come from swisstopo's height service on the lake surface (swissALTI3D), not from gauges. Cells without a survey value are filled with a straight slope from the shoreline and counted as inferred; cells more than 150 m from any survey value get no bed, which leaves out the Zürichsee Obersee (3.8 km², not surveyed). Lago Maggiore and Bodensee use the Vector25 polygon; Maggiore's is the Swiss part only, and Bodensee's is the main lake without the Untersee.

| Lake | Water level (m LN02) | Deepest point | Bed area measured | Grid / max. error |
| --- | ---: | ---: | ---: | ---: |
| Lac Léman | 372.1 | 310 m | 98.4 % | 8 m / 1.72 m |
| Lago Maggiore | 193.4 | 301 m | 95.5 % | 10 m / 0.5 m |
| Brienzersee | 563.7 | 256 m | 99.8 % | 2 m / 0.98 m |
| Bodensee | 395.6 | 251 m | 99.2 % | 9 m / 0.98 m |
| Thunersee | 557.7 | 216 m | 99.7 % | 3 m / 0.72 m |
| Vierwaldstättersee | 433.6 | 214 m | 99.5 % | 4 m / 1.42 m |
| Zugersee | 413.7 | 198 m | 99.8 % | 2 m / 0.5 m |
| Lac de Neuchâtel | 429.3 | 150 m | 99.7 % | 6 m / 0.5 m |
| Walensee | 419.8 | 144 m | 96.3 % | 2 m / 0.5 m |
| Zürichsee | 405.9 | 136 m | 92.5 % | 4 m / 0.5 m |
| Sempachersee | 503.8 | 86 m | 99.3 % | 2 m / 0.5 m |
| Ägerisee | 724.1 | 83 m | 99.6 % | 2 m / 0.5 m |
| Silvaplanersee | 1790.6 | 77 m | 93.2 % | 2 m / 0.5 m |
| Bielersee | 429.3 | 74 m | 99.8 % | 2 m / 0.5 m |
| Silsersee | 1796.5 | 70 m | 90.7 % | 2 m / 0.5 m |
| Lungerersee | 688.0 | 67 m | 95.6 % | 2 m / 0.5 m |
| Baldeggersee | 463.2 | 66 m | 98.8 % | 2 m / 0.5 m |
| Sarnersee | 469.2 | 50 m | 98.0 % | 2 m / 0.5 m |
| Hallwilersee | 448.7 | 46 m | 98.6 % | 2 m / 0.5 m |
| Murtensee | 429.3 | 45 m | 99.9 % | 2 m / 0.5 m |
| Lac de Joux | 1004.1 | 34 m | 99.7 % | 2 m / 0.5 m |
| Rotsee | 419.4 | 16 m | 88.2 % | 2 m / 0.5 m |

## Sources

All map data is from the Bayerische Vermessungsverwaltung under CC BY 4.0.

| Layer | Product | What is used |
| --- | --- | --- |
| Lake bed | DTK50 Vektor GeoPackage, `dtk50_linie`, classes `Hoehenlinie * Gewaesser*`, attribute `hoehe` (m NHN) | Underwater contours. The only quantitative bed source. |
| Shoreline | DTK50 Vektor `dtk50_flaeche`, class `Binnensee*` | Clips the bed, cuts the lake out of the land grid, draws the water surface. Never an elevation sample. |
| Land | DGM5 XYZ tiles (`download1.bayernwolke.de/a/dgm/dgm5xyz/{E}_{N}.zip`), DHHN2016 | 5 m laser-scan terrain with the lake area blanked. |
| Imagery | DOP40 WMS `geoservices.bayern.de/od/wms/dop/v1/dop40`, layer `by_dop40c` | Orthophoto draped on the land and the water surface, fetched by the viewer at runtime (one 2 km tile at a time); `app.json` holds the request URL. |
| Swiss lakes | swissBATHY3D (STAC `ch.swisstopo.swissbathy3d`), swissALTI3D 2 m (STAC `ch.swisstopo.swissalti3d`), SWISSIMAGE WMS `wms.geo.admin.ch`, Vector25 lakes `ch.bafu.vec25-seen`; swisstopo and BAFU, free use with source credit | The same four layers for the Swiss lakes; the bed is built by `build_lake_grid.py`. Land outside Switzerland (France, Germany, Italy, Austria) has no swissALTI3D tiles and is left open. |
| Places | OpenStreetMap via Overpass (`build_pois.py`), ODbL, © OpenStreetMap contributors; icons from Tabler Icons (MIT) | Towns, peaks, marinas, ferry piers, viewpoints, castles, stations and dive sites as labelled icons. Not an elevation source. |
| Models | Sticks & Clay project "Starnberger See Lakeside Vegetation", GLB files in `assets/models/` | Decoration only, described below. |

The models dress the scene and carry no data:

- **Buildings:** churches and houses from OSM footprints, stretched over the smallest rectangle that fills at least 75 % of each footprint. Within the Quality setting's range they are the kit's houses or villa; farther out they are plain blocks.
- **Vegetation:** trees in OSM woodland and at OSM single-tree points, with species picked at random and willows and alders near the water. Hazel grows in OSM scrub and reed in OSM reed beds. Trees from 650 m to 1.2 km use simplified copies (`*-lod.glb`, made by `pipeline.sh` with meshoptimizer's gltfpack); farther vegetation stays cones.
- **Shore:** boathouses on their OSM footprints, piers, benches, bollards, buoys, bathing-spot flags and wrecks.
- **Lake bed:** rocks and water plants scattered at random near the camera. No survey maps them; the plants follow typical depth ranges.
- **Boats:** dinghies (4 per km² of water, 8 to 120) sail at random under one fixed south-westerly wind, not real traffic.

<br>
<p align="center"><img src="docs/assets/separator.svg" width="800" alt=""></p>

## What is measured and what is inferred

- Every bed vertex lies on a source contour or on the shoreline, which enters as a 0 m depth ring. Triangles normally connect adjacent levels. Where a contour line is missing in the source, the triangles that span more than one interval are kept so the bed has no holes, and they count as inferred. Triangles touching the shoreline are inferred too (a straight slope from the shore to the shallowest contour, not surveyed); the viewer counts and tints them, and the hover readout says so.
- Contour scraps are dropped: open pieces under 200 m whose end lies within 2 m of a line of another level. On steep walls the map squeezes lines together and breaks them; kept, they became near-vertical fins (Walchensee: two scraps at 640 and 660 m NHN south of Galerie). The faces across the gap count as inferred.
- Flat triangles (three vertices on one contour) are plateaus the data cannot resolve; the orbit view can tint them. Triangles with all three vertices on the shoreline ring stay at water level and count as inferred, not flat.
- Inside wide triangles (longest edge over twice `grid_m`, default 25 m) a grid of extra vertices is inserted; their elevation is the distance-ratio interpolation between the two bounding contour levels (classic contour-band interpolation). This removes the long Delaunay slivers between far-apart contours. Flat plateaus get no grid and stay flat.
- Slopes between contours are linear. With a 10 m interval, steps and walls inside one interval (for example the Allmannshausen Steilwand terraces at 15 to 25 m) are not represented.
- Within about 25 m of the shoreline the land is not the raw DGM5: it is set to water level next to the lake and blends back to the measured height over `shore_ramp_m` (15 m), so land and water meet without a gap.
- Land is real measured terrain, cut at the DTK50 vector shoreline by a rasterised land mask (`tex/{c}_{r}m.png`). The water surface carries the orthophoto at half opacity (`water.jpg`); the bed below stays depth-coloured.
- Land without DGM5 data (outside Bavaria, `-9999` in border tiles or tiles the server answers with 404) is stored as `nodata_land` and left open in the viewer, not filled.

## Pipeline

`./pipeline.sh lakes/<slug>.json` runs these steps; each is idempotent and caches downloads under `source/`.

1. `extract.py` streams `dtk50.gpkg` out of the LDBV zip (no full download).
2. `build_lake_mesh.py` writes `lake_mesh.json`, `lake_mesh.obj` and `lake_mesh_meta.json`. Configs with a `bathy` entry use `build_lake_grid.py` instead, which builds the same files from a survey grid (needs `pydelatin`, `matplotlib` and, for swissALTI3D land, `rasterio`).
3. `build_terrain.py` writes the land grid and downloads missing DGM5 tiles into `source/dgm5/`.
4. `build_texture.py` writes the land masks (`tex/*m.png`, committed) and local orthophoto copies for the older pages (not committed).
5. `build_pois.py` and `build_osm.py` fetch places, buildings, trees and shore objects from Overpass.
6. `build_pages.py` writes `app.json` (the lake's settings for the viewer, including the orthophoto WMS URLs), `output/lakes.json` (the list the lake selector reads) and the older three.js pages (`index.html`, `lake_embed.html`), which stay local and are not deployed.
7. `app/` is built with `bun run build` into `output/app/`; `bun run dev` serves it with live reload.

Every lake builds into `output/<slug>/`; commit the changed files there and push to deploy them.

<br>
<p align="center"><img src="docs/assets/separator.svg" width="800" alt=""></p>

## Another lake

Copy `lakes/starnberg.json` to `lakes/<slug>.json` and set:

- `name` and `slug`
- `bbox_wgs84`, a box around the lake
- `water_level_nhn` and `water_level_source`
- optionally `sites` (jump points)
- `shoreline.point_wgs84` (`[lon, lat]` inside the lake) when a bigger lake's polygon reaches into the box

Then run `./pipeline.sh lakes/<slug>.json`.

The contour interval is read from the data (10 m at Starnberg, 20 m at Walchensee), so a coarser lake has proportionally more interpolated surface between measured lines. Check first that the DTK50 carries underwater contours for the lake; it has none for small ponds such as the Echinger Weiher.

For another Swiss lake, copy `lakes/zugersee.json` and change the swissBATHY3D zip, the Vector25 feature id and the water level. For lakes elsewhere, replace the four source entries with that state's equivalents: contour vector, lake polygon, DGM tile URL pattern and orthophoto WMS. The scripts only assume a GeoPackage line layer with a numeric elevation field, 1 km XYZ terrain tiles and a WMS.

## Attribution

Any published output must credit "Bayerische Vermessungsverwaltung – www.geodaten.bayern.de" (DTK50 Vektor, DGM5, DOP40, CC BY 4.0) and "© OpenStreetMap contributors" (ODbL). The Swiss lakes add "swisstopo" (swissBATHY3D, swissALTI3D, SWISSIMAGE) and "BAFU" (Vector25 lakes).
