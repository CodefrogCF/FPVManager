import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:fpvmanager/features/scenery/scenery_asset_provider.dart';
import 'package:fpvmanager/features/scenery/scenery_manifest.dart';
import 'package:fpvmanager/features/scenery/scenery_package.dart';
import 'package:fpvmanager/features/scenery/scenery_package_zip.dart';

const fixtureDir = 'test/fixtures/scenery';

Future<Uint8List> fixture(String name) =>
    File('$fixtureDir/$name.fpvscenery').readAsBytes();

Uint8List change(Uint8List bytes, void Function(Map<String, dynamic>) edit) {
  final entries = readSceneryZip(bytes);
  final raw = jsonDecode(
    utf8.decode(entries['manifest.json']!),
  ) as Map<String, dynamic>;
  edit(raw);
  entries['manifest.json'] = Uint8List.fromList(utf8.encode(jsonEncode(raw)));
  return writeSceneryZip(entries);
}

Map survey(Map raw) => raw['scenery']['extensions']['survey'] as Map;

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('survey wall and textured terrain import and roundtrip', () async {
    for (final name in ['survey_open_wall', 'survey_textured_terrain']) {
      final original = await fixture(name);
      final p = await decodeSceneryPackage(original);
      final doc = p.manifest.toJson();
      final metadata = doc['extensions']['survey'] as Map;
      expect(metadata['anchor'], doc['anchor']);
      expect(doc['scale'], 1);
      expect(doc['rotation'], {'headingDeg': 0, 'pitchDeg': 0, 'rollDeg': 0});
      expect(p.manifest.enabled, false);
      expect(doc['collision']['enabled'], true);
      expect(metadata['sourceReference']['horizontalCrs'], 'EPSG:25832');
      if (name == 'survey_textured_terrain') {
        expect(metadata['resources']['orthophotoVisual'], 'visual');
        expect(metadata['noData'], isNotEmpty);
        expect(doc['extensions']['lods']['visual']['low'], 'visual-low');
      }
      final compiled = SceneryAssetProviders().compile([p.manifest]);
      expect(compiled['sceneries'], hasLength(1));
      final reencoded = await encodeSceneryPackage(
        p.manifest,
        read: (key) async => p.files[key],
        metadataOnly: false,
        redistributionAllowed: true,
        revision: 2,
      );
      final roundtrip = await decodeSceneryPackage(reencoded);
      expect(roundtrip.manifest.toJson()['extensions']['survey'], metadata);
      expect(roundtrip.files.keys.toSet(), p.files.keys.toSet());
      final refs = await encodeSceneryPackage(
        p.manifest,
        read: (_) async => throw StateError('must not read assets'),
        metadataOnly: true,
        redistributionAllowed: false,
        revision: 2,
      );
      final reference = await decodeSceneryPackage(refs);
      expect(reference.files, isEmpty);
      expect(reference.manifest.toJson()['extensions']['survey'], metadata);
      expect(
        SceneryAssetProviders().compile([reference.manifest])['sceneries'],
        isEmpty,
      );
    }
  });

  test('legacy package remains version 1 on reexport', () async {
    final p = await decodeSceneryPackage(await fixture('conversion_open_wall'));
    final result = await encodeSceneryPackage(
      p.manifest,
      read: (key) async => p.files[key],
      metadataOnly: false,
      redistributionAllowed: true,
      revision: 2,
    );
    final raw = jsonDecode(
      utf8.decode(readSceneryZip(result)['manifest.json']!),
    );
    expect(raw['version'], 1);
    expect(raw['scenery']['extensions']['survey'], isNull);
  });

  test(
    'reject invalid versions, provenance, coordinates and asset references',
    () async {
      final bytes = await fixture('survey_textured_terrain');
      for (final edit in <void Function(Map<String, dynamic>)>[
        (raw) => raw['version'] = 1,
        (raw) => raw['version'] = 3,
        (raw) => survey(raw)['version'] = 2,
        (raw) => survey(raw)['localFrame'] = 'DEGREES',
        (raw) => survey(raw)['sourceReference']['verticalDatum'] = '',
        (raw) => raw['scenery']['scale'] = 2,
        (raw) =>
            raw['scenery']['extensions']['cesium'] = {'bkgHeightOffsetM': 5},
        (raw) => raw['scenery']['extensions']['cesium'] = {
          'heightAlignmentMode': 'terrain',
        },
        (raw) => raw['scenery']['anchor']['heightM'] = 101,
        (raw) => raw['scenery']['minimumAppVersion'] = '0.20.0',
        (raw) => raw['scenery']['minimumAppVersion'] = '9999.0.0',
        (raw) => survey(raw)['accuracy'] = {
          'method': 'unverified',
          'horizontalRmseM': 0.01,
        },
        (raw) => survey(raw)['resources']['terrainCollision'] = 'visual',
        (raw) => survey(raw)['resources']['orthophotoVisual'] = 'visual-low',
        (raw) => survey(raw)['noData'] = survey(raw)['coverage'],
        (raw) => survey(raw)['replacementRegions']['terrain'] = survey(
          raw,
        )['noData'],
        (raw) => survey(raw)['coverage'] = [
          [
            [9, 47],
            [9.1, 47],
            [9.1, 47.1],
          ],
        ],
        (raw) => survey(raw)['unexpected'] = 'not portable',
      ]) {
        await expectLater(
          decodeSceneryPackage(change(bytes, edit)),
          throwsFormatException,
        );
      }
    },
  );

  test('reject an active replacement outside the survey declaration', () async {
    final bytes = await fixture('survey_open_wall');
    await expectLater(
      decodeSceneryPackage(
        change(bytes, (raw) {
          survey(raw)['replacementRegions']['buildings'] = [];
        }),
      ),
      throwsFormatException,
    );
    await expectLater(
      decodeSceneryPackage(
        change(bytes, (raw) {
          raw['scenery']['collision']['enabled'] = false;
        }),
      ),
      throwsFormatException,
    );
  });

  test(
    'Swiss identity replacement is limited to declared source UUIDs',
    () async {
      const id = '061893E0-94A0-4AC6-BCF9-89FB6F1BAE45';
      final bytes = await fixture('survey_open_wall');
      final updated = change(bytes, (raw) {
        final doc = raw['scenery'] as Map;
        final metadata = survey(raw);
        metadata['producer']['application'] = 'FPVManager regional converter';
        metadata['producer']['method'] = 'official-geodata';
        metadata['sourceReference']['horizontalCrs'] = 'EPSG:2056+5728';
        metadata['buildingFeatureIds'] = [id];
        doc['minimumAppVersion'] = '0.21.13';
        doc['replacement']['buildings']['regions'] = [];
        doc['replacement']['buildings']['features'] = [
          {'provider': 'swisstopo', 'property': 'UUID', 'id': id},
        ];
        doc['replacement']['buildings']['enabled'] = true;
      });
      final package = await decodeSceneryPackage(updated);
      expect(
        package.manifest.toJson()['replacement']['buildings']['features'],
        hasLength(1),
      );
      await expectLater(
        decodeSceneryPackage(
          change(updated, (raw) {
            raw['scenery']['replacement']['buildings']['features'][0]['id'] =
                'foreign';
          }),
        ),
        throwsFormatException,
      );
    },
  );

  test('survey metadata retained during local edits; noncanonical pose cannot export', () async {
    final p = await decodeSceneryPackage(
      await fixture('survey_textured_terrain'),
    );
    final doc = p.manifest.toJson();
    final surveyBefore = doc['extensions']['survey'];
    doc['scale'] = 1.1;
    final edited = SceneryManifest.fromJson(doc);
    expect(edited.toJson()['extensions']['survey'], surveyBefore);
    await expectLater(
      encodeSceneryPackage(
        edited,
        read: (key) async => p.files[key],
        metadataOnly: true,
        redistributionAllowed: false,
        revision: 2,
      ),
      throwsFormatException,
    );
  });
}
