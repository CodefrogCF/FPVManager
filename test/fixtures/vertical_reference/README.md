# Swiss vertical-reference evidence

Original developer-supplied responses from 10–11 December 2026 (UTC), captured
with FPVManager 0.21.17. The JSON documents are preserved byte for byte; the
manifest binds them to the actual bundled grid. They are test evidence, not a
survey certificate, proof of provider completeness or production approval.

- `swiss/grid-surface.json`: 108 REFRAME comparisons, 36 positions, 12 regions,
  at terrain, +30 m and +120 m. P95 0.025397 m; maximum 0.038726 m.
- `swiss/grid-height-profile.json`: 180 comparisons, including −50 m and −500 m;
  the 108 surface results repeat the same locations/heights and are not an
  independent additional spatial sample. Subsurface P95 0.091419 m, maximum
  0.123152 m. The terrain-relative test heights use the official height service
  with LN02 assumed as recorded in the source. Not independent field surveying.
- `swiss/terrain-controls.json`: 36 height-service reference positions extracted
  from the surface run, for future terrain stream comparisons.
- `swiss/precision-point.json` and `swiss/precision-point-replay.json`: Gotthard
  LV95/LN02 2000 m original online result and exact offline replay.
- `providers/swiss-streamed-20261211.json`: raw browser observations (not actual
  tile manifests or feature measurements). Buildings edition 20261116: 81236
  corrected, 34 skipped, one unsupported root with a box bounding volume and no
  direct content. The sampled tile regions and paths support future regression
  construction. Vegetation edition 20250728 and unversioned root: 37827
  corrected, no skipped headers. Counters are cumulative header diagnostics.

Original endpoints are recorded in the JSON (swisstopo REFRAME and geo.admin.ch
height service and 3D Tiles). Preserve the source attribution and review rights
and personal/private coordinates before admitting any new evidence. These are
public geographic control points; do not commit private survey data, credentials,
large source archives, caches or transient discovery plans. Keep work in the
ignored root `qualification/` directory and review new evidence before moving
it here. Update the manifest hashes only on deliberate review, not as an
automatic test fix. The manifest provides integrity, not cryptographic proof
of authenticity of remote responses.

Run `python -m unittest discover -s test/tool -p 'test_swiss_qualification_evidence.py'`
from the project root. It validates hashes, replays stored responses without
network, recomputes the grid comparisons, and checks completeness and reported
statistics. No build flags or production settings are changed.
