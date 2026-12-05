# Map sources and attribution

Weather providers, attribution and the sampled overlay's resolution limits are
documented in the [weather guide](weather.md).

## Sources

Imagery uses EPSG:3857 raster WMTS tiles:

```text
https://wmts.geo.admin.ch/1.0.0/{layer}/default/current/3857/{z}/{x}/{y}.{extension}
```

| Purpose | Layer / endpoint | Notice |
|---|---|---|
| Satellite | `ch.swisstopo.swissimage`, JPEG | © swisstopo · © CNES, Spot Image, NPOC; Planet notice below |
| Topographic | `ch.swisstopo.pixelkarte-farbe`, JPEG | © swisstopo |
| Relief | `ch.swisstopo.swissalti3d-reliefschattierung`, PNG | © swisstopo |
| Terrain and height sampling | `https://3d.geo.admin.ch/ch.swisstopo.terrain.3d/v1/` | © swisstopo |
| Swiss UAS zones | [FOCA GeoJSON](https://data.geo.admin.ch/ch.bazl.einschraenkungen-drohnen/einschraenkungen-drohnen/einschraenkungen-drohnen_4326.geojson) | FOCA/BAZL source attribution and provenance supplied by the adapter |
| Published aviation obstacle imagery | `wms.geo.admin.ch`, `ch.bazl.luftfahrthindernis` | BAZL / FOCA · geo.admin.ch; WMS 1.3.0, EPSG:3857, transparent PNG, default style; [official legend](https://api3.geo.admin.ch/static/images/legends/ch.bazl.luftfahrthindernis_de.png) |
| Selectable aviation obstacles | [Official STAC collection](https://data.geo.admin.ch/api/stac/v1/collections/ch.bazl.luftfahrthindernis) | BAZL / FOCA · Skyguide; full WGS84 KMZ; published coverage only |
| Optional height conversion | `geodesy.geo.admin.ch` REFRAME | [Service documentation](https://www.swisstopo.admin.ch/en/rest-api-geoservices-reframe-web) |

### Online Berlin/Brandenburg map sources

The official LGB/Geoportal Berlin regional WMS services are layered over the
existing Swiss imagery **only** in their documented Berlin/Brandenburg rectangle,
with matching map styles:

| Style | Regional WMS layer | Service |
|---|---|---|
| Satellite | `bebb_dop20c` | `https://isk.geobasis-bb.de/mapproxy/dop20c/service/wms?` |
| Topographic | `basemapde_farbe_2025` | `https://isk.geobasis-bb.de/mapproxy/basemapde-bebb_2025/service/wms?` |
| Relief | `dgmshade` (2D hillshade) | `https://isk.geobasis-bb.de/mapproxy/dgm/service/wms?` |

Credits for all three: `© GeoBasis-DE/LGB, dl-de/by-2-0; © Geoportal Berlin, dl-de/zero-2-0`.
Official catalog descriptions: [DOP20c](https://geobroker.geobasis-bb.de/gbss.php?MODE=GetProductPreview&PRODUCTID=7a503f0f-db46-4772-80e3-b27733fd7acd),
[basemap.de 2025](https://geobroker.geobasis-bb.de/gbss.php?MODE=GetProductPreview&PRODUCTID=e4989df9-4ad1-4e06-b023-63af4727c2bc),
[DGM shade](https://geoportal.brandenburg.de/detailansichtdienst/render?url=https%3A%2F%2Fgeoportal.brandenburg.de%2Fgs-json%2Fxml%3Ffileid%3D414f568f-639b-4b5a-ba92-57fdac396799).
The regional imagery is **online-only**; the existing swisstopo offline cache is not
used for German tiles. These **imagery WMS** sources do not themselves supply measured 3D terrain
elevations, building meshes or physical collision. The DGM hillshade is **not**
a Cesium height provider. A **separate experimental BKG 3D-Beta** and the
photogrammetric Rüdersdorf scene are described in the
[real-world scenery guide](scenery.md); they are not validated for radio
planning or real-world flight clearance.

Satellite is the SWISSIMAGE Background composite, including aerial imagery and
SPOT imagery in neighbouring countries. Its product documentation also requires:

> Includes material © (2016-2018) Planet. All rights reserved

Retain the full satellite notices in the reachable sources dialog whenever
Satellite is selected; the app does not classify individual tile footprints. Topographic and Relief use their own
credits. Relief is hillshade, not a separate height model. The local diagnostic
grid/ellipsoid is not swisstopo imagery or measured terrain.

## Use and distribution

Optional text labels query the official [Identify API](https://docs.geo.admin.ch/access-data/identify-features.html)
for `ch.swisstopo.swissnames3d` settlement names and
`ch.swisstopo.amtliches-strassenverzeichnis` (© swisstopo), independently of roads.
Requests are viewport-limited and capped; dense areas can be incomplete. Area/line
extents use a representative display anchor, not a surveyed label position.
The [street directory](https://www.swisstopo.admin.ch/de/amtliches-verzeichnis-der-strassen)
primarily covers named streets with building addresses, not every path or motorway.
Normalized names stay in a bounded session cache; no bulk download or persistent
offline-label package is provided. Cached-only/offline mode makes no remote
label fallback. Source attribution remains available while the layer is shown.

The **Building appearance** setting is independent of the building visibility switch. Source leaves supplied materials unchanged; Legacy retains the existing lightweight shader (default); Materials adds synthetic spatial colour variation for untextured Swiss buildings; Materials & details additionally adds distance-faded decorative facade grids and roof seams in Quality. Balanced uses colour only, Performance and Compatibility use source materials. Source textures and vertex colours are excluded from modulation. These colours and patterns do not identify actual materials, floors, windows or physical openings. They do not alter geometry, collision or RF attenuation. BKG and imported scenery remain untouched.

Optional 3D buildings and vegetation use the official GeoAdmin 3D Tiles services:
`https://3d.geo.admin.ch/ch.swisstopo.swissbuildings3d.3d/v1/tileset.json` and
`https://3d.geo.admin.ch/ch.swisstopo.vegetation.3d/v1/tileset.json` (© swisstopo).
Tiles keep their georeferenced source placement. Known swisstopo tree instances
use six bundled broadleaf and conifer variants. The original position, scale and
orientation of each instance come from the source tiles.

Tree groups use the [BAFU / WSL Waldmischungsgrad LFI 2023](https://www.geocat.ch/geonetwork/srv/api/records/b07a4589-159b-4c3a-b1e7-dbdad11f7e62)
to bias the model choice toward broadleaf or conifer. The app bundles a derived
320 m overview of the 10 m probability raster, prepared by
[`tool/data/build_forest_composition.py`](../../tool/data/build_forest_composition.py). The
overview describes regional composition. Each group shares a model, and areas
without data use a deterministic visual mix. The [Opendata BY terms](https://opendata.swiss/en/terms-of-use/#terms_by)
require attribution. The overview is read locally. Source vegetation tiles still
stream on demand using the configured level of detail and memory cache.

The [Swiss obstacle data specification](https://www.bazl.admin.ch/dam/en/sd-web/CpfHnV604RSJ/dps_obstacle_datenset_aixm.pdf)
defines absolute KML elevations as LN02 despite the usual KML convention. The
bundled CHGeo2004/HTRANS grid converts those values to ETRS89 ellipsoid heights,
used as a WGS84 visualization approximation. The grid originates from swisstopo
via [PROJ-data](https://cdn.proj.org/ch_swisstopo_README.txt), under CC0;
provenance and rebuild instructions are in `assets/geo/chgeo2004_ln02.NOTICE.txt`
and `tool/data/build_swiss_height_grid.py`. Obstacle records retain their source
usage restriction; this grid licence does not apply to the obstacle dataset.

[swisstopo OGD terms](https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices)
apply to covered swisstopo products and require source attribution. They are
swisstopo's own terms, not a Creative Commons licence. Keep product-specific
third-party notices. Source-code licensing does not replace data rights.

The [FSDI operating terms](https://www.geo.admin.ch/de/allgemeine-nutzungsbedingungen-bgdi/)
also apply. Observe fair use; use official download services for bulk data rather
than high-rate tile scraping. Offline downloads or additional products require
review of their own download, redistribution and attribution conditions.

The [official UAS STAC collection](https://data.geo.admin.ch/api/stac/v1/collections/ch.bazl.einschraenkungen-drohnen)
links `rel=license` to [Open use. Must provide the source](https://opendata.swiss/en/terms-of-use/#terms_by).
The adapter retains FOCA attribution and permits local caching under those terms;
this is not a Creative Commons declaration. The older CKAN entry has no licence.
Download time, `current` service paths and HTTP modification dates do not prove
official validity or geographic completeness. Check current provider terms
before distributing data or adding services.

## Credits and packaged notices

`web/features/map/map_providers.js` supplies imagery/terrain credits through Cesium's native
**Sources** control. The [swisstopo attribution FAQ](https://www.swisstopo.admin.ch/en/faq-free-geodata)
expressly accepts a linked central sources list in a dynamic map. Complete
SWISSIMAGE/CNES/Spot/NPOC/Planet wording is retained in that dialog. Cache-help
text is kept in Offline settings rather than repeated in the copyright line.
Shared static credits retain all active layer owners until the last owner
releases them. Unknown providers' mandatory screen credits are not collapsed.
Linked **© OpenStreetMap** stays visible whenever OSM tunnel or support geometry
is displayed, following the [OSMF attribution guidelines](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines).
Open-Meteo stays linked on screen; its CC-BY link and processing notice are in
the dialog. Keep the sources control and remaining notices readable in all
styles, including narrow layouts and fallback states. Published
map screenshots must retain the applicable credits or show them beside the image.
UAS attribution comes from the displayed dataset's source descriptor.

### Compact attribution and capture

Provider attribution is not developer diagnostics and remains enabled in normal
operation and clean capture. The native Cesium credit display is retained:
mandatory tile/model credits are not intercepted, hidden or truncated. The
flight readout reserves the measured height of the credit bar (resize event,
not a per-frame measurement). Identical OSM attribution for tunnels, bridge
supports, POIs and routing is shared until the last owner is removed. FOSSGIS
routing keeps the linked provider and map-correction link visible. Radar's source
is in its legend and its CC BY notice is in Sources; no persistent radar credit
remains after the imagery is removed.

| Source | On-map / Sources policy |
|---|---|
| swisstopo OGD, SWISSIMAGE third-party notices | Complete wording in Sources, as permitted for dynamic maps; retain the full applicable wording alongside published images/videos. See [official attribution guidance](https://www.swisstopo.admin.ch/en/source-reference-ogd-swisstopo) and [SWISSIMAGE product](https://www.swisstopo.admin.ch/en/orthoimage-swissimage-10). |
| basemap.de Web Raster | Visible BKG name, year, linked CC BY 4.0 and modification notice; [raster terms](https://sgx.geodatenzentrum.de/web_public/gdz/lizenz/deu/nutzungsbedingungen_basemapde.pdf). |
| basemap.de 3D | Separate visible BKG name, year, test status and modification notice linked to [test terms](https://sgx.geodatenzentrum.de/web_public/gdz/lizenz/deu/lizenz_basemapde_3d-testbetrieb.pdf). No CC BY claim for 3D beta; no change to runtime-only restrictions. |
| Berlin/Brandenburg WMS | Product metadata, publisher names, linked DL-DE BY/Zero terms and modification notice in Sources. [DL-DE BY](https://docs.fitko.de/govdata/docs/terms/dl-de-by-20/). |
| Rüdersdorf bundled scan | Short linked author/title/license and modification notice for capture; full original title, author, source, CC BY-NC and reconstruction notice in Sources. The catalog credit is registered once per scene, not once per GLB plus static display. [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/). |
| DGM1 ground underlay | Native embedded GLB copyright stays visible; linked DGM1/GCG2016 details in Sources. |
| OpenStreetMap / Open-Meteo | Compact linked source remains visible. See [OSMF guidelines](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines), [FOSSGIS terms](https://routing.openstreetmap.de/about.html), [Open-Meteo licence](https://open-meteo.com/en/licence). |
| Unknown/custom providers and other overlays | Preserve existing visible requirements and embedded provider notices unless product-specific terms are verified. |

A visible source notice is not permission to publish restricted data. In
particular, the BKG 3D test terms do not expressly authorize general public
video redistribution, and CC BY-NC does not permit commercial reuse of the
Rüdersdorf scan without separate permission. Check the terms before publishing
recordings; add full source/license details to the video description or credits.

The dated swissEO overlay appends the acquisition year to the provider's
Copernicus notice. The dated Blatten overlays credit BAFU/FOEN and
swisstopo for Rapid Mapping and swisstopo for the September follow-up.
[swissEO terms](https://www.swisstopo.admin.ch/en/satelliteimage-swisseo-s2-sr#terms-of-use)

The separate live VHI WMS overlays use v200 forest and vegetation products and
retain swisstopo and modified Copernicus Sentinel data attribution. Their
acquisition year is not established by the WMS tile response; confirm the
applicable year before publishing captured imagery. Both VHI layers share
one STAC collection with separate product raster assets. STAC metadata is
separate and does not date the default WMS image. See [VHI product information](https://www.swisstopo.admin.ch/en/satelliteimage-swisseo-vhi)
and the [October 2026 migration announcement](https://www.geo.admin.ch/de/neue-daten-28102026).

Preserve bundled `web/cesium/LICENSE.md`, `web/cesium/ThirdParty.json` and embedded
notices. CesiumJS uses Apache-2.0; its dependencies retain their own terms. The
current app uses direct provider URLs rather than ion assets. Only the optional
default renderer logo is removed via `CreditDisplay.cesiumCredit`; CesiumJS and
Apache-2.0 remain acknowledged in the sources dialog. Actual ion credits keep
Cesium's native handling; `usesIon:true` preserves the default logo at startup.
See [Cesium's usage guide](https://cesium.com/learn/ion/content-usage-and-attribution-guide/)
and [official clarification for direct provider use](https://community.cesium.com/t/i-am-not-sure-if-i-am-using-cesium-ion/38283).
Open-source package notices are available from Settings → Data sources →
Open-source licenses. See [renderer assets](../developer/cesium_assets.md) for bundle updates.

Source references: [layer configuration](https://api3.geo.admin.ch/rest/services/api/MapServer/layersConfig?lang=en),
[WMTS capabilities](https://wmts.geo.admin.ch/EPSG/3857/1.0.0/WMTSCapabilities.xml?lang=en),
[SWISSIMAGE product](https://www.swisstopo.admin.ch/en/orthoimage-swissimage-10),
[terrain service](https://docs.geo.admin.ch/visualize-data/terrain-service.html),
and [swisstopo attribution FAQ](https://www.swisstopo.admin.ch/en/faq-free-geodata).

Nearby obstacle models stay in a padded camera region while you turn or look
across the horizon. Small movements and temporary tile absence reuse the loaded
batch. Moving away, disabling the layer or changing its data/provider can still
remove or invalidate it; crowded regions keep the reported display limit.

The bundled [Swiss geospatial provider configuration](../developer/geospatial_providers.md) documents shared endpoints, dataset metadata and the future SWISSGEO migration procedure. Existing source-specific notices and cache/redistribution restrictions still apply.
