import 'dart:convert';
import 'dart:typed_data';

import 'package:file_selector/file_selector.dart';
import 'package:flutter/material.dart';

import '../globe/globe_controller.dart';

/// The same session-local RF-only region is used by both radio workflows.
class BuildingRfSection extends StatefulWidget {
  const BuildingRfSection({
    super.key,
    required this.globe,
    this.disabled = false,
  });

  final GlobeController globe;
  final bool disabled;

  @override
  State<BuildingRfSection> createState() => _BuildingRfSectionState();
}

class _BuildingRfSectionState extends State<BuildingRfSection> {
  Map<String, dynamic>? _status;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _run(widget.globe.buildingRfStatus);
  }

  Future<void> _run(Future<Map<String, dynamic>> Function() action) async {
    if (_busy || !mounted) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final result = await action();
      if (mounted) setState(() => _status = result);
    } catch (error) {
      if (mounted) setState(() => _error = '$error');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<Map<String, dynamic>> _import() async {
    final globe = widget.globe;
    final file = await openFile(
      acceptedTypeGroups: [
        const XTypeGroup(
          label: 'Building RF JSON',
          extensions: ['json'],
          mimeTypes: ['application/json'],
          uniformTypeIdentifiers: ['public.json'],
        ),
      ],
    );
    if (file == null) return globe.buildingRfStatus();
    const limit = 2 * 1024 * 1024;
    final size = await file.length();
    if (size <= 0 || size > limit) {
      throw const FormatException('Choose a building RF JSON up to 2 MiB');
    }
    final bytes = BytesBuilder(copy: false);
    await for (final chunk in file.openRead(0, size)) {
      if (bytes.length + chunk.length > limit) {
        throw const FormatException('Building RF region exceeds 2 MiB');
      }
      bytes.add(chunk);
    }
    final data = jsonDecode(utf8.decode(bytes.takeBytes()));
    if (data is! Map<String, dynamic>) {
      throw const FormatException('Invalid building RF JSON');
    }
    if (!mounted) return globe.buildingRfStatus();
    return globe.installBuildingRf(data);
  }

  @override
  Widget build(BuildContext context) {
    final de = Localizations.localeOf(context).languageCode == 'de';
    String t(String german, String english) => de ? german : english;
    final blocked =
        _busy ||
        widget.disabled ||
        widget.globe.navigationActive ||
        !widget.globe.isReady;
    final status = _status;
    final source = status?['source'];
    return ExpansionTile(
      title: Text(
        t(
          'Gebäude-Funkmodell (experimentell)',
          'Building RF model (experimental)',
        ),
      ),
      subtitle: Text(
        status?['enabled'] == true
            ? t(
                'Aktiv – geschätzte, lokale Abdeckung',
                'Enabled – estimated, local coverage',
              )
            : t(
                'Aus – Gelände und Custom Scenery',
                'Off – terrain and custom scenery',
              ),
      ),
      children: [
        Text(
          t(
            'Nur für diese Renderer-Sitzung. Importierte metrische Gebäudeproxies sind keine Messwerte. Fehlende Abdeckung bleibt unbekannt. Keine automatischen Downloads.',
            'For this renderer session only. Imported metric building proxies are not measurements. Missing coverage remains unknown. No automatic downloads.',
          ),
        ),
        SwitchListTile.adaptive(
          title: Text(
            t(
              'Gebäude bei Funkanalyse berücksichtigen',
              'Include buildings in radio analysis',
            ),
          ),
          value: status?['enabled'] == true,
          onChanged: blocked || status == null
              ? null
              : (value) => _run(() => widget.globe.configureBuildingRf(value)),
        ),
        Wrap(
          spacing: 8,
          children: [
            TextButton.icon(
              onPressed: blocked ? null : () => _run(_import),
              icon: const Icon(Icons.file_open),
              label: Text(t('RF-Region importieren', 'Import RF region')),
            ),
            TextButton(
              onPressed: blocked || status?['loaded'] != true
                  ? null
                  : () => _run(widget.globe.clearBuildingRf),
              child: Text(t('Region entfernen', 'Remove region')),
            ),
            TextButton(
              onPressed: blocked
                  ? null
                  : () => _run(widget.globe.buildingRfStatus),
              child: Text(t('Aktualisieren', 'Refresh')),
            ),
          ],
        ),
        if (_busy) const LinearProgressIndicator(),
        if (_error != null)
          Text(
            _error!,
            style: TextStyle(color: Theme.of(context).colorScheme.error),
          ),
        if (status != null)
          Text(
            '${t('Gebäude', 'Buildings')}: ${status['buildings'] ?? 0} · ${t('Indexzellen', 'Index cells')}: ${status['indexCells'] ?? 0} · Cache: ${status['resident'] ?? 0}/256 · ${t('Ausstehend', 'Pending')}: ${status['pending'] ?? 0} · ${t('Unvollständig', 'Incomplete')}: ${status['incomplete'] ?? 0}',
          ),
        if (source is Map)
          Text(
            '${source['dataset']} · ${source['edition']}\n${source['attribution']} · ${source['license']}\n${source['horizontalReference']} · ${source['verticalReference']}',
          ),
      ],
    );
  }
}
