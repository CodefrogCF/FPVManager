import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:fpvmanager/features/scenery/scenery_package.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test(
    'regional converter output uses the normal v2 package validator',
    () async {
      final bytes = await File(
        'test/fixtures/scenery/regional_synthetic.fpvscenery',
      ).readAsBytes();
      final imported = await decodeSceneryPackage(bytes);
      final doc = imported.manifest.toJson();
      final extensions = doc['extensions'] as Map;
      final survey = extensions['survey'] as Map;
      expect(survey['anchor'], doc['anchor']);
      expect(survey['localFrame'], 'ENU_METRES');
      expect(survey['accuracy'], {'method': 'unverified'});
      expect(doc['scale'], 1);
      expect(imported.manifest.enabled, false);
      expect(doc['collision']['enabled'], true);
      expect(extensions['lods']['visual']['low'], 'visual-low');
      expect(survey['replacementRegions']['terrain'], isEmpty);
    },
  );
}
