import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:verger_flutter/verger_flutter.dart';

import '../../core/theme/tokens.g.dart';
import '../../core/ui/guru_button.dart';
import '../../core/ui/guru_card.dart';

/// Kept for the app's life, so a session started in the lab goes on while other screens are used.
/// Nothing is sensed until the lab starts it.
final vergerSenseProvider = ChangeNotifierProvider<VergerSense>((ref) => VergerSense());

/// What verger senses in this app, live. Not in release builds (see `app_router.dart`). Judge
/// frames in a profile build: a debug build's are slower than any user's.
class VergerLabScreen extends ConsumerWidget {
  const VergerLabScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final sense = ref.watch(vergerSenseProvider);
    final frames = sense.latest<FrameReading>();
    final threads = sense.latest<ThreadLoadReading>();
    final memory = sense.latest<MemoryReading>();
    final thermal = sense.latest<ThermalReading>();
    final battery = sense.latest<BatteryReading>();
    final network = sense.latest<NetworkReading>();
    final nativeError = sense.nativeError;

    return Scaffold(
      backgroundColor: GuruColors.vellum,
      appBar: AppBar(title: const Text('Verger lab')),
      body: ListView(
        padding: const EdgeInsets.all(GuruSpacing.md),
        children: [
          GuruButton(
            label: sense.running ? 'Stop measuring' : 'Start measuring',
            onPressed: sense.running ? sense.stop : sense.start,
          ),
          const SizedBox(height: GuruSpacing.sm),
          GuruButton(
            label: 'Copy recording (${sense.recorded} events)',
            variant: GuruButtonVariant.outline,
            onPressed: sense.recorded == 0
                ? null
                : () => Clipboard.setData(ClipboardData(text: jsonEncode(sense.recording()))),
          ),
          const SizedBox(height: GuruSpacing.md),
          if (nativeError != null) _Readings('Device sensors are not running', {'Why': '$nativeError'}),
          _Readings('Frames', {
            'State': frames?.state.name,
            'Average': _number(frames?.window.averageMs, 'ms'),
            'Budget': _number(frames?.window.targetMs, 'ms'),
            'Worst': _number(frames?.window.worstMs, 'ms'),
            'Build': _number(frames?.window.stages?.uiMs, 'ms'),
            'Raster': _number(frames?.window.stages?.renderMs, 'ms'),
          }),
          _Readings('Threads, in cores', {
            for (final MapEntry(:key, :value) in (threads?.cores ?? const {}).entries)
              key: _number(value, ''),
            'Whole app': _number(threads?.processCores, ''),
            'Busiest unnamed': threads?.topOtherName,
          }),
          _Readings('Memory', {
            'Free': _number(memory?.availableMb, 'MB'),
            'This app': _number(memory?.rssMb, 'MB'),
            'Low': memory?.lowMemory.toString(),
          }),
          _Readings('Heat and battery', {
            'Thermal': thermal?.status,
            'Headroom': _number(thermal?.headroom, ''),
            'Battery': _number(battery?.levelPercent, '%'),
            'Temperature': _number(battery?.temperatureC, '°C'),
          }),
          _Readings('Network', {
            'Type': network?.transport,
            'Metered': network?.metered?.toString(),
            'Data Saver': network?.dataSaver,
          }),
        ],
      ),
    );
  }

  static String? _number(double? value, String unit) =>
      value == null ? null : '${value.toStringAsFixed(2)} $unit'.trim();
}

class _Readings extends StatelessWidget {
  const _Readings(this.title, this.rows);

  final String title;
  final Map<String, String?> rows;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: GuruSpacing.md),
      child: GuruCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              title,
              style: const TextStyle(fontWeight: FontWeight.w600, color: GuruColors.ink),
            ),
            const SizedBox(height: GuruSpacing.xs),
            for (final MapEntry(:key, :value) in rows.entries)
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    child: Text(key, style: const TextStyle(color: GuruColors.inkSubtle)),
                  ),
                  Flexible(
                    child: Text(
                      value ?? 'not reported',
                      style: const TextStyle(color: GuruColors.ink),
                    ),
                  ),
                ],
              ),
          ],
        ),
      ),
    );
  }
}
