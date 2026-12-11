package com.streamrelay.tv.player

import android.content.pm.ActivityInfo

/**
 * المكان الوحيد في التطبيق الذي يغيّر اتجاه الشاشة.
 *
 * سبب «التقليب بلا توقف» في 2.1–2.3: أربعة مصادر تطلب اتجاهاً وتتغذّى من بعضها — زر ملء
 * الشاشة في Media3 (يُستدعى مستمعه عند كل إعادة رسم لا عند الضغط فقط)، ومستمع الحساس
 * الذي يفكّ القفل وحده، وأزرار الرجوع، وإعادة الرسم بعد كل قلبة. كل إصلاح سابق سدّ واحداً.
 *
 * القواعد الآن:
 *  ١) لا يُطلب اتجاه إلا من ضغطة حقيقية للمستخدم ([request]) — لا حساس ولا مزامنة ولا Media3.
 *  ٢) بين طلبين MIN_GAP_MS على الأقل، وطلب نفس الاتجاه مرتين يُتجاهل.
 *  ٣) قاطع دائرة: إن تغيّر الاتجاه MAX_FLIPS مرات خلال WINDOW_MS لأي سبب (حتى سبب لا نعرفه)
 *     يُقفل على الاتجاه الحالي فوراً ويتوقف كل شيء، ويُبلَّغ السيرفر بآخر الأحداث لمعرفة المصدر.
 *  ٤) عند مغادرة المشغّل يعود الاتجاه كما كان قبل فتحه — فقط إن كنا غيّرناه.
 *
 * بلا أي اعتماد على Android سوى ثوابت الاتجاه (أرقام تُضمَّن وقت الترجمة) — فيُختبر على JVM.
 */
class OrientationGuard(
    private val original: Int,
    private val apply: (Int) -> Unit,
    private val now: () -> Long,
    private val onTrip: (List<String>) -> Unit = {},
) {
    private val configTimes = ArrayDeque<Long>()
    private val events = ArrayDeque<String>()
    private var lastRequestAt = Long.MIN_VALUE / 2
    private var lastRequested: Int? = null
    private var tripAt = Long.MIN_VALUE / 2

    /** true بعد أن قطع القاطع الحلقة — يبقى الاتجاه مقفلاً حتى ضغطة المستخدم التالية */
    var tripped = false
        private set

    /** طلب اتجاه من ضغطة مستخدم. يعيد true إن طُبّق فعلاً. */
    fun request(orientation: Int, reason: String): Boolean {
        val t = now()
        // بعد القطع: هدوء تام TRIP_COOLDOWN_MS — حتى لو طلب مصدرٌ مجهول العكس فوراً لا تعود الحلقة
        if (tripped && t - tripAt < TRIP_COOLDOWN_MS) { note(t, "cooldown:$reason"); return false }
        if (orientation == lastRequested) { note(t, "same:$reason"); return false }
        if (t - lastRequestAt < MIN_GAP_MS) { note(t, "too-fast:$reason"); return false }
        lastRequestAt = t
        lastRequested = orientation
        tripped = false
        // لا نصفّر عدّاد القلبات هنا أبداً: في الحلقة الحقيقية الطلبات نفسها هي التي تدور، فتصفيره
        // عند كل طلب كان يمنع القاطع من العمل (كشفه اختبار feedbackLoopIsStopped قبل النشر).
        note(t, "request:$orientation:$reason")
        apply(orientation)
        return true
    }

    /** يُستدعى عند كل تغيّر فعلي للاتجاه (من إعادة الرسم) — لا يطلب شيئاً، يعدّ فقط. */
    fun onConfiguration(landscape: Boolean) {
        val t = now()
        note(t, if (landscape) "config:land" else "config:port")
        configTimes.addLast(t)
        while (configTimes.isNotEmpty() && t - configTimes.first() > WINDOW_MS) configTimes.removeFirst()
        if (!tripped && configTimes.size >= MAX_FLIPS) {
            tripped = true
            tripAt = t
            lastRequested = ActivityInfo.SCREEN_ORIENTATION_LOCKED
            lastRequestAt = t
            note(t, "TRIP:${configTimes.size}-flips-in-${WINDOW_MS}ms")
            apply(ActivityInfo.SCREEN_ORIENTATION_LOCKED)
            onTrip(events.toList())
        }
    }

    /** عند مغادرة المشغّل: نعيد الاتجاه الأصلي فقط إن كنا غيّرناه */
    fun release() {
        if (lastRequested != null) apply(original)
        lastRequested = null
    }

    private fun note(t: Long, e: String) {
        events.addLast("$t $e")
        while (events.size > MAX_EVENTS) events.removeFirst()
    }

    companion object {
        const val MIN_GAP_MS = 700L
        const val WINDOW_MS = 3000L
        const val MAX_FLIPS = 4
        const val TRIP_COOLDOWN_MS = 4000L
        private const val MAX_EVENTS = 30
    }
}
