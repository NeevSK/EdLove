package expo.modules.verger

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class SenseConfigTest {
  private val complete = mapOf<String, Any>(
    "windowMs" to 500.0, "minSamples" to 4, "stressRatio" to 1.25, "stressDroppedRatio" to 0.1,
    "comfortRatio" to 0.8, "comfortDroppedRatio" to 0.02, "jankFrameFactor" to 6.0,
    "headroomWarm" to 0.85, "saturationCores" to 0.9, "cpuHeadroomBusyPercent" to 10.0,
  )

  @Test
  fun readsWholeNumbersAndDecimalsAlike() {
    val config = SenseConfig.parse(complete + ("sensors" to mapOf("frames" to false)))
    assertEquals(500.0, config.windowMs, 0.0)
    assertEquals(4, config.classification.minSamples)
    assertFalse(config.sensors.frames)
    assertTrue(config.sensors.network)
  }

  @Test
  fun refusesEveryMissingOrUnusableThreshold() {
    for (key in complete.keys) {
      val missing = assertThrows(IllegalArgumentException::class.java) { SenseConfig.parse(complete - key) }
      assertEquals("start: missing '$key'", missing.message)
      for (bad in listOf(Double.NaN, Double.POSITIVE_INFINITY, 0.0, -1.0)) {
        assertThrows(IllegalArgumentException::class.java) { SenseConfig.parse(complete + (key to bad)) }
      }
    }
  }
}
