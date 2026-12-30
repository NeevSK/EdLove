import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:verger_flutter/verger_flutter.dart';

/// The contract Kotlin builds payloads to and TypeScript maps them by.
void main() {
  final contract = jsonDecode(
    File('../verger-android/contract/native-events.json').readAsStringSync(),
  ) as Map<String, dynamic>;

  const names = {'network': 'onNetwork', 'battery': 'onBattery', 'dataUsage': 'onDataUsage'};

  test('covers every group of the contract', () {
    expect(contract.keys.where((key) => key != 'about').toSet(), names.keys.toSet());
  });

  for (final MapEntry(key: group, value: name) in names.entries) {
    for (final entry in (contract[group] as List).cast<Map<String, dynamic>>()) {
      test('$group: ${entry['case']}', () {
        final payload = (entry['payload'] as Map).cast<Object?, Object?>();
        expect(VergerReading.fromNative(name, payload)?.toEvent(0), entry['event']);
      });
    }
  }

  test('keeps when the platform sensed it beside when it arrived', () {
    final event = VergerReading.fromNative('onPowerSaver', {'saver': true, 'sensedAtMs': 12.5});
    expect(event?.toEvent(20), {'type': 'power', 'at': 20, 'saver': true, 'sensedAt': 12.5});
  });

  test('an unknown name or an unusable payload is dropped, never guessed', () {
    expect(VergerReading.fromNative('onSomethingNew', {}), isNull);
    expect(VergerReading.fromNative('onPowerSaver', {}), isNull);
    expect(VergerReading.fromNative('onMemory', {'availableMb': double.nan}), isNull);
    expect(VergerReading.fromNative('onThreadLoad', {'processCores': 1.0}), isNull);
  });
}
