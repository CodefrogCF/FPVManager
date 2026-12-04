import 'dart:convert';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../core/localization/app_localizations.dart';
import 'globe_controller.dart';
import '../scenery/scenery_management_page.dart';

Widget _terrainSeamDiagnostics(List checks, bool german) {
  final results = checks.whereType<Map>().toList();
  final rejected = results.where((r) => r['approved'] != true).toList();
  final unavailable = rejected.where((r) => r['maxErrorM'] is! num).length;
  final errors = rejected.map((r) => r['maxErrorM']).whereType<num>();
  final maxError = errors.fold<num>(0, (a, b) => a > b ? a : b);
  return Text(
    german
        ? 'Randprüfung: ${results.length} geprüft, ${rejected.length} nicht freigegeben ($unavailable ohne vollständige Daten), max. Abweichung ${errors.isEmpty ? '—' : maxError.toStringAsFixed(2)} m.'
        : 'Seams: ${results.length} checked, ${rejected.length} rejected ($unavailable incomplete), max residual ${errors.isEmpty ? '—' : maxError.toStringAsFixed(2)} m.',
  );
}

/// Optional scenery assets with experimental, non-surveyed collision geometry.
class SceneryLayersSection extends StatefulWidget {
  const SceneryLayersSection({super.key, required this.controller});
  final GlobeController controller;

  @override
  State<SceneryLayersSection> createState() => _SceneryLayersSectionState();
}

class _SceneryLayersSectionState extends State<SceneryLayersSection> {
  List<Map<String, dynamic>> _items = [];
  bool _busy = false;
  String? _error;
  Map<String, dynamic>? _replacement;
  Map<String, dynamic>? _bridgeHeightMatch;

