import 'dart:convert';
import 'dart:io';

import 'package:fpvmanager/features/home/developer_benchmark_comparison.dart';

Future<void> main(List<String> args) async {
  try {
    if (args.length < 2 || args.length > 4) {
      throw const FormatException(
        'Use 2–4 local JSON or JSON.GZ files; first is baseline',
      );
    }
    final reports = <Map<String, dynamic>>[];
    for (final path in args) {
      final file = File(path);
      if (await file.length() > benchmarkComparisonMaxBytes) {
        throw const FormatException('Benchmark too large');
      }
      reports.add(parseBenchmarkBytesForComparison(await file.readAsBytes()));
    }
    stdout.writeln(
      const JsonEncoder.withIndent('  ')
          .convert(compareBenchmarkReports(reports)),
    );
  } catch (error) {
    stderr.writeln('Comparison failed: $error');
    exitCode = 1;
  }
}
