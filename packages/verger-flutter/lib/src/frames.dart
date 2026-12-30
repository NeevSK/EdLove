import 'dart:math' as math;

import 'config.dart';

/// Mean cost of each pipeline stage. [gpuMs] is null where the platform does not measure it.
class FrameStages {
  const FrameStages({
    required this.uiMs,
    required this.renderMs,
    required this.gpuMs,
    required this.delayMs,
  });

  final double uiMs;
  final double renderMs;
  final double? gpuMs;
  final double delayMs;
}

/// One rendered frame: when it was due and what it cost.
class FrameSample {
  const FrameSample({
    required this.tMs,
    required this.durMs,
    required this.deadlineMs,
    this.stages,
  });

  final double tMs;
  final double durMs;
  final double deadlineMs;
  final FrameStages? stages;
}

enum FrameState { quiet, calm, neutral, stressed }

class FrameWindow {
  const FrameWindow({
    required this.startMs,
    required this.endMs,
    required this.frames,
    required this.averageMs,
    required this.targetMs,
    required this.worstMs,
    required this.droppedRatio,
    required this.missed,
    this.stages,
  });

  final double startMs;
  final double endMs;
  final int frames;
  final double averageMs;
  final double targetMs;
  final double worstMs;
  final double droppedRatio;
  final int missed;
  final FrameStages? stages;
}

/// A closed window, how it was judged, and whether it is worth passing on: calm and quiet
/// windows only matter when they end a run of another state.
class JudgedWindow {
  const JudgedWindow(this.window, this.state, {required this.forward});

  final FrameWindow window;
  final FrameState state;
  final bool forward;
}

/// Groups frames into fixed windows and judges each. Specified by `aggregateFrames`,
/// `classifyFrameWindow` and `shouldForwardWindow` in `packages/verger-core/src/frames.ts`, and
/// held, like the Kotlin estimator, to the golden vectors beside it.
class FrameWindowEstimator {
  FrameWindowEstimator(this.config, this.onWindow);

  final SenseConfig config;
  final void Function(JudgedWindow window) onWindow;

  double? _start;
  double _lastClosedEnd = double.negativeInfinity;
  FrameState? _previousForwarded;
  int _frames = 0;
  int _missed = 0;
  double _sum = 0;
  double _deadlines = 0;
  double _worst = 0;
  int _stageFrames = 0;
  int _gpuFrames = 0;
  double _ui = 0;
  double _render = 0;
  double _gpu = 0;
  double _delay = 0;

  void add(FrameSample sample) {
    final aligned = (sample.tMs / config.windowMs).floorToDouble() * config.windowMs;
    final open = _start;
    if (open == null) {
      // A frame reported late never reopens a closed window; it counts in the next one.
      _start = math.max(aligned, _lastClosedEnd);
    } else if (sample.tMs >= open + config.windowMs) {
      close();
      _start = aligned;
    }
    _frames += 1;
    _sum += sample.durMs;
    _deadlines += sample.deadlineMs;
    _worst = math.max(_worst, sample.durMs);
    if (sample.deadlineMs > 0 && sample.durMs > sample.deadlineMs) {
      _missed += ((sample.durMs - 1e-9) / sample.deadlineMs).floor();
    }
    final stages = sample.stages;
    if (stages != null) {
      _stageFrames += 1;
      _ui += stages.uiMs;
      _render += stages.renderMs;
      _delay += stages.delayMs;
      final gpuMs = stages.gpuMs;
      if (gpuMs != null) {
        _gpuFrames += 1;
        _gpu += gpuMs;
      }
    }
  }

  /// Closes the open window, so the last one before the screen goes still is reported.
  void close() {
    final start = _start;
    if (start == null) return;
    final end = start + config.windowMs;
    final n = _stageFrames;
    final window = FrameWindow(
      startMs: start,
      endMs: end,
      frames: _frames,
      averageMs: _sum / _frames,
      targetMs: _deadlines / _frames,
      worstMs: _worst,
      droppedRatio: _missed / (_frames + _missed),
      missed: _missed,
      stages: n == 0
          ? null
          : FrameStages(
              uiMs: _ui / n,
              renderMs: _render / n,
              // One unmeasured frame makes the mean unknown, as NaN does in the reference.
              gpuMs: _gpuFrames == n ? _gpu / n : null,
              delayMs: _delay / n,
            ),
    );
    _start = null;
    _lastClosedEnd = end;
    _frames = _missed = _stageFrames = _gpuFrames = 0;
    _sum = _deadlines = _worst = _ui = _render = _gpu = _delay = 0;
    final state = classifyFrameWindow(window, config);
    final forward = state == FrameState.stressed ||
        state == FrameState.neutral ||
        state != _previousForwarded;
    if (forward) _previousForwarded = state;
    onWindow(JudgedWindow(window, state, forward: forward));
  }
}

FrameState classifyFrameWindow(FrameWindow window, SenseConfig config) {
  if (window.frames <= 0 || !(window.targetMs > 0)) return FrameState.quiet;
  if (window.frames < config.minSamples) {
    // Few frames: an idle screen, or an app too stalled to draw. Missed frames tell them apart.
    final longFrame = window.worstMs > config.jankFrameFactor * window.targetMs;
    return window.missed >= config.minSamples || longFrame
        ? FrameState.stressed
        : FrameState.quiet;
  }
  final ratio = window.averageMs / window.targetMs;
  if (ratio > config.stressRatio || window.droppedRatio > config.stressDroppedRatio) {
    return FrameState.stressed;
  }
  if (ratio < config.comfortRatio && window.droppedRatio < config.comfortDroppedRatio) {
    return FrameState.calm;
  }
  return FrameState.neutral;
}
