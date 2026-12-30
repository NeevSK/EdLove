/// The thresholds sensing needs. The source is `DEFAULT_VERGER_CONFIG` in
/// `packages/verger-core/src/config.ts`; `golden_test.dart` fails if a value here differs.
class SenseConfig {
  const SenseConfig({
    this.windowMs = 500,
    this.minSamples = 4,
    this.stressRatio = 1.25,
    this.stressDroppedRatio = 0.1,
    this.comfortRatio = 0.8,
    this.comfortDroppedRatio = 0.02,
    this.jankFrameFactor = 6,
    this.headroomWarm = 0.85,
    this.saturationCores = 0.9,
    this.cpuHeadroomBusyPercent = 10,
  });

  final double windowMs;
  final int minSamples;
  final double stressRatio;
  final double stressDroppedRatio;
  final double comfortRatio;
  final double comfortDroppedRatio;
  final double jankFrameFactor;
  final double headroomWarm;
  final double saturationCores;
  final double cpuHeadroomBusyPercent;

  /// The keys `SenseConfig.parse` reads in `packages/verger-android`.
  Map<String, Object> toMap() => {
        'windowMs': windowMs,
        'minSamples': minSamples,
        'stressRatio': stressRatio,
        'stressDroppedRatio': stressDroppedRatio,
        'comfortRatio': comfortRatio,
        'comfortDroppedRatio': comfortDroppedRatio,
        'jankFrameFactor': jankFrameFactor,
        'headroomWarm': headroomWarm,
        'saturationCores': saturationCores,
        'cpuHeadroomBusyPercent': cpuHeadroomBusyPercent,
      };
}
