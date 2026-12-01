# Contributing

Open a focused pull request against `main`. Describe the problem, resulting
behavior and relevant checks. Use the Flutter/Dart versions in [README](README.md).

## License

Original contributions submitted for inclusion in FPVManager are provided under
[Apache-2.0](LICENSE), unless explicitly identified otherwise. Keep existing
copyright, licence and attribution notices with imported code or data, and identify
their origin. Third-party components and datasets retain their separate terms;
see [the third-party notices](THIRD_PARTY_NOTICES.md). No copyright assignment or
separate contributor agreement is required by this contribution workflow.

## Code

Use the Dart formatter and `analysis_options.yaml`. Feature code belongs in
`lib/features/`; shared database, geospatial and provider contracts belong in
`lib/core/`. Inject repositories and clients for testable I/O. Callers own
injected resources; components dispose resources they create.

Treat renderer messages and downloaded data as external input. Preserve explicit
units, coordinate/height references and the distinction between source data and
interpreted restrictions. Add regression tests for meaningful behavior changes.

## Documentation

Write project documentation in English. Keep the integrated app guides and the
German quick start in their existing languages. Preserve official source names,
required attribution and third-party licence text.

## Checks and builds

Use Flutter 3.47.0 / Dart 3.13.0, Node.js 20+, Python 3.12 and Java 17 for the main CI. Install Python tooling dependencies; the separate conversion workflow uses Python 3.13 and its own requirements.

From the repository root:

```sh
flutter pub get --enforce-lockfile
flutter gen-l10n
dart format lib test tool integration_test
dart run tool/quality/check_format.dart
python -m pip install --only-binary=:all: -r tool/data/offline_region_requirements.txt
python tool/quality/check_version.py
python tool/build/vendor_cesium.py --check
python tool/quality/check_docs.py
python tool/quality/check_repository_layout.py
python tool/quality/check_localizations.py --check
python -m unittest discover -s test/tool -p 'test_*.py'
node --test test/js/*.test.cjs
node tool/benchmarks/performance_suite.cjs --check
flutter analyze --no-pub
flutter test --no-pub
flutter test --no-pub --platform chrome test/web/globe_input_test.dart test/web/offline_storage_test.dart
```

On resource-constrained Windows hosts, run JS tests with `--test-concurrency=1`; CI runs its default concurrency on Linux. Check free disk space and pagefile before browser/build tests.

Verify the CI builds:

```sh
flutter build web --release --no-pub --no-web-resources-cdn
python tool/build/prepare_offline_web.py
python tool/quality/check_release_artifacts.py --web build/web
python tool/build/prepare_sqlite_android.py
flutter build apk --debug --no-pub
python tool/quality/check_release_artifacts.py --apk build/app/outputs/flutter-apk/app-debug.apk
```

Run the [conversion checks](docs/developer/scenery_conversion.md) separately when conversion code or fixtures change.

Serve the complete `build/web/` over HTTPS (or localhost). Offline Web startup
requires the generated integrity manifest and a completed online installation.
Close all app tabs and reopen to activate an updated snapshot. `flutter run`
without the manifest supports map caching, but not a verified offline app shell.

### Version updates

`pubspec.yaml` is the source of truth for the application version and build
number. Run `python tool/maintenance/bump_version.py 0.21.0` (replace the
example version with the next release). This increments the build number,
generates the runtime Dart constants, updates the README and prepares the
changelog heading. Add the actual release notes before publishing. Use
`--dry-run` for a preview, `--build` for an explicit increasing build number,
and `--date` to date a newly created changelog heading. If the pubspec has
already been edited, run `python tool/maintenance/bump_version.py --sync`.
Use the pubspec version for builds; do not override it with Flutter build-name
or build-number flags. Commit the generated file with the other version changes.
CI detects stale
metadata; it does not rewrite it. A manually inserted changelog entry must
match the exact current `## [version]` heading; a skipped increment does not
automatically restore the intended build number. Review all intermediate notes
and use `--build` to correct an increasing build number where needed. Do not reuse build numbers or decrease
published semantic versions.

Scenery `minimumAppVersion` describes compatibility, not the application
release. Schema-v1 defaults and fixed regression fixtures retain their original
compatibility floor until a required capability changes.

### Release packaging

Build each release from the same clean tag. Public APKs use the release signing
configuration. On Windows, archive the whole runner Release directory, including
`licenses/`, rather than selecting just the executable and DLLs. Deploy the
fresh `build/web/` output. The source `web/` directory contains Flutter build
inputs. Check each finished artifact and publish its SHA-256 with the release.

For documentation updates delivered as a changed-files ZIP, consult the
[documentation index](docs/README.md#applying-a-changed-files-zip):
retired pages are listed in a checksum-protected cleanup manifest so locally
edited files are never deleted automatically. Keep current behavior only in
audience-specific guides; use the Changelog for historical changes.

```sh
python tool/quality/check_release_artifacts.py --apk build/app/outputs/flutter-apk/app-release.apk
python tool/quality/check_release_artifacts.py --windows build/windows/x64/runner/Release
python tool/quality/check_release_artifacts.py --web build/web
```

Before iOS distribution, archive the Runner on a Mac. Check foreground
location on a device and verify the purpose string and app
`PrivacyInfo.xcprivacy` in the archive. Use Xcode's privacy report to review
the embedded SDK manifests and compare App Store declarations with the
[privacy policy](PRIVACY.md). Check that an existing prepared map still opens
after upgrade and that `FPVManagerPublicCache` is excluded from device backup.

### Renderer checks

The SQLite preparation helper downloads ARM/ARM64/x64 libraries using the
resolved package's expected hashes, reuses verified cache entries and retries
failed downloads up to three times. Use `--refresh` to request fresh downloads;
never override a failed hash check.

For map changes, run the [browser harnesses](docs/developer/cesium_assets.md) and the native
renderer test:

```sh
flutter test integration_test/globe_runtime_test.dart -d <android-device-id>
```

On Windows, the native navigation regression test uses a real WebView2 renderer
and an in-memory place library. It injects the map-selection event, opens saved
places and returns to the same globe repeatedly:

```sh
flutter test integration_test/windows_places_test.dart -d windows
```

Check navigation, selection, layers, visible credits, terrain failure/retry and
affected controls on Web and Android. Builds and synthetic fixtures do not verify
device gestures, permission dialogs or real network recovery. When upgrading
Flutter, update README and the CI pin together and repeat both builds.
Use [the performance guide](docs/developer/performance.md) for local diagnostics and
reproducible device measurements. Never present synthetic timings as device FPS.

## Database changes

Generated database code is committed. After editing Drift tables, run:

```sh
dart run build_runner build --delete-conflicting-outputs
```

For schema changes, increment `schemaVersion`, implement the migration, preserve
old snapshots and generate the new snapshot/migration fixtures with Drift tooling.
Test migration from supported old schemas, record preservation and affected
relationships. Do not hand-edit `.g.dart` files or `test/generated_migrations/`.
