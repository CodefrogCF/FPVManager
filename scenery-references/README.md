# Local scenery reference workspace

Keep regional preparation artifacts in a separate subdirectory per reference
(e.g. `region-1000-10/`). All subdirectories are ignored by Git. This README is
tracked; source archives, licence reviews, acquisition reports, locked recipes,
inspection reports and generated packages are local only. Back up recipes and
reports separately; Git does not back them up. Publish validated, licensed
scenery explicitly through the project's release workflow, not by committing
raw downloads. Synthetic CI fixtures remain in `test/fixtures/scenery/`.

Suggested layout per region:

- `plan.json`, `review.json`, `acquired.json`, `schema.json`: discovery and inspection.
- `recipe.json`, `locked.json`: reviewed conversion parameters and source hashes.
- `cache/`: downloaded official source archives and verification records.
- `output/`: generated scenery, RF geometry, raster resources and reports.

Run commands from the repository root with the scenery virtual environment
active. Acquisition reports contain absolute cache paths. If relocating a cache,
regenerate the acquisition report with the original plan and review and the new
cache path; verified files are reused. Do not alter checksums or omit reviews.
Regenerate any locked recipe that still references the old paths. Keep the old
reports until the new report and schema have been verified.

See [regional conversion documentation](../docs/developer/scenery_conversion.md).
