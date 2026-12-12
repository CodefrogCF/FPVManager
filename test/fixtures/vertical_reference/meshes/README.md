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

**Important:** The build 142 manifest retains the derived vertex bounds and
identity/Y-up assumption used before the exact headers were available. Build
143's full captured inventory (`../providers/swiss-structures-inventory-build143.json`)
now includes all three exact URIs, regions, accumulated matrices and up-axis
evidence. Build 144 replays both historical and captured bounds; its browser
fixture uses the actual captured content header, a synthetic single-content
root and the real native correction path. The cableway source region has a
0.803 m decoded height overrun, separately reported and admitted only within
the bounded existing expanded header envelope. The mathematical correction
budgets remain unchanged. Neither the captured headers nor the CPU replay
constitute independent geodetic or production approval.

`../providers/ganter-deck-profile-build141.json` is the developer's original
29-point UUID-matched rendered deck profile. It is not a surveyed profile.
The visual acceptance of the bridge and seven simulated supports is recorded
separately in the development notes. The original measurements and source
file hashes are preserved in the manifest.
