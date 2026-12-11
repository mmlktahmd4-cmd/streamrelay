package com.streamrelay.tv

import android.content.pm.ActivityInfo
import com.streamrelay.tv.player.OrientationGuard
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class OrientationGuardTest {
    private var clock = 0L
    private val applied = mutableListOf<Int>()
    private var trips = 0
    private fun guard() = OrientationGuard(
        original = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED,
        apply = { applied += it },
        now = { clock },
        onTrip = { trips++ },
    )

    @Test fun pressApplies_sameIgnored_tooFastIgnored() {
        val g = guard()
        assertTrue(g.request(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE, "full"))
        assertFalse(g.request(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE, "full-again"))
        clock += 100
        assertFalse(g.request(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT, "too-fast"))
        clock += 1000
        assertTrue(g.request(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT, "exit"))
        assertEquals(listOf(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE, ActivityInfo.SCREEN_ORIENTATION_PORTRAIT), applied)
    }

    @Test fun normalRotationsDoNotTrip() {
        val g = guard()
        repeat(6) { i -> clock += 2000; g.onConfiguration(i % 2 == 0) }   // قلبة كل ثانيتين
        assertFalse(g.tripped)
        assertTrue(applied.isEmpty())   // الحساس وحده لا يطلب أي اتجاه
    }

    @Test fun rapidFlipsTripOnceAndLock() {
        val g = guard()
        repeat(10) { i -> clock += 150; g.onConfiguration(i % 2 == 0) }
        assertTrue(g.tripped)
        assertEquals(1, trips)
        assertEquals(listOf(ActivityInfo.SCREEN_ORIENTATION_LOCKED), applied)  // قفل واحد ثم سكون
    }

    /** الحلقة الحقيقية: كل طلب يقلب الشاشة، وكل قلبة يطلب مصدرٌ ما عكسها فوراً */
    @Test fun feedbackLoopIsStopped() {
        var g: OrientationGuard? = null
        var land = false
        var calls = 0
        g = OrientationGuard(
            original = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED,
            apply = loop@{ o ->
                calls++
                if (calls > 50) throw AssertionError("الحلقة لم تتوقف")
                if (o == ActivityInfo.SCREEN_ORIENTATION_LOCKED) return@loop
                land = o == ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                clock += 120
                g!!.onConfiguration(land)
                clock += 800
                // مصدر خارجي يطلب العكس فور كل قلبة (ما كان يحدث مع زر Media3)
                g!!.request(if (land) ActivityInfo.SCREEN_ORIENTATION_PORTRAIT else ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE, "loop")
            },
            now = { clock },
            onTrip = { trips++ },
        )
        g.request(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE, "start")
        assertTrue(g.tripped)
        assertEquals(1, trips)
        assertTrue("طلبات قليلة قبل القطع: $calls", calls <= 6)
    }

    @Test fun releaseRestoresOnlyIfChanged() {
        val g1 = guard(); g1.release()
        assertTrue(applied.isEmpty())
        val g2 = guard(); g2.request(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE, "full"); g2.release()
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED, applied.last())
    }

    @Test fun pressAfterTripUnlocks() {
        val g = guard()
        repeat(5) { i -> clock += 100; g.onConfiguration(i % 2 == 0) }
        assertTrue(g.tripped)
        clock += 1000
        assertFalse("طلب أثناء الهدوء يُتجاهل", g.request(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT, "too-soon"))
        clock += OrientationGuard.TRIP_COOLDOWN_MS
        assertTrue(g.request(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT, "user"))
        assertFalse(g.tripped)
    }
}
