import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

import 'config.dart';
import 'readings.dart';

/// Which device sensors run. A sensor that is off registers nothing.
class Sensors {
  const Sensors({
    this.threads = true,
    this.memory = true,
    this.thermal = true,
    this.power = true,
    this.network = true,
  });

  final bool threads;
  final bool memory;
  final bool thermal;
  final bool power;
  final bool network;

  Map<String, bool> toMap() => {
        // The view hierarchy's frames are not Flutter's: see `FrameSense`.
        'frames': false,
        'threads': threads,
        'memory': memory,
        'thermal': thermal,
        'power': power,
        'network': network,
      };
}

/// Verger's Android sensors (`packages/verger-android`), through `VergerFlutterPlugin.kt`. On
/// every other platform nothing is sensed natively and every call does nothing.
class NativeSense {
  static const MethodChannel _control = MethodChannel('verger/control');
  static const EventChannel _events = EventChannel('verger/events');

  StreamSubscription<Object?>? _subscription;

  static bool get supported => !kIsWeb && defaultTargetPlatform == TargetPlatform.android;

  Future<void> start(
    SenseConfig config,
    Sensors sensors,
    void Function(VergerReading reading) onReading,
  ) async {
    if (!supported || _subscription != null) return;
    // Listen first: the sensors report their current state as they start.
    _subscription = _events.receiveBroadcastStream().listen((message) {
      if (message is! Map<Object?, Object?>) return;
      final name = message['name'];
      final body = message['body'];
      if (name is! String || body is! Map<Object?, Object?>) return;
      final reading = VergerReading.fromNative(name, body);
      if (reading != null) onReading(reading);
    });
    await _control.invokeMethod<void>('start', {...config.toMap(), 'sensors': sensors.toMap()});
  }

  Future<void> stop() async {
    final subscription = _subscription;
    if (subscription == null) return;
    _subscription = null;
    await _control.invokeMethod<void>('stop');
    await subscription.cancel();
  }

  /// Device facts as `DeviceFacts.kt` returns them; null where nothing is sensed natively.
  Future<Map<String, Object?>?> readCapacity() async =>
      supported ? _control.invokeMapMethod<String, Object?>('readCapacity') : null;
}
