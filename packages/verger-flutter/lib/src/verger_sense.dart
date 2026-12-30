import 'dart:async';
import 'dart:developer' show Timeline;

import 'package:flutter/foundation.dart';

import 'config.dart';
import 'frame_sense.dart';
import 'frames.dart';
import 'native_sense.dart';
import 'readings.dart';

/// Senses the app's frames and the device it runs on, and records what it sensed. It lowers no
/// quality and holds no policy: the TypeScript policies replay its [recording].
class VergerSense extends ChangeNotifier {
  VergerSense({
    this.config = const SenseConfig(),
    this.sensors = const Sensors(),
    this.maxEvents = 4000,
    double Function()? now,
  }) : _now = now ?? _monotonicMs;

  final SenseConfig config;
  final Sensors sensors;

  /// Replay needs a session's start, so past this many the later events are dropped and counted.
  final int maxEvents;

  final double Function() _now;
  final NativeSense _native = NativeSense();
  late final FrameSense _frames = FrameSense(config, addWindow);

  final Map<Type, VergerReading> _latest = {};
  final List<Map<String, Object?>> _events = [];
  Map<String, Object?>? _capacity;
  double _startedAt = 0;
  bool _stopped = true;
  bool _disposed = false;
  int _dropped = 0;
  Object? _nativeError;

  /// The clock of [FrameTiming] and of every native payload. Policies compare an event's time
  /// with its window's, so a clock with an origin of its own would break them silently.
  static double _monotonicMs() => Timeline.now / 1000;

  bool get running => !_stopped;

  /// Why the device sensors are not running; frames are sensed without them.
  Object? get nativeError => _nativeError;

  /// The last reading of each kind; null until the first.
  T? latest<T extends VergerReading>() => _latest[T] as T?;

  Future<void> start() async {
    if (running) return;
    _latest.clear();
    _events.clear();
    _dropped = 0;
    _nativeError = null;
    _startedAt = _now();
    _stopped = false;
    unawaited(_frames.start());
    try {
      _capacity = await _native.readCapacity();
      if (running) await _native.start(config, sensors, add);
    } on Exception catch (error) {
      // A build without the plugin still senses frames; the lab shows what is missing.
      _nativeError = error;
    }
    if (!_disposed) notifyListeners();
  }

  /// Stops sensing; what was recorded stays readable until the next [start].
  Future<void> stop() async {
    if (!running) return;
    _frames.stop();
    _stopped = true;
    notifyListeners();
    await _native.stop();
  }

  @visibleForTesting
  void addWindow(JudgedWindow judged) {
    if (judged.forward) add(FrameReading(window: judged.window, state: judged.state));
  }

  @visibleForTesting
  void add(VergerReading reading) {
    if (_disposed) return;
    _latest[reading.runtimeType] = reading;
    if (_events.length < maxEvents) {
      _events.add(reading.toEvent(_now()));
    } else {
      _dropped += 1;
    }
    notifyListeners();
  }

  int get recorded => _events.length;
  int get dropped => _dropped;

  /// The session as a `VergerRecording` (`packages/verger-core/src/recording.ts`). Version 0 and
  /// no levers: no policy ran, so nothing was decided or lowered.
  Map<String, Object?> recording() => {
        'policyVersion': 0,
        'options': {
          'at': _startedAt,
          'levers': const <Object>[],
          'memorySensing': NativeSense.supported && _nativeError == null,
          if (_capacity case final capacity?) 'capacity': _capacityFacts(capacity),
        },
        'events': [..._events],
        'dropped': _dropped,
      };

  /// The build fingerprint stays on the device: a recording is made to be shared.
  static Map<String, Object?> _capacityFacts(Map<String, Object?> native) => {
        for (final key in const [
          'totalMemoryBytes',
          'isLowRamDevice',
          'memoryClassMb',
          'sdkInt',
          'cpuCores',
          'refreshRateHz',
        ])
          key: native[key],
        'supportsRenderEffect': native['supportsRenderEffect'] == true,
        'supportsRuntimeShader': native['supportsRuntimeShader'] == true,
        'refreshRatesHz': native['refreshRatesHz'] ?? const <double>[],
        'supportsCpuHints': native['supportsCpuHints'] == true,
        'buildFingerprint': null,
      };

  @override
  void dispose() {
    if (running) {
      _frames.stop();
      _stopped = true;
      unawaited(_native.stop());
    }
    _disposed = true;
    super.dispose();
  }
}