  Widget _diagnostic(String message) {
    // SelectableText embeds an editable text surface; in this floating
    // platform-view menu use a bounded label and an explicit clipboard action.
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Expanded(
          child: Text(
            message,
            maxLines: 4,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(color: Theme.of(context).colorScheme.error),
          ),
        ),
        IconButton(
          tooltip:
              AppLocalizations.maybeOf(context)?.language == AppLanguage.english
              ? 'Copy diagnostic'
              : 'Diagnose kopieren',
          icon: const Icon(Icons.copy, size: 18),
          onPressed: () => Clipboard.setData(ClipboardData(text: message)),
        ),
      ],
    );
  }

  Future<void> _load(Future<Map<String, dynamic>> Function() action) async {
    if (_busy || !mounted) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final response = await action();
      final items = (response['sceneries'] as List<dynamic>? ?? [])
          .whereType<Map<String, dynamic>>()
          .toList();
      if (mounted) {
        setState(() {
          _items = items;
          if (response.containsKey('bridgeHeightMatch')) {
            _bridgeHeightMatch =
                response['bridgeHeightMatch'] as Map<String, dynamic>?;
          }
          if (response.containsKey('replacement')) {
            _replacement = response['replacement'] as Map<String, dynamic>?;
          }
        });
      }
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _editScenery(Map<String, dynamic> item, bool german) async {
    final id = item['id'] as String;
    final original = {
      for (final key in [
        'alignment',
        'heightOffsetM',
        'bkgHeightOffsetM',
        'buildingRegions',
        'terrainRegions',
        'replaceBuildings',
        'clipTerrain',
      ])
        key: item[key],
    };
    final text = TextEditingController(
      text: const JsonEncoder.withIndent('  ').convert(original),
    );
    String? error;
    final route = DialogRoute<void>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (context, update) {
          Map<String, dynamic> parse() {
            if (text.text.length > 128 * 1024) {
              throw const FormatException('JSON too large');
            }
            final decoded = jsonDecode(text.text);
            if (decoded is! Map<String, dynamic> ||
                decoded['alignment'] is! Map<String, dynamic>) {
              throw const FormatException(
                'Expected scenery edit JSON with alignment',
              );
            }
            return decoded;
          }

          void change(
            void Function(Map<String, dynamic>, Map<String, dynamic>) action,
          ) {
            try {
              final edit = parse();
              final alignment = edit['alignment'] as Map<String, dynamic>;
              action(edit, alignment);
              text.text = const JsonEncoder.withIndent('  ').convert(edit);
              update(() => error = null);
            } catch (e) {
              update(() => error = e.toString());
            }
          }

          void nudge(double east, double north) => change((_, alignment) {
            final latitude = (alignment['latitude'] as num).toDouble();
            final radians = latitude * math.pi / 180;
            final w = math.sqrt(
              1 - 0.00669437999014 * math.pow(math.sin(radians), 2),
            );
            final eastM = 6378137 / w * math.cos(radians) * math.pi / 180;
            final northM =
                6378137 *
                (1 - 0.00669437999014) /
                math.pow(w, 3) *
                math.pi /
                180;
            if (eastM.abs() < 100) {
              throw const FormatException('Too close to pole');
            }
            alignment['longitude'] =
                (alignment['longitude'] as num) + east / eastM;
            alignment['latitude'] = latitude + north / northM;
          });
          return AlertDialog(
            title: Text(
              german
                  ? 'Ausrichtung & Ersatzflächen'
                  : 'Alignment & replacement regions',
            ),
            content: SizedBox(
              width: 560,
              child: SingleChildScrollView(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      german
                          ? item['heightAlignmentMode'] == 'fixed'
                                ? 'JSON aus dem Workbench einfügen oder Werte anpassen. Höhenversatz relativ zum manuell kalibrierten Modellanker; keine automatische Geländehöhenanpassung. Gebäudeersatz im Flug nur bei geladener Kollision, Gelände-Clipping nur für geprüfte Ersatzflächen.'
                                : 'JSON aus dem Workbench einfügen oder Werte anpassen. Höhenversatz relativ zur automatischen Geländehöhe. Gebäudeersatz im Flug nur bei geladenem Kollisionsmesh. Gelände-Clipping im Flug nur für geprüfte Ersatzflächen mit passendem Kollisionsasset.'
                          : item['heightAlignmentMode'] == 'fixed'
                          ? 'Paste workbench JSON or adjust values. Height offset is relative to the manually calibrated model anchor; no automatic terrain height adjustment. Flight replacement requires loaded collision geometry and terrain clipping requires verified patches.'
                          : 'Paste JSON from the workbench or edit values. Height offset is relative to automatic terrain alignment. Building replacement in flight requires a loaded collision mesh. Terrain clipping in flight is limited to verified replacement areas with matching collision assets.',
                    ),
                    Wrap(
                      spacing: 4,
                      children: [
                        TextButton(
                          onPressed: () => nudge(0, 1),
                          child: const Text('N +1 m'),
                        ),
                        TextButton(
                          onPressed: () => nudge(0, -1),
                          child: const Text('S +1 m'),
                        ),
                        TextButton(
                          onPressed: () => nudge(-1, 0),
                          child: const Text('W +1 m'),
                        ),
                        TextButton(
                          onPressed: () => nudge(1, 0),
                          child: const Text('E +1 m'),
                        ),
                        TextButton(
                          onPressed: () => change(
                            (_, a) => a['rotationDeg'] =
                                (a['rotationDeg'] as num) - 0.25,
                          ),
                          child: const Text('−0.25°'),
                        ),
                        TextButton(
                          onPressed: () => change(
                            (_, a) => a['rotationDeg'] =
                                (a['rotationDeg'] as num) + 0.25,
                          ),
                          child: const Text('+0.25°'),
                        ),
                        TextButton(
                          onPressed: () => change(
                            (e, _) => e['heightOffsetM'] =
                                ((e['heightOffsetM'] as num?) ?? 0) - 0.25,
                          ),
                          child: const Text('Z −0.25 m'),
                        ),
                        TextButton(
                          onPressed: () => change(
                            (e, _) => e['heightOffsetM'] =
                                ((e['heightOffsetM'] as num?) ?? 0) + 0.25,
                          ),
                          child: const Text('Z +0.25 m'),
                        ),
                        TextButton(
                          onPressed: () => change(
                            (e, _) => e['bkgHeightOffsetM'] =
                                ((e['bkgHeightOffsetM'] as num?) ?? 0) - 5,
                          ),
                          child: const Text('BKG Z −5 m'),
                        ),
                        TextButton(
                          onPressed: () => change(
                            (e, _) => e['bkgHeightOffsetM'] =
                                ((e['bkgHeightOffsetM'] as num?) ?? 0) + 5,
                          ),
                          child: const Text('BKG Z +5 m'),
                        ),
                        TextButton(
                          onPressed: () => change(
                            (_, a) => a['scale'] = (a['scale'] as num) - 0.01,
                          ),
                          child: const Text('Scale −0.01'),
                        ),
                        TextButton(
                          onPressed: () => change(
                            (_, a) => a['scale'] = (a['scale'] as num) + 0.01,
                          ),
                          child: const Text('Scale +0.01'),
                        ),
                        TextButton(
                          onPressed: () => change(
                            (e, _) => e['replaceBuildings'] =
                                e['replaceBuildings'] != true,
                          ),
                          child: Text(
                            german
                                ? 'Gebäude-Ersatz umschalten'
                                : 'Toggle building replacement',
                          ),
                        ),
                        TextButton(
                          onPressed: () => change(
                            (e, _) =>
                                e['clipTerrain'] = e['clipTerrain'] != true,
                          ),
                          child: Text(
                            german
                                ? 'Gelände-Clipping umschalten'
                                : 'Toggle terrain clipping',
                          ),
                        ),
                      ],
                    ),
                    TextField(
                      controller: text,
                      minLines: 8,
                      maxLines: 15,
                      onChanged: (_) => update(() => error = null),
                      style: const TextStyle(
                        fontFamily: 'monospace',
                        fontSize: 12,
                      ),
                      autocorrect: false,
                      enableSuggestions: false,
                      decoration: const InputDecoration(
                        border: OutlineInputBorder(),
                        labelText: 'Scenery JSON',
                      ),
                    ),
                    if (error != null)
                      Text(
                        error!,
                        style: TextStyle(
                          color: Theme.of(context).colorScheme.error,
                        ),
                      ),
                  ],
                ),
              ),
            ),
            actions: [
              TextButton(
                onPressed: () {
                  Navigator.pop(dialogContext);
                  _load(() => widget.controller.setSceneryEdit(id, null));
                },
                child: Text(
                  german ? 'Original wiederherstellen' : 'Restore original',
                ),
              ),
              TextButton(
                onPressed: () => Navigator.pop(dialogContext),
                child: Text(german ? 'Abbrechen' : 'Cancel'),
              ),
              FilledButton(
                onPressed: () {
                  try {
                    final edit = parse();
                    Navigator.pop(dialogContext);
                    _load(() => widget.controller.setSceneryEdit(id, edit));
                  } catch (e) {
                    update(() => error = e.toString());
                  }
                },
                child: Text(german ? 'Anwenden' : 'Apply'),
              ),
            ],
          );
        },
      ),
    );
    try {
      await Navigator.of(context, rootNavigator: true).push(route);
      await route.completed;
    } finally {
      text.dispose();
    }
  }

  @override
  Widget build(BuildContext context) {
    final german =
        AppLocalizations.maybeOf(context)?.language != AppLanguage.english;
    final controller = widget.controller;
    final enabled = controller.isReady && !_busy;
    return ExpansionTile(
      key: const PageStorageKey('map-real-world-scenery'),
      tilePadding: EdgeInsets.zero,
      title: Text(german ? 'Reale 3D-Umgebungen' : 'Real-world scenery'),
      onExpansionChanged: (expanded) {
        if (expanded && enabled) _load(controller.sceneryStatus);
      },
      children: [
        Text(
          german
              ? 'Experimentell: Kollisionsgeometrie aus Scan, nicht vermessen oder validiert.'
              : 'Experimental: scan-derived collision geometry, not surveyed or validated.',
        ),
        if (controller.developerMenusEnabled && _replacement != null)
          Text(
            german
                ? 'Aktive Masken: Gebäude ${_replacement!['buildingActive'] == true ? 'an' : 'aus'} · Gelände ${_replacement!['terrainActive'] == true ? 'an' : 'aus'}'
                : 'Active masks: buildings ${_replacement!['buildingActive'] == true ? 'on' : 'off'} · terrain ${_replacement!['terrainActive'] == true ? 'on' : 'off'}',
          ),
        if ((_replacement?['errors'] as List? ?? []).isNotEmpty)
          Text(
            '${german ? 'Ersatzflächen nicht aktiv' : 'Replacement unavailable'}: ${(_replacement!['errors'] as List).join(' · ')}',
          ),
        if (_busy) const LinearProgressIndicator(),
        if (_error != null)
          Text(
            controller.developerMenusEnabled
                ? _error!
                : (german
                      ? 'Szenendaten konnten nicht geladen werden.'
                      : 'Unable to load scenery data.'),
            maxLines: 3,
            overflow: TextOverflow.ellipsis,
          ),
        TextButton.icon(
          onPressed: enabled && !controller.navigationActive
              ? () async {
                  final aligning = await Navigator.of(context).push<bool>(
                    MaterialPageRoute<bool>(
                      builder: (_) => SceneryManagementPage(
                        load: controller.sceneryDefinitions,
                        templates: controller.sceneryTemplates,
                        importModel: controller.importSceneryModel,
                        importPackage: controller.importSceneryPackage,
                        exportPackage: controller.exportSceneryPackage,
                        probeTileset: controller.probeSceneryTileset,
                        generateCollider: controller.generateSceneryCollider,
                        saveCollision: controller.saveSceneryCollision,
                        saveReplacement: controller.saveSceneryReplacement,
                        restoreSurvey: controller.restoreSurveyScenery,
                        align: (id) =>
                            controller.alignScenery(id: id, german: german),
                        save: (manifest, create) async {
                          await controller.saveSceneryDefinition(
                            manifest,
                            create: create,
                          );
                        },
                        remove: (id) async {
                          await controller.removeSceneryDefinition(id);
                        },
                        german: german,
                      ),
                    ),
                  );
                  if (context.mounted && aligning == true) {
                    Navigator.pop(context);
                    return;
                  }
                  if (mounted) await _load(controller.sceneryStatus);
                }
              : null,
          icon: const Icon(Icons.folder_open),
          label: Text(german ? 'Umgebungen verwalten' : 'Manage scenery'),
        ),
        TextButton.icon(
          onPressed: enabled ? () => _load(controller.sceneryStatus) : null,
          icon: const Icon(Icons.refresh),
          label: Text(german ? 'Status aktualisieren' : 'Refresh status'),
        ),
        for (final item in _items) ...[
          SwitchListTile.adaptive(
            contentPadding: EdgeInsets.zero,
            title: Text(item['name'] as String? ?? 'Scenery'),
            subtitle: Text(
              controller.developerMenusEnabled
                  ? '${item['state'] ?? 'idle'}${item['message'] == null ? '' : ' · ${item['message']}'}'
                  : switch (item['state']) {
                      'ready' => german ? 'Bereit' : 'Ready',
                      'loading' => german ? 'Wird geladen' : 'Loading',
                      'error' => german ? 'Fehler beim Laden' : 'Loading error',
                      'unavailable' =>
                        german
                            ? 'Derzeit nicht verfügbar'
                            : 'Currently unavailable',
                      _ => german ? 'Nicht geladen' : 'Not loaded',
                    },
            ),
            value: item['enabled'] == true,
            onChanged: enabled
                ? (value) => _load(
                    () => controller.setSceneryEnabled(
                      item['id'] as String,
                      value,
                    ),
                  )
                : null,
          ),
          if (item['message'] is String || item['tileError'] is String)
            _diagnostic('${item['message'] ?? item['tileError']}'),
          if (item['groundUnderlayError'] is String)
            _diagnostic('${item['groundUnderlayError']}'),
          if (item['heightError'] is String)
            _diagnostic(
              '${german ? 'Höhenabgleich' : 'Terrain alignment'}: ${item['heightError']}',
            ),
          if (item['collisionError'] is String &&
              item['collisionIndependent'] != true)
            _diagnostic(
              '${german ? 'Kollision' : 'Collision'}: ${item['collisionError']}',
            ),
          if (item['bundled'] == true &&
              (controller.developerMenusEnabled ||
                  item['state'] == 'error' ||
                  item['state'] == 'unavailable' ||
                  item['heightError'] is String ||
                  item['collisionError'] is String))
            TextButton(
              onPressed: enabled
                  ? () async {
                      final confirmed = await showDialog<bool>(
                        context: context,
                        builder: (dialogContext) => AlertDialog(
                          title: Text(
                            german
                                ? 'Originaldefinition wiederherstellen?'
                                : 'Restore bundled definition?',
                          ),
                          content: Text(
                            german
                                ? 'Nur die gespeicherte Definition dieser Umgebung wird durch die mitgelieferte Version ersetzt. Eigene Ausrichtung, Ersatzflächen und Materialeinstellungen dieser Umgebung gehen verloren. Andere App-Daten bleiben erhalten.'
                                : 'Only this scenery definition is replaced with the bundled version. Its custom alignment, replacement regions and material settings are reset. Other app data is unchanged.',
                          ),
                          actions: [
                            TextButton(
                              onPressed: () =>
                                  Navigator.pop(dialogContext, false),
                              child: Text(german ? 'Abbrechen' : 'Cancel'),
                            ),
                            TextButton(
                              onPressed: () =>
                                  Navigator.pop(dialogContext, true),
                              child: Text(
                                german ? 'Wiederherstellen' : 'Restore',
                              ),
                            ),
                          ],
                        ),
                      );
                      if (confirmed == true && mounted) {
                        await _load(
                          () => controller.restoreBundledScenery(
                            item['id'] as String,
                          ),
                        );
                      }
                    }
                  : null,
              child: Text(
                german
                    ? 'Originaldefinition wiederherstellen'
                    : 'Restore bundled definition',
              ),
            ),
          if (item['remote'] == true && item['streamingState'] == 'loading')
            Text(german ? 'Kacheln werden nachgeladen…' : 'Streaming tiles…'),
          if (item['replacementState'] != null &&
              item['replacementState'] != 'disabled')
            Text(
              '${german ? 'Geländeersatz' : 'Terrain replacement'}: ${item['replacementState']} · ${(item['replacementChecks'] as List? ?? []).where((r) => r['approved'] == true).length} ${german ? 'freigegeben' : 'approved'} · ${item['replacementApplied'] ?? 0} ${german ? 'aktiv' : 'applied'}${item['replacementError'] == null ? '' : ' · ${item['replacementError']}'}',
            ),
          if (item['collisionIndependent'] == true) ...[
            Text(
              german
                  ? 'Kollision: ${item['collisionReady'] == true ? 'aktiv' : item['collisionState'] ?? 'wartend'}${item['collisionError'] == null ? '' : ' · ${item['collisionError']}'}'
                  : 'Collision: ${item['collisionReady'] == true ? 'active' : item['collisionState'] ?? 'pending'}${item['collisionError'] == null ? '' : ' · ${item['collisionError']}'}',
            ),
            if (controller.developerMenusEnabled)
              CheckboxListTile(
                contentPadding: EdgeInsets.zero,
                dense: true,
                title: Text(
                  german
                      ? 'Kollisionsmesh anzeigen (Debug)'
                      : 'Show collision mesh (debug)',
                ),
                value: item['collisionDebug'] == true,
                onChanged:
                    enabled &&
                        item['collisionReady'] == true &&
                        !controller.navigationActive
                    ? (value) => _load(() async {
                        await controller.previewSceneryCollision(
                          item['id'] as String,
                          value!,
                        );
                        return controller.sceneryStatus();
                      })
                    : null,
              ),
          ],
          if (controller.developerMenusEnabled &&
              item['collisionState'] != null)
            Text(
              german
                  ? 'Kollision: ${item['collisionReady'] == true ? 'aktiv' : item['collisionState']} · ${item['collisionTriangles'] ?? 0} Dreiecke${item['collisionError'] == null ? '' : ' · ${item['collisionError']}'}'
                  : 'Collision: ${item['collisionReady'] == true ? 'active' : item['collisionState']} · ${item['collisionTriangles'] ?? 0} triangles${item['collisionError'] == null ? '' : ' · ${item['collisionError']}'}',
            ),
          if (controller.developerMenusEnabled && item['lastHit'] is Map)
            Text(
              german
                  ? 'Letzter Kontakt: Dreieck ${(item['lastHit'] as Map)['triangle']}'
                  : 'Last contact: triangle ${(item['lastHit'] as Map)['triangle']}',
            ),
          if (controller.developerMenusEnabled &&
              item['surveyPositioning'] == null &&
              item['heightAlignmentMode'] == 'fixed' &&
              item['effectiveAlignment'] is Map)
            Text(
              german
                  ? 'Höhenbezug: manuell kalibriert (Workbench; nicht vermessen) · Basisanker: ${(item['baseAnchorHeightM'] as num).toStringAsFixed(2)} m · Versatz: ${((item['appliedHeightOffsetM'] as num?) ?? 0).toStringAsFixed(2)} m · wirksamer Anker: ${((item['effectiveAlignment'] as Map)['ellipsoidHeightM'] as num).toStringAsFixed(2)} m'
                  : 'Height: manual workbench calibration (not surveyed) · Base anchor: ${(item['baseAnchorHeightM'] as num).toStringAsFixed(2)} m · Offset: ${((item['appliedHeightOffsetM'] as num?) ?? 0).toStringAsFixed(2)} m · Effective anchor: ${((item['effectiveAlignment'] as Map)['ellipsoidHeightM'] as num).toStringAsFixed(2)} m',
            ),
          if (item['surveyPositioning'] is Map)
            Text(
              german
                  ? 'Survey (absolut, WGS84): ${item['surveyPositioning']['state']} · Maßstab ${item['effectiveAlignment']['scale']} · Quell-CRS ${item['surveyPositioning']['sourceReference']['horizontalCrs']} / ${item['surveyPositioning']['sourceReference']['verticalDatum']} · Genauigkeit: ${item['surveyPositioning']['accuracy']['method']} (Erstellerangabe)'
                  : 'Survey (absolute, WGS84): ${item['surveyPositioning']['state']} · Scale ${item['effectiveAlignment']['scale']} · Source CRS ${item['surveyPositioning']['sourceReference']['horizontalCrs']} / ${item['surveyPositioning']['sourceReference']['verticalDatum']} · Accuracy: ${item['surveyPositioning']['accuracy']['method']} (producer reported)',
            ),
          if (controller.developerMenusEnabled &&
              item['groundHeightM'] is num &&
              item['effectiveAlignment'] is Map)
            Text(
              german
                  ? 'Gelände: ${(item['groundHeightM'] as num).toStringAsFixed(1)} m · Modellanker: ${((item['effectiveAlignment'] as Map)['ellipsoidHeightM'] as num).toStringAsFixed(1)} m (experimentell)'
                  : 'Terrain: ${(item['groundHeightM'] as num).toStringAsFixed(1)} m · Model anchor: ${((item['effectiveAlignment'] as Map)['ellipsoidHeightM'] as num).toStringAsFixed(1)} m (experimental)',
            ),
          if (controller.developerMenusEnabled &&
              item['modelGroundReferenceM'] is num &&
              item['groundResidualM'] is num)
            Text(
              german
                  ? 'Modell-Bodenreferenz: ${(item['modelGroundReferenceM'] as num).toStringAsFixed(2)} m · Abweichung: ${(item['groundResidualM'] as num).toStringAsFixed(2)} m'
                  : 'Model ground reference: ${(item['modelGroundReferenceM'] as num).toStringAsFixed(2)} m · Residual: ${(item['groundResidualM'] as num).toStringAsFixed(2)} m',
            ),
          if (item['heightState'] == 'pending' ||
              item['heightState'] == 'unavailable' ||
              (item['heightState'] == 'original' &&
                  item['heightAlignmentMode'] == 'terrain' &&
                  item['calibration'] != null))
            Text(
              german
                  ? 'Geländehöhenabgleich ausstehend: Das Scanmodell bleibt bis zur erfolgreichen Kalibrierung ausgeblendet.${!controller.developerMenusEnabled || item['heightError'] == null ? '' : ' · ${item['heightError']}'}'
                  : 'Terrain alignment pending: scenery remains hidden until ground calibration succeeds.${!controller.developerMenusEnabled || item['heightError'] == null ? '' : ' · ${item['heightError']}'}',
            ),
          if (controller.developerMenusEnabled &&
              item['id'] == 'de-bb-ruedersdorf-chemical-plant') ...[
            Text(
              german
                  ? 'BKG-Höhenkorrektur: ${((item['bkgHeightOffsetM'] as num?) ?? 0).toStringAsFixed(2)} m (nur BKG-Beta, getrennt von normalem Cesium)'
                  : 'BKG height adjustment: ${((item['bkgHeightOffsetM'] as num?) ?? 0).toStringAsFixed(2)} m (BKG Beta only)',
            ),
            Text(
              german
                  ? 'Bodenabgleich: Tippe auf eine ebene Bodenfläche möglichst mittig im Originalscan. Der Scan wird ausgeblendet; tippe dann möglichst auf dieselbe Stelle der Karte (freies Gelände, kein LoD2-Dach). Ergebnis prüfen und erst danach übernehmen.'
                  : 'Ground height match: tap an even ground area near the scan center. The scan hides temporarily; tap the same map terrain spot (not a LoD2 roof). Review and confirm the offset before applying.',
            ),
            Wrap(
              spacing: 8,
              children: [
                TextButton.icon(
                  onPressed: enabled
                      ? () => _load(
                          () => controller.beginSceneryBridgeHeightMatch(
                            item['id'] as String,
                          ),
                        )
                      : null,
                  icon: const Icon(Icons.straighten),
                  label: Text(
                    german ? 'Bodenhöhe vergleichen' : 'Compare ground heights',
                  ),
                ),
                if (_bridgeHeightMatch?['phase'] != null &&
                    _bridgeHeightMatch?['phase'] != 'idle')
                  TextButton(
                    onPressed: enabled
                        ? () => _load(controller.cancelSceneryBridgeHeightMatch)
                        : null,
                    child: Text(
                      german ? 'Abgleich abbrechen' : 'Cancel matching',
                    ),
                  ),
              ],
            ),
            if (_bridgeHeightMatch?['phase'] == 'scan')
              Text(
                german
                    ? 'Schritt 1/2: Scan-Boden in der Anlagenmitte antippen.'
                    : 'Step 1/2: Tap scanned ground near the site center.',
              ),
            if (_bridgeHeightMatch?['phase'] == 'target')
              Text(
                german
                    ? 'Schritt 2/2: Dieselbe Stelle auf dem Kartengelände antippen.'
                    : 'Step 2/2: Tap the same point on map terrain.',
              ),
            if (_bridgeHeightMatch?['error'] is String)
              Text(
                '${_bridgeHeightMatch!['error']}',
                style: TextStyle(color: Theme.of(context).colorScheme.error),
              ),
            if (_bridgeHeightMatch?['phase'] == 'proposal' &&
                _bridgeHeightMatch?['proposedOffsetM'] is num) ...[
              Text(
                '${german ? 'Höhenabweichung' : 'Height difference'}: ${((_bridgeHeightMatch!['deltaM'] as num?) ?? 0).toStringAsFixed(2)} m · '
                '${german ? 'BKG-Zielversatz' : 'Proposed BKG offset'}: ${(_bridgeHeightMatch!['proposedOffsetM'] as num).toStringAsFixed(2)} m · '
                '${_bridgeHeightMatch!['surface']} · '
                '${german ? 'Punktabstand' : 'Point separation'}: ${((_bridgeHeightMatch!['horizontalM'] as num?) ?? 0).toStringAsFixed(1)} m',
              ),
              if (_bridgeHeightMatch!['warning'] is String)
                Text('${_bridgeHeightMatch!['warning']}'),
              FilledButton.icon(
                onPressed: enabled
                    ? () => _load(
                        () => controller.setSceneryEdit(item['id'] as String, {
                          for (final key in [
                            'alignment',
                            'heightOffsetM',
                            'buildingRegions',
                            'terrainRegions',
                            'replaceBuildings',
                            'clipTerrain',
                          ])
                            key: item[key],
                          'bkgHeightOffsetM':
                              (_bridgeHeightMatch!['proposedOffsetM'] as num)
                                  .toDouble(),
                        }),
                      )
                    : null,
                icon: const Icon(Icons.check),
                label: Text(
                  german ? 'Bodenhöhe übernehmen' : 'Apply ground height',
                ),
              ),
            ],
          ],
          if (controller.developerMenusEnabled &&
              (item['buildingRegions'] as List?)?.isNotEmpty == true)
            SwitchListTile.adaptive(
              contentPadding: EdgeInsets.zero,
              title: Text(
                german
                    ? 'LoD2 im Ersatzbereich ausblenden'
                    : 'Hide LoD2 in replacement region',
              ),
              subtitle: Text(
                german
                    ? 'Experimenteller Scan-Umriss. Im Flug nur bei aktiver Kollision.'
                    : 'Experimental scan outline. In flight only with active collision.',
              ),
              value: item['replaceBuildings'] == true,
              onChanged: enabled
                  ? (value) => _load(
                      () => controller.setSceneryEdit(item['id'] as String, {
                        for (final key in [
                          'alignment',
                          'heightOffsetM',
                          'bkgHeightOffsetM',
                          'buildingRegions',
                          'terrainRegions',
                          'clipTerrain',
                        ])
                          key: item[key],
                        'replaceBuildings': value,
                      }),
                    )
                  : null,
            ),
          if (controller.developerMenusEnabled &&
              item['groundUnderlayState'] != null &&
              item['groundUnderlayState'] != 'idle')
            Text(
              german
                  ? 'DGM1-Unterlage: ${item['groundUnderlayState']} · Sichtbar: ${item['groundUnderlayVisible'] == true ? 'ja' : 'nein'}${item['groundUnderlayError'] == null ? '' : ' · ${item['groundUnderlayError']}'}'
                  : 'DGM1 underlay: ${item['groundUnderlayState']} · Visible: ${item['groundUnderlayVisible'] == true ? 'yes' : 'no'}${item['groundUnderlayError'] == null ? '' : ' · ${item['groundUnderlayError']}'}',
            ),
          if (controller.developerMenusEnabled &&
              (item['terrainRegions'] as List?)?.isNotEmpty == true)
            SwitchListTile.adaptive(
              contentPadding: EdgeInsets.zero,
              title: Text(
                german
                    ? 'Geprüfte Gelände-Ersatzflächen inkl. DGM1 (Test)'
                    : 'Verified ground areas including DGM1 (test)',
              ),
              subtitle: Text(
                german
                    ? 'Freigegeben: ${item['terrainReplacementApproved'] ?? 0}/${(item['terrainRegions'] as List?)?.length ?? 0} · Randprüfung: ${item['terrainSeamState'] ?? 'idle'}. Nicht freigegebene Flächen behalten das Standardgelände.'
                    : 'Approved: ${item['terrainReplacementApproved'] ?? 0}/${(item['terrainRegions'] as List?)?.length ?? 0} · seam check: ${item['terrainSeamState'] ?? 'idle'}. Unapproved areas retain base terrain.',
              ),
              value: item['clipTerrain'] == true,
              onChanged: enabled
                  ? (value) => _load(
                      () => controller.setSceneryEdit(item['id'] as String, {
                        for (final key in [
                          'alignment',
                          'heightOffsetM',
                          'bkgHeightOffsetM',
                          'buildingRegions',
                          'terrainRegions',
                          'replaceBuildings',
                        ])
                          key: item[key],
                        'clipTerrain': value,
                      }),
                    )
                  : null,
            ),
          if (controller.developerMenusEnabled &&
              item['terrainSeamChecks'] is List &&
              (item['terrainSeamChecks'] as List).isNotEmpty)
            _terrainSeamDiagnostics(item['terrainSeamChecks'] as List, german),
          Wrap(
            spacing: 8,
            children: [
              TextButton.icon(
                onPressed: enabled
                    ? () async {
                        final alignment = item['alignment'];
                        if (alignment is! Map<String, dynamic>) return;
                        final latitude = alignment['latitude'],
                            longitude = alignment['longitude'];
                        if (latitude is! num || longitude is! num) return;
                        try {
                          await controller.flyTo(
                            latitude: latitude.toDouble(),
                            longitude: longitude.toDouble(),
                            altitude: 450,
                          );
                        } catch (error) {
                          if (mounted) {
                            setState(() => _error = error.toString());
                          }
                        }
                      }
                    : null,
                icon: const Icon(Icons.location_on_outlined),
                label: Text(german ? 'Auf Karte zeigen' : 'Show on map'),
              ),
              if (controller.developerMenusEnabled &&
                  item['remote'] != true &&
                  item['surveyPositioning'] == null)
                TextButton.icon(
                  onPressed: enabled ? () => _editScenery(item, german) : null,
                  icon: const Icon(Icons.tune),
                  label: Text(
                    german
                        ? 'Ausrichtung & Ersatzflächen'
                        : 'Alignment & replacement regions',
                  ),
                ),
              if (item['state'] == 'error' ||
                  item['tileError'] is String ||
                  item['replacementState'] == 'unavailable' ||
                  (item['replacementChecks'] as List? ?? []).any(
                    (r) => r['approved'] != true,
                  ))
                TextButton(
                  onPressed: enabled
                      ? () => _load(
                          () => controller.retryScenery(item['id'] as String),
                        )
                      : null,
                  child: Text(german ? 'Erneut laden' : 'Retry'),
                ),
            ],
          ),
        ],
      ],
    );
  }
}
