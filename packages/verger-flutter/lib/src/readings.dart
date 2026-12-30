import 'frames.dart';

/// One thing verger sensed. [toEvent] is the `VergerEvent` of `packages/verger-core/src/types.ts`,
/// so what a Flutter app records is what the TypeScript policies read.
sealed class VergerReading {
  const VergerReading({this.sensedAtMs});

  /// When the platform sensed it, in CLOCK_MONOTONIC milliseconds; null when it does not say.
  final double? sensedAtMs;

  String get type;
  Map<String, Object?> get fields;

  Map<String, Object?> toEvent(double at) => {
        'type': type,
        'at': at,
        ...fields,
        if (sensedAtMs != null) 'sensedAt': sensedAtMs,
      };

  /// Reads one payload of `VergerSense.kt`. Null for a name this version does not know, or a
  /// payload missing what its event cannot do without.
  static VergerReading? fromNative(String name, Map<Object?, Object?> payload) {
    double? number(String key) {
      final value = payload[key];
      return value is num && value.isFinite ? value.toDouble() : null;
    }

    bool? flag(String key) => payload[key] is bool ? payload[key] as bool : null;
    String? text(String key) => payload[key] is String ? payload[key] as String : null;
    final sensedAtMs = number('sensedAtMs');

    switch (name) {
      case 'onThermal':
        return ThermalReading(
          status: text('status'),
          headroom: number('headroom'),
          sensedAtMs: sensedAtMs,
        );
      case 'onMemoryTrim':
        final severity = text('severity');
        if (severity == null) return null;
        return MemoryTrimReading(severity: severity, sensedAtMs: sensedAtMs);
      case 'onPowerSaver':
        final saver = flag('saver');
        if (saver == null) return null;
        return PowerReading(saver: saver, sensedAtMs: sensedAtMs);
      case 'onThreadLoad':
        final processCores = number('processCores');
        final cores = payload['cores'];
        if (processCores == null || cores is! Map) return null;
        return ThreadLoadReading(
          processCores: processCores,
          cores: {
            for (final MapEntry(:key, :value) in cores.entries)
              if (key is String && value is num && value.isFinite) key: value.toDouble(),
          },
          topOtherName: text('topOtherName') ?? '',
          topOtherCores: number('topOtherCores') ?? 0,
          sensedAtMs: sensedAtMs,
        );
      case 'onMemory':
        final availableMb = number('availableMb');
        final thresholdMb = number('thresholdMb');
        final lowMemory = flag('lowMemory');
        if (availableMb == null || thresholdMb == null || lowMemory == null) return null;
        return MemoryReading(
          availableMb: availableMb,
          thresholdMb: thresholdMb,
          lowMemory: lowMemory,
          rssMb: number('rssMb'),
          sensedAtMs: sensedAtMs,
        );
      case 'onNetwork':
        return NetworkReading(
          transport: text('transport'),
          validated: flag('validated'),
          metered: flag('metered'),
          downKbps: number('downKbps'),
          dataSaver: text('dataSaver'),
          sensedAtMs: sensedAtMs,
        );
      case 'onBattery':
        return BatteryReading(
          levelPercent: number('levelPercent'),
          pluggedIn: flag('pluggedIn'),
          temperatureC: number('temperatureC'),
          sensedAtMs: sensedAtMs,
        );
      case 'onCpuHeadroom':
        return CpuHeadroomReading(percent: number('percent'), sensedAtMs: sensedAtMs);
      case 'onDataUsage':
        // A count that is not a finite number is an uncounted platform, as -1 is.
        return DataUsageReading(totalBytes: number('totalBytes') ?? -1, sensedAtMs: sensedAtMs);
      default:
        return null;
    }
  }
}

final class FrameReading extends VergerReading {
  const FrameReading({required this.window, required this.state});

  final FrameWindow window;
  final FrameState state;

  @override
  String get type => 'frame-window';

