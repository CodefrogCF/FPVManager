# Real-world scenery and model imports

## Display and manage

Open **Map & view → Map → Real-world scenery**. Enable a scene to load it automatically near the camera or aircraft; use **Refresh status** or **Reload** if necessary. **Manage scenery** creates, imports, edits, exports or removes definitions. Stop navigation before editing. New imports start disabled; check placement and collision before enabling them.

- Local GLB/glTF: select a static model and required local buffers/textures, enter longitude/latitude, height reference, rotation and scale, and record author, licence and attribution. Use uncompressed models with PNG/JPEG textures; animations and compressed extensions are unsupported. The file limit is 64 MiB including resources.
- External 3D Tiles: enter an authorized HTTPS endpoint, review source metadata/credits and configure loading distance and detail. It requires network availability and applicable provider permission; no automatic offline copy or physical collision mesh is created.
- Portable `.fpvscenery`: import a local file or confirm an HTTPS download, review licence, revision and preview, then enable. Export a complete licensed package only when redistribution is permitted; otherwise use a reference-only export. Backups preserve definitions, not model bytes: retain separate packages for restoration. Removing a scene releases unshared local assets.

## Survey packages

Version-2 `.fpvscenery` packages from compatible reconstruction workflows use an
absolute WGS84 ellipsoid anchor and pre-aligned metric geometry. Import through
the same package dialog; no manual placement is required for correctly prepared
assets. Review the reported source CRS, vertical datum, coverage and no-data
regions. Accuracy metadata is a producer claim, not an independent survey
certificate. Optional terrain and orthophoto meshes use the existing GLB/FPC
path; candidate imagery masks do not replace the base imagery provider yet.
Survey placement remains absolute when changing terrain providers. A visible
height difference from the base terrain is not automatically corrected. Optional
local alignment changes retain the original producer metadata; use **Restore
survey placement** in Manage scenery to undo them. Restoring the original metric
placement is required before survey package re-export. Review replacement
regions again after any placement change or restoration. Producer accuracy
metadata does not describe the accuracy of a manually adjusted pose.

## Placement and physical geometry

Use the alignment editor to translate/rotate/scale the scene, switch views, pick terrain, or fit control points. Absolute heights are WGS84 ellipsoid metres, not AMSL; terrain-relative placement requires a valid terrain sample. Cancel restores the previous state. Attach an independent collision mesh for physical contact and optional RF material estimates. The visible model alone does not prove physical coverage. Select building replacement to remove overlapping default buildings; terrain cuts require separately validated geometry and may be disabled after alignment changes.

## Rüdersdorf

The experimental chemical plant scene is based on Andrea Spognetta's RAWscan (CC BY-NC 4.0), with approximate reconstructed structures and separate collision geometry. It is not surveyed. The optional BKG 3D test service is available in separately enabled builds; RF requires a locally prepared experimental height-reference grid; other German coverage remains unavailable. Source credits are in [Map sources](map_sources_and_attribution.md) and [asset attribution](../../web/assets/scenery/ATTRIBUTION.md).

## Troubleshooting

If a scene fails to appear, check its enable state, distance, terrain readiness and the displayed error. Enable **Settings → Developer options** for detailed alignment, collision and RF diagnostics, or use **Performance overlay** for frame and resource metrics. Restore a bundled original definition only after confirming that local alignment changes may be lost. Missing required colliders can pause affected movement; do not treat an uncertain RF display as confirmed loss or clearance. See [Flight simulation](flight_simulation.md) and [Coordinates and heights](coordinates_and_heights.md).
