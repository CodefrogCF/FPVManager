import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:fpvmanager/features/scenery/scenery_alignment_edit.dart';
import 'package:fpvmanager/features/scenery/scenery_asset_provider.dart';
import 'package:fpvmanager/features/scenery/scenery_manifest.dart';
import 'package:fpvmanager/features/scenery/scenery_model_bounds.dart';
import 'package:fpvmanager/features/scenery/scenery_package.dart';
import 'package:fpvmanager/features/scenery/scenery_survey.dart';

Future<SceneryPackage> fixture(String name) async => decodeSceneryPackage(
  await File('test/fixtures/scenery/$name.fpvscenery').readAsBytes(),
);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final reference = jsonDecode(
    File('test/fixtures/scenery/survey_positioning_reference.json')
        .readAsStringSync(),
  ) as Map;
  for (final (i, value) in (reference['cases'] as List).indexed) {
    test('Survey ECEF bounds match independent PROJ case $i', () {
      final raw = value as Map;
      final doc = <String, dynamic>{
        'anchor': raw['anchor'],
        'rotation': {'headingDeg': 0, 'pitchDeg': 0, 'rollDeg': 0},
        'scale': 1,
        'extensions': {'survey': {}},
        'assets': [
          {
            'model': {'localBounds': raw['localBounds']},
          },
        ],
      };
      final result = transformedSceneryBounds(doc, terrainHeightM: 999);
      for (final key in ['minimum', 'maximum']) {
        for (var j = 0; j < 3; j++) {
          expect(result[key][j], closeTo(raw[key][j] as num, 1e-6));
        }
      }
      expect(result, transformedSceneryBounds(doc));
    });
  }

  test('survey package placement is fixed, metric and axis-aware', () async {
    for (final name in ['survey_open_wall', 'survey_textured_terrain']) {
      final p = await fixture(name);
      final doc = p.manifest.toJson();
      final survey = doc['extensions']['survey'] as Map;
      final item =
          (SceneryAssetProviders().compile([p.manifest])['sceneries'] as List)
                  .single
              as Map;
      expect(item['alignment']['surveyEnu'], true);
      expect(
        item['alignment']['ellipsoidHeightM'],
        survey['anchor']['heightM'],
      );
      expect(item['alignment']['scale'], 1);
      expect(item['heightAlignmentMode'], 'fixed');
      expect(item['heightOffsetM'], 0);
      expect(item['bkgHeightOffsetM'], 0);
      expect(item['surveyPositioning']['accuracy'], survey['accuracy']);
      expect(
        item['surveyPositioning']['sourceReference'],
        survey['sourceReference'],
      );
      expect(item['collisionIndependent'], true);
    }
  });

  test(
    'survey override preserves source and assets and can be restored exactly',
    () async {
      final base = (await fixture('survey_open_wall')).manifest;
      final doc = base.toJson();
      final anchor = doc['anchor'] as Map;
      final survey = doc['extensions']['survey'] as Map;
      final edit = <String, dynamic>{
        'transformChanged': true,
        'reference': 'WGS84_ELLIPSOID',
        'heightM': (anchor['heightM'] as num) + 5,
        'alignment': {
          'longitude': (anchor['longitude'] as num) + .02,
          'latitude': anchor['latitude'],
          'ellipsoidHeightM': (anchor['heightM'] as num) + 5,
          'rotationDeg': 15,
          'pitchDeg': 2,
          'rollDeg': -1,
          'scale': 1.1,
          'opacity': .8,
        },
      };
      final moved = applySceneryAlignment(base, edit), changed = moved.toJson();
      expect(changed['extensions']['survey'], survey);
      expect(changed['assets'], doc['assets']);
      expect(changed['collision'], doc['collision']);
      expect(changed['replacement'], isNull);
      expect(surveyPlacementIsOriginal(changed, survey), false);
      final renderer =
          (SceneryAssetProviders().compile([moved])['sceneries'] as List).single
              as Map;
      expect(renderer['alignment']['scale'], 1.1);
      expect(renderer['alignment']['surveyEnu'], true);
      expect(renderer['heightAlignmentMode'], 'fixed');
      expect(renderer['replacement'], isNull);
      final restored = restoreSurveyPlacement(moved).toJson();
      expect(surveyPlacementIsOriginal(restored, survey), true);
      expect(restored['assets'], doc['assets']);
      expect(restored['extensions']['survey'], survey);
      expect(restored['extensions']['cesium']['alignment']['opacity'], .8);
      expect(restored['replacement'], isNull);
      expect(
        () => applySceneryAlignment(base, {
          ...edit,
          'reference': 'TERRAIN_RELATIVE',
        }),
        throwsFormatException,
      );
    },
  );

  test(
    'conflicting legacy offsets are unavailable until explicit restoration',
    () async {
      final base = (await fixture('survey_open_wall')).manifest;
      final doc = base.toJson();
      doc['extensions']['cesium'] = {'bkgHeightOffsetM': 5};
      final conflicted = SceneryManifest.fromJson(doc);
      final catalog = SceneryAssetProviders().compile([conflicted]);
      expect(catalog['sceneries'], isEmpty);
      expect(catalog['unavailable'], hasLength(1));
      final restored = restoreSurveyPlacement(conflicted);
      expect(
        SceneryAssetProviders().compile([restored])['sceneries'],
        hasLength(1),
      );
      expect(surveyPlacementConflict(restored.toJson()), isNull);
    },
  );
}
