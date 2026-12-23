package com.streamrelay.tv.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.streamrelay.tv.Api
import com.streamrelay.tv.Channel
import com.streamrelay.tv.Match
import com.streamrelay.tv.MatchTeam
import com.streamrelay.tv.kickoffLocal
import com.streamrelay.tv.playableChannelFor

val GoldYellow = Color(0xFFFBBF24)

/** شريط «مباريات اليوم» في رأس الرئيسية: الضغط يشغّل القناة الناقلة، و«التفاصيل» تفتح صفحة المباراة. */
@Composable
fun MatchesRow(
    matches: List<Match>,
    channels: List<Channel>,
    onOpen: (Match) -> Unit,
    onDetails: (Match) -> Unit,
) {
    Column(Modifier.fillMaxWidth()) {
        Row(
            Modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, top = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.width(4.dp).height(18.dp).clip(RoundedCornerShape(2.dp)).background(LiveRed))
            Spacer(Modifier.width(8.dp))
            Text("مباريات اليوم", color = TextMain, fontWeight = FontWeight.Bold, fontSize = 16.sp)
            Spacer(Modifier.width(6.dp))
            Text("${matches.size}", color = TextDim, fontSize = 12.sp)
            val live = matches.count { it.isLive }
            if (live > 0) {
                Spacer(Modifier.width(8.dp))
                Text(
                    if (live == 1) "مباراة جارية" else "جارية الآن: $live",
                    color = Color.White, fontSize = 10.sp, fontWeight = FontWeight.Bold,
                    modifier = Modifier.clip(RoundedCornerShape(6.dp)).background(LiveRed).padding(horizontal = 6.dp, vertical = 2.dp),
                )
            }
        }
        LazyRow(
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            items(matches, key = { it.id }) { m ->
                MatchCard(m, playableChannelFor(m, channels), onOpen = { onOpen(m) }, onDetails = { onDetails(m) })
            }
        }
    }
}

@Composable
private fun MatchCard(m: Match, channel: Channel?, onOpen: () -> Unit, onDetails: () -> Unit) {
    Column(
        Modifier
            .width(268.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(Surface1)
            .border(1.dp, if (m.isLive) LiveRed else Surface2, RoundedCornerShape(14.dp))
            .clickable(onClick = onOpen)
            .padding(horizontal = 12.dp, vertical = 10.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(m.tour, color = TextDim, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            StatusPill(m)
        }
        Spacer(Modifier.height(8.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            TeamCell(m.home, Modifier.weight(1f), 36.dp)
            ScoreOrTime(m, big = false)
            TeamCell(m.away, Modifier.weight(1f), 36.dp)
        }
        Spacer(Modifier.height(8.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (channel != null) {
                Box(Modifier.size(20.dp).clip(CircleShape).background(Teal), contentAlignment = Alignment.Center) {
                    Icon(Icons.Default.PlayArrow, contentDescription = null, tint = Color.White, modifier = Modifier.size(14.dp))
                }
                Spacer(Modifier.width(6.dp))
                Text(channel.name, color = Teal, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            } else {
                Text(
                    if (m.channelName.isNotBlank()) "${m.channelName} (غير متوفرة)" else "القناة غير معروفة",
                    color = TextDim, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f),
                )
            }
            Text(
                "التفاصيل", color = TextMain, fontSize = 12.sp,
                modifier = Modifier.clip(RoundedCornerShape(8.dp)).background(Surface2).clickable(onClick = onDetails)
                    .padding(horizontal = 10.dp, vertical = 5.dp),
            )
        }
    }
}

@Composable
fun StatusPill(m: Match) {
    val (text, bg) = when {
        m.isLive -> (m.statusText.ifBlank { "مباشر" }) to LiveRed
        m.isFinished -> "انتهت" to Surface2
        else -> (m.statusText.ifBlank { "لم تبدأ" }) to Surface2
    }
    Text(
        text, color = Color.White, fontSize = 10.sp, fontWeight = FontWeight.Bold, maxLines = 1,
        modifier = Modifier.clip(RoundedCornerShape(6.dp)).background(bg).padding(horizontal = 6.dp, vertical = 2.dp),
    )
}

@Composable
fun TeamCell(team: MatchTeam, modifier: Modifier, logoSize: Dp) {
    Column(modifier, horizontalAlignment = Alignment.CenterHorizontally) {
        val img = Api.imageUrl(team.logo)
        Box(Modifier.size(logoSize).clip(CircleShape).background(Color(0xFF0E1526)), contentAlignment = Alignment.Center) {
            if (img != null) {
                AsyncImage(model = img, contentDescription = team.name, contentScale = ContentScale.Fit, modifier = Modifier.size(logoSize - 6.dp))
            } else {
                Text(team.name.take(1), color = Teal, fontWeight = FontWeight.Bold)
            }
        }
        Spacer(Modifier.height(4.dp))
        Text(team.name, color = TextMain, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
    }
}

/** النتيجة (المضيف يميناً كما في المصدر) أو موعد البدء بتوقيت الجهاز */
@Composable
fun ScoreOrTime(m: Match, big: Boolean) {
    val size = if (big) 34.sp else 20.sp
    Box(Modifier.padding(horizontal = 8.dp), contentAlignment = Alignment.Center) {
        if (m.home.score != null && m.away.score != null) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("${m.home.score}", color = TextMain, fontSize = size, fontWeight = FontWeight.Bold)
                Text(" - ", color = TextDim, fontSize = size)
                Text("${m.away.score}", color = TextMain, fontSize = size, fontWeight = FontWeight.Bold)
            }
        } else {
            Text(kickoffLocal(m.kickoff).ifBlank { "--:--" }, color = GoldYellow, fontSize = if (big) 26.sp else 17.sp, fontWeight = FontWeight.Bold)
        }
    }
}
