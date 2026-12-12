# Native swissTLM3D Draco regression samples

Source: © swisstopo, swissTLM3D 3D Tiles revision **20260520**. Original
files supplied by the developer on 12 December 2026 after a failed build 141
viewer session; the failure URLs are preserved in
`../providers/swiss-structures-build141.json`. See the exact source URLs
and SHA-256 hashes in `manifest.json`. These are unmodified source bytes,
not FPVManager-licensed data. Attribution and redistribution terms:
https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices.

The 3 files contain 9 Draco primitives, embedded materials and feature
metadata; one also contains a PNG palette and UVs. The decoder uses the
unchanged Cesium 1.145.0 / Draco 1.5.7 worker and WASM already in `web/cesium/`
under the corresponding third-party notices. Do not fetch a CDN decoder.

**Important:** The diagnostic logs cap skipped header samples at 64; none
of these three exact failed URIs was in that header list. For these offline
regressions the geographic regions were derived from the decoded vertices,
with the edition's observed identity ECEF tile transform and Y-up assumption;
a small margin is included. This is a geometric test fixture, NOT the
original official content region or independent geodetic evidence. Actual
runtime admission still requires the manifest's original matrix, axes and
region. The source datum remains unqualified for production.

`../providers/ganter-deck-profile-build141.json` is the developer's original
29-point UUID-matched rendered deck profile. It is not a surveyed profile.
The visual acceptance of the bridge and seven simulated supports is recorded
separately in the development notes. The original measurements and source
file hashes are preserved in the manifest.