  @override
  Map<String, Object?> get fields {
    final stages = window.stages;
    return {
      'window': {
        'startMs': window.startMs,
        'endMs': window.endMs,
        'frames': window.frames,
        'averageMs': window.averageMs,
        'targetMs': window.targetMs,
        'worstMs': window.worstMs,
        'droppedRatio': window.droppedRatio,
        if (stages != null)
          'stages': {
            'uiMs': stages.uiMs,
            'renderMs': stages.renderMs,
            'gpuMs': stages.gpuMs,
            'delayMs': stages.delayMs,
          },
      },
    };
  }
}

final class ThermalReading extends VergerReading {
  const ThermalReading({required this.status, required this.headroom, super.sensedAtMs});

  final String? status;

  /// 0 is no throttling, 1 is severe throttling.
  final double? headroom;

  @override
  String get type => 'thermal';

  @override
  Map<String, Object?> get fields => {'status': status, 'headroom': headroom};
}

final class MemoryTrimReading extends VergerReading {
  const MemoryTrimReading({required this.severity, super.sensedAtMs});

  final String severity;

  @override
  String get type => 'memory-trim';

  @override
  Map<String, Object?> get fields => {'severity': severity};
}

final class PowerReading extends VergerReading {
  const PowerReading({required this.saver, super.sensedAtMs});

  final bool saver;

  @override
  String get type => 'power';

  @override
  Map<String, Object?> get fields => {'saver': saver};
}

final class ThreadLoadReading extends VergerReading {
  const ThreadLoadReading({
    required this.processCores,
    required this.cores,
    required this.topOtherName,
    required this.topOtherCores,
    super.sensedAtMs,
  });

  final double processCores;

  /// Cores in use per role; 1.0 is one core fully busy.
  final Map<String, double> cores;

  /// The busiest thread no role claims, so a new engine's thread names are found, not guessed.
  final String topOtherName;
  final double topOtherCores;

  @override
  String get type => 'thread-load';

  @override
  Map<String, Object?> get fields => {'cores': cores, 'processCores': processCores};
}

final class MemoryReading extends VergerReading {
  const MemoryReading({
    required this.availableMb,
    required this.thresholdMb,
    required this.lowMemory,
    required this.rssMb,
    super.sensedAtMs,
  });

  final double availableMb;
  final double thresholdMb;
  final bool lowMemory;
  final double? rssMb;

  @override
  String get type => 'memory-state';

  @override
  Map<String, Object?> get fields => {
        'availableMb': availableMb,
        'thresholdMb': thresholdMb,
        'lowMemory': lowMemory,
      };
}

final class NetworkReading extends VergerReading {
  const NetworkReading({
    required this.transport,
    required this.validated,
    required this.metered,
    required this.downKbps,
    required this.dataSaver,
    super.sensedAtMs,
  });

  final String? transport;
  final bool? validated;
  final bool? metered;
  final double? downKbps;
  final String? dataSaver;

  @override
  String get type => 'network';

  @override
  Map<String, Object?> get fields => {
        'transport': transport,
        'validated': validated,
        'metered': metered,
        'downKbps': downKbps,
        'dataSaver': dataSaver,
      };
}

final class BatteryReading extends VergerReading {
  const BatteryReading({
    required this.levelPercent,
    required this.pluggedIn,
    required this.temperatureC,
    super.sensedAtMs,
  });

  final double? levelPercent;
  final bool? pluggedIn;
  final double? temperatureC;

  @override
  String get type => 'battery';

  @override
  Map<String, Object?> get fields => {
        'levelPercent': levelPercent,
        'pluggedIn': pluggedIn,
        'temperatureC': temperatureC,
      };
}

final class CpuHeadroomReading extends VergerReading {
  const CpuHeadroomReading({required this.percent, super.sensedAtMs});

  final double? percent;

  @override
  String get type => 'cpu-headroom';

  @override
  Map<String, Object?> get fields => {'percent': percent};
}

final class DataUsageReading extends VergerReading {
  const DataUsageReading({required this.totalBytes, super.sensedAtMs});

  /// This app's bytes since boot; -1 where the platform does not count.
  final double totalBytes;

  @override
  String get type => 'data-usage';

  @override
  Map<String, Object?> get fields => {'totalBytes': totalBytes};
}
