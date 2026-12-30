package expo.modules.verger

/** Settings sent at start by the host's language; every threshold has one source, the TS config. */
data class SenseConfig(
  val windowMs: Double,
  val classification: FrameClassification,
  val headroomWarm: Double,
  /** Thread load verger calls saturated; crossing it is always reported. */
  val saturationCores: Double,
  /** CPU headroom verger calls a busy system (R11); crossing it is always reported. */
  val cpuHeadroomBusyPercent: Double,
  /** Which sensors run; [VergerSense.setSensors] changes it while running. */
  val sensors: Sensors = Sensors.ALL,
) {
  companion object {
    /** Reads what a binding (Expo or Flutter) received; throws on a missing or unusable value. */
    @JvmStatic
    fun parse(options: Map<*, *>): SenseConfig {
      fun number(key: String): Double {
        val value = (options[key] as? Number)?.toDouble() ?: throw IllegalArgumentException("start: missing '$key'")
        require(value.isFinite() && value > 0) { "start: '$key' must be finite and positive" }
        return value
      }
      return SenseConfig(
        windowMs = number("windowMs"),
        classification = FrameClassification(
          minSamples = number("minSamples").toInt(),
          stressRatio = number("stressRatio"),
          stressDroppedRatio = number("stressDroppedRatio"),
          comfortRatio = number("comfortRatio"),
          comfortDroppedRatio = number("comfortDroppedRatio"),
          jankFrameFactor = number("jankFrameFactor"),
        ),
        headroomWarm = number("headroomWarm"),
        saturationCores = number("saturationCores"),
        cpuHeadroomBusyPercent = number("cpuHeadroomBusyPercent"),
        sensors = Sensors.parse(options["sensors"] as? Map<*, *>),
      )
    }
  }
}
