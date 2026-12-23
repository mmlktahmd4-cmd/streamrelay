package com.streamrelay.tv.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.streamrelay.tv.Api
import com.streamrelay.tv.Channel
import com.streamrelay.tv.HomeCache
import com.streamrelay.tv.Match
import com.streamrelay.tv.MatchCache
import com.streamrelay.tv.MatchEvent
import com.streamrelay.tv.playableChannelFor
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive

/** صفحة المباراة: النتيجة، والأحداث بالدقيقة (المضيف يميناً والضيف يساراً)، وزر مشاهدة القناة الناقلة. تتحدّث وحدها. */
@Composable
fun MatchScreen(matchId: String, onBack: () -> Unit, onPlay: (Channel, List<Channel>) -> Unit) {
    var match by remember { mutableStateOf(MatchCache.today.firstOrNull { it.id == matchId }) }
    var loaded by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }

    LaunchedEffect(matchId) {
        while (isActive) {
            try {
                val m = Api.matchDetail(matchId)
                if (m != null) { match = m; error = "" } else if (match == null) error = "المباراة لم تعد في جدول اليوم"
            } catch (e: Exception) {
                if (match == null) error = e.message ?: "تعذّر تحميل المباراة"
            }
            loaded = true
            delay(if (match?.isFinished == true) 300_000 else 30_000)
        }
    }

    Column(Modifier.fillMaxSize().background(Bg).statusBarsPadding()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onBack) {
                Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "رجوع", tint = TextMain)
            }
            Text(match?.tour ?: "المباراة", color = TextMain, fontSize = 16.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }

        val m = match
        when {
            m == null && !loaded -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator(color = Teal) }
            m == null -> Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
                Text(error.ifBlank { "تعذّر تحميل المباراة" }, color = Danger, textAlign = TextAlign.Center)
            }
            else -> LazyColumn(
                Modifier.fillMaxSize(),
                contentPadding = PaddingValues(start = 14.dp, end = 14.dp, bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                item(key = "head") { MatchHeader(m, onPlay) }
                item(key = "title") {
                    Text("أحداث المباراة", color = TextDim, fontSize = 13.sp, fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 10.dp))
                }
                if (m.events.isEmpty()) {
                    item(key = "empty") {
                        Text(
                            if (m.status == "upcoming") "لم تبدأ المباراة بعد" else "لا أحداث مسجّلة حتى الآن",
                            color = TextDim, fontSize = 13.sp, textAlign = TextAlign.Center,
                            modifier = Modifier.fillMaxWidth().padding(vertical = 20.dp),
                        )
                    }
                } else {
                    items(m.events.asReversed(), key = { "${it.minute}-${it.type}-${it.side}-${it.text}" }) { EventRow(it) }
                }
            }
        }
    }
}

@Composable
private fun MatchHeader(m: Match, onPlay: (Channel, List<Channel>) -> Unit) {
    val channels = HomeCache.channels
    val channel = playableChannelFor(m, channels)
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(Surface1).padding(14.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        StatusPill(m)
        Spacer(Modifier.height(10.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            TeamCell(m.home, Modifier.weight(1f), 60.dp)
            ScoreOrTime(m, big = true)
            TeamCell(m.away, Modifier.weight(1f), 60.dp)
        }
        Spacer(Modifier.height(12.dp))
        if (channel != null) {
            Button(
                onClick = { onPlay(channel, channels.filter { !it.isVod && it.playable }) },
                colors = ButtonDefaults.buttonColors(containerColor = Teal),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Icon(Icons.Default.PlayArrow, contentDescription = null, tint = Color.White)
                Spacer(Modifier.width(6.dp))
                Text("شاهد على ${channel.name}", color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        } else {
            Text(
                if (m.channelName.isNotBlank()) "تنقلها ${m.channelName}، وهي غير متوفرة في قنواتك" else "القناة الناقلة غير معروفة",
                color = TextDim, fontSize = 12.sp, textAlign = TextAlign.Center,
            )
        }
    }
}

/** سطر حدث: الدقيقة في الوسط، وحدث المضيف يميناً وحدث الضيف يساراً (الواجهة RTL). */
@Composable
private fun EventRow(e: MatchEvent) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.weight(1f)) { if (e.side == "home") EventCell(e, Alignment.CenterEnd) }
        Box(
            Modifier.padding(horizontal = 8.dp).size(36.dp).clip(CircleShape).background(Surface2),
            contentAlignment = Alignment.Center,
        ) {
            Text("${e.minute}'", color = TextMain, fontSize = 12.sp, fontWeight = FontWeight.Bold)
        }
        Box(Modifier.weight(1f)) { if (e.side == "away") EventCell(e, Alignment.CenterStart) }
    }
}

@Composable
private fun EventCell(e: MatchEvent, align: Alignment) {
    val (label, color) = when (e.type) {
        "goal" -> "هدف" to Teal
        "yellow" -> "إنذار" to GoldYellow
        "red" -> "طرد" to LiveRed
        else -> "تبديل" to Color(0xFF60A5FA)
    }
    Box(Modifier.fillMaxWidth(), contentAlignment = align) {
        Column(
            Modifier.clip(RoundedCornerShape(10.dp)).background(Surface1).padding(horizontal = 10.dp, vertical = 6.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(width = if (e.type == "goal" || e.type == "sub") 8.dp else 7.dp, height = if (e.type == "goal" || e.type == "sub") 8.dp else 10.dp)
                    .clip(if (e.type == "goal" || e.type == "sub") CircleShape else RoundedCornerShape(2.dp)).background(color))
                Spacer(Modifier.width(6.dp))
                Text(label, color = color, fontSize = 11.sp, fontWeight = FontWeight.Bold)
            }
            if (e.type == "sub") {
                Text("دخول: ${e.text}", color = TextMain, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (e.out.isNotBlank()) Text("خروج: ${e.out}", color = TextDim, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            } else {
                Text(e.text, color = TextMain, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (e.assist.isNotBlank()) Text("صناعة: ${e.assist}", color = TextDim, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}
