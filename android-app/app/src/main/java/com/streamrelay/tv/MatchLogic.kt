package com.streamrelay.tv

import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/** القناة التي تُشغَّل عند الضغط على المباراة: قناتها في اللوحة إن كانت قابلة للتشغيل، وإلا null (تُفتح التفاصيل). */
fun playableChannelFor(match: Match, channels: List<Channel>): Channel? {
    if (match.channelId.isBlank()) return null
    return channels.firstOrNull { it.id == match.channelId && it.playable }
}

/** موعد المباراة بتوقيت الجهاز (HH:mm)، أو فارغ إن لم يكن صالحاً. */
fun kickoffLocal(iso: String, zone: ZoneId = ZoneId.systemDefault()): String = try {
    Instant.parse(iso).atZone(zone).format(DateTimeFormatter.ofPattern("HH:mm"))
} catch (_: Exception) {
    ""
}
