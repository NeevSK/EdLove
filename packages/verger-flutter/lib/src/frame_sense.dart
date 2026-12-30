import 'dart:async';
import 'dart:math' as math;
import 'dart:ui' show FramePhase, FrameTiming;

import 'package:flutter/scheduler.dart';
import 'package:flutter/widgets.dart';

import 'config.dart';
import 'frames.dart';

/// Flutter's own frame timings, as verger's frame windows.
///
/// Android's `FrameMetrics`, which verger reads on React Native, meters the view hierarchy;
/// Flutter draws to its own surface, so its frames are read here instead, on every platform.
class FrameSense {
  FrameSense(SenseConfig config, void Function(JudgedWindow window) onWindow)
      : _estimator = FrameWindowEstimator(config, onWindow);

  /// The engine reports timings about once a second in release builds, so a window is only known
  /// to be over once a report could have brought another frame for it.
  static const Duration _silence = Duration(milliseconds: 1500);

  final FrameWindowEstimator _estimator;
  Timer? _flush;
  bool _running = false;
  bool _listening = false;

  /// Listens from the first drawn frame on: that one pays for startup, not for the interface.
  Future<void> start() async {
    if (_running) return;
    _running = true;
    await WidgetsBinding.instance.waitUntilFirstFrameRasterized;
    // Stopped, or stopped and started again, while waiting.
    if (!_running || _listening) return;
    _listening = true;
    SchedulerBinding.instance.addTimingsCallback(_onTimings);
  }

  void stop() {
    if (!_running) return;
    _running = false;
    if (_listening) SchedulerBinding.instance.removeTimingsCallback(_onTimings);
    _listening = false;
    _flush?.cancel();
    _flush = null;
    _estimator.close();
  }

  void _onTimings(List<FrameTiming> timings) {
    final displays = SchedulerBinding.instance.platformDispatcher.displays;
    final budgetMs = frameBudgetMs(displays.isEmpty ? 0 : displays.first.refreshRate);
    for (final timing in timings) {
      _estimator.add(sampleOf(timing, budgetMs));
    }
    _flush?.cancel();
    _flush = Timer(_silence, _estimator.close);
  }
}

/// The time one frame may take. A display that does not report its rate is taken as 60 Hz, as
/// the Kotlin estimator does.
double frameBudgetMs(double refreshRateHz) =>
    refreshRateHz.isFinite && refreshRateHz > 0 ? 1000 / refreshRateHz : 1000 / 60;

/// Building and rasterizing overlap, each with a whole budget of its own, so a frame costs what
/// its slower half costs; adding them would call a smooth animation janky. The GPU's own time is
/// not in a [FrameTiming], so it stays unknown.
FrameSample sampleOf(FrameTiming timing, double budgetMs) {
  final buildMs = timing.buildDuration.inMicroseconds / 1000;
  final rasterMs = timing.rasterDuration.inMicroseconds / 1000;
  return FrameSample(
    tMs: timing.timestampInMicroseconds(FramePhase.vsyncStart) / 1000,
    durMs: math.max(buildMs, rasterMs),
    deadlineMs: budgetMs,
    stages: FrameStages(
      uiMs: buildMs,
      renderMs: rasterMs,
      gpuMs: null,
      delayMs: timing.vsyncOverhead.inMicroseconds / 1000,
    ),
  );
}
