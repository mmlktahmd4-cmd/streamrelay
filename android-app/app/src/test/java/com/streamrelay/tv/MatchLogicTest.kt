package com.streamrelay.tv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.ZoneId

class MatchLogicTest {
    private fun ch(id: String, status: String = "running", onDemand: Boolean = false) =
        Channel(id, "c$id", id, "", "", "", status, onDemand, "live", "", 0)

    private fun match(channelId: String) = Match(
        id = "1", tour = "", tourLogo = "",
        home = MatchTeam("أ", "", null), away = MatchTeam("ب", "", null),
        status = "upcoming", statusText = "", kickoff = "2026-12-23T16:00:00Z",
        channelName = "beIN SPORTS 1", channelId = channelId,
    )

    @Test fun tapPlaysLinkedRunningChannel() {
        assertEquals("b1", playableChannelFor(match("b1"), listOf(ch("b2"), ch("b1")))?.id)
    }

    @Test fun onDemandStoppedChannelIsStillPlayable() {
        assertEquals("b1", playableChannelFor(match("b1"), listOf(ch("b1", status = "stopped", onDemand = true)))?.id)
    }

    @Test fun noChannelOrStoppedChannelOpensDetails() {
        assertNull(playableChannelFor(match(""), listOf(ch("b1"))))
        assertNull(playableChannelFor(match("b1"), listOf(ch("b1", status = "stopped"))))
        assertNull(playableChannelFor(match("gone"), listOf(ch("b1"))))
    }

    @Test fun kickoffShownInDeviceZone() {
        assertEquals("19:00", kickoffLocal("2026-12-23T16:00:00.000Z", ZoneId.of("Asia/Damascus")))
        assertEquals("18:00", kickoffLocal("2026-12-23T16:00:00.000Z", ZoneId.of("Africa/Cairo")))
        assertEquals("", kickoffLocal("bad"))
    }
}
