import 'dart:convert';
import 'dart:io';
import 'dart:ui' show FrameTiming;

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:verger_flutter/verger_flutter.dart';

FrameTiming _timing({required int vsyncUs, required int buildUs, required int rasterUs}) {
  final buildStart = vsyncUs + 500;
  // The raster thread starts on a frame when it is handed over.
  final rasterStart = buildStart + buildUs;
  return FrameTiming(
    vsyncStart: vsyncUs,
    buildStart: buildStart,
    buildFinish: buildStart + buildUs,
    rasterStart: rasterStart,
    rasterFinish: rasterStart + rasterUs,
    rasterFinishWallTime: rasterStart + rasterUs,
  );
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('a frame costs its slower half: both threads have a whole budget', () {
    final sample = sampleOf(_timing(vsyncUs: 1000000, buildUs: 10000, rasterUs: 12000), 16.667);
    expect(sample.tMs, 1000);
    expect(sample.durMs, 12);
    expect(sample.durMs, lessThan(sample.deadlineMs));
    expect(sample.stages?.uiMs, 10);
    expect(sample.stages?.renderMs, 12);
    expect(sample.stages?.gpuMs, isNull);
    expect(sample.stages?.delayMs, 0.5);
  });

  test('an unreported refresh rate is taken as 60 Hz', () {
    expect(frameBudgetMs(120), closeTo(8.333, 0.001));
    for (final unknown in [0.0, -1.0, double.nan, double.infinity]) {
      expect(frameBudgetMs(unknown), closeTo(16.667, 0.001));
    }
  });

  group('on Android', () {
    const control = MethodChannel('verger/control');
    const events = EventChannel('verger/events');
    final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    late List<MethodCall> calls;
    late MockStreamHandlerEventSink native;

    setUp(() {
      debugDefaultTargetPlatformOverride = TargetPlatform.android;
      calls = [];
      messenger.setMockMethodCallHandler(control, (call) async {
        calls.add(call);
        if (call.method != 'readCapacity') return null;
        return {
          'totalMemoryBytes': 4e9,
          'sdkInt': 34,
          'supportsRenderEffect': true,
          'buildFingerprint': 'samsung/a52/secret',
        };
      });
      messenger.setMockStreamHandler(
        events,
        MockStreamHandler.inline(onListen: (_, sink) => native = sink),
      );
    });

    tearDown(() {
      debugDefaultTargetPlatformOverride = null;
      messenger.setMockMethodCallHandler(control, null);
      messenger.setMockStreamHandler(events, null);
    });

    test('asks for every device sensor but the view hierarchy\'s frames', () async {
      final sense = VergerSense();
      await sense.start();
      final start = calls.singleWhere((call) => call.method == 'start');
      expect((start.arguments as Map)['sensors'], {
        'frames': false,
        'threads': true,
        'memory': true,
        'thermal': true,
        'power': true,
        'network': true,
      });
      await sense.stop();
      expect(calls.last.method, 'stop');
      expect(sense.running, isFalse);
      sense.dispose();
    });

    test('records a session the TypeScript policies can replay', () async {
      var at = 1000.0;
      final sense = VergerSense(now: () => at, maxEvents: 3);
      await sense.start();
      at = 1500;
      native.success({
        'name': 'onThermal',
        'body': {'status': 'moderate', 'headroom': 0.9, 'sensedAtMs': 1499.0},
      });
      native.success({'name': 'onUnknown', 'body': <String, Object?>{}});
      await pumpEventQueue();
      at = 2000;
      sense.addWindow(const JudgedWindow(
        FrameWindow(
          startMs: 1000,
          endMs: 1500,
          frames: 30,
          averageMs: 24,
          targetMs: 16.5,
          worstMs: 40,
          droppedRatio: 0.25,
          missed: 10,
          stages: FrameStages(uiMs: 6, renderMs: 24, gpuMs: null, delayMs: 0.5),
        ),
        FrameState.stressed,
        forward: true,
      ));
      at = 3000;
      sense.add(const PowerReading(saver: true));
      sense.add(const PowerReading(saver: false));

      expect(sense.latest<ThermalReading>()?.status, 'moderate');
      expect(sense.dropped, 1);
      // Shared with `flutterRecording.test.ts` in verger-core, which replays it.
      expect(
        jsonDecode(jsonEncode(sense.recording())),
        jsonDecode(File('test/fixtures/recording.json').readAsStringSync()),
      );
      sense.dispose();
      native.success({
        'name': 'onPowerSaver',
        'body': {'saver': true},
      });
      await pumpEventQueue();
    });

    test('without the plugin it says so and still runs', () async {
      messenger.setMockMethodCallHandler(control, null);
      final sense = VergerSense();
      await sense.start();
      expect(sense.running, isTrue);
      expect(sense.nativeError, isA<MissingPluginException>());
      sense.dispose();
    });
  });

  test('elsewhere no native call is made', () async {
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    final sense = VergerSense();
    await sense.start();
    expect(sense.nativeError, isNull);
    await sense.stop();
    sense.dispose();
    debugDefaultTargetPlatformOverride = null;
  });
}
