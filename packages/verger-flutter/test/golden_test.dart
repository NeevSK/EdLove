import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:verger_flutter/verger_flutter.dart';

Map<String, dynamic> _json(String path) =>
    jsonDecode(File(path).readAsStringSync()) as Map<String, dynamic>;

double _round(double n) => (n * 1e6).roundToDouble() / 1e6;

/// Flutter's estimator against the vectors the TypeScript reference produced, which the Kotlin
/// estimator is held to as well.
void main() {
  const fixtures = '../verger-core/src/__fixtures__';

  void matches(String name, String budgetKey) {
    final input = _json('$fixtures/$name.json');
    final expected = _json('$fixtures/$name.expected.json');
    final budget = (expected[budgetKey] as num).toDouble();
    final actual = <JudgedWindow>[];
    final estimator = FrameWindowEstimator(const SenseConfig(), actual.add);
    for (final frame in (input['frames'] as List).cast<Map<String, dynamic>>()) {
      final stages = frame['stages'] as Map<String, dynamic>?;
      double stage(String key) => (stages![key] as num).toDouble();
      estimator.add(FrameSample(
        tMs: (frame['tMs'] as num).toDouble(),
        durMs: (frame['durMs'] as num).toDouble(),
        deadlineMs: (frame['deadlineMs'] as num?)?.toDouble() ?? budget,
        stages: stages == null
            ? null
            : FrameStages(
                uiMs: stage('uiMs'),
                renderMs: stage('renderMs'),
                gpuMs: stage('gpuMs'),
                delayMs: stage('delayMs'),
              ),
      ));
    }
    estimator.close();

    final windows = (expected['windows'] as List).cast<Map<String, dynamic>>();
    expect(actual, hasLength(windows.length));
    for (var i = 0; i < windows.length; i++) {
      final JudgedWindow(:window, :state, :forward) = actual[i];
      final stages = window.stages;
      final mine = {
        'startMs': window.startMs,
        'endMs': window.endMs,
        'frames': window.frames,
        'averageMs': _round(window.averageMs),
        'targetMs': _round(window.targetMs),
        'worstMs': _round(window.worstMs),
        'droppedRatio': _round(window.droppedRatio),
        if (stages != null) ...{
          'uiMs': _round(stages.uiMs),
          'renderMs': _round(stages.renderMs),
          'gpuMs': _round(stages.gpuMs!),
          'delayMs': _round(stages.delayMs),
        },
        'state': state.name,
        'forward': forward,
      };
      // Attribution is the policy's work, not the sensor's.
      expect(mine, {...windows[i]}..remove('bottleneck'), reason: '$name, window $i');
    }
  }

  test('matches the frames recorded on an A52', () => matches('a52-self-idle', 'targetMs'));
  test('matches the synthetic stream with stages',
      () => matches('synthetic-stages', 'defaultTargetMs'));

  test('every threshold is verger-core\'s', () {
    final expected = _json('$fixtures/a52-self-idle.expected.json');
    final reference = expected['config'] as Map<String, dynamic>;
    for (final MapEntry(:key, :value) in const SenseConfig().toMap().entries) {
      expect(value, key == 'windowMs' ? expected['windowMs'] : reference[key], reason: key);
    }
  });

  test('a frame reported after its window closed counts in the next one', () {
    final actual = <JudgedWindow>[];
    final estimator = FrameWindowEstimator(const SenseConfig(), actual.add);
    FrameSample at(double tMs) => FrameSample(tMs: tMs, durMs: 5, deadlineMs: 16);
    estimator.add(at(100));
    estimator.close();
    estimator.add(at(200));
    estimator.close();
    expect(actual.map((w) => w.window.startMs), [0, 500]);
  });
}
