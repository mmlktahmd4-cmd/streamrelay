import { spawn, execFile } from 'child_process';
import { sourceIsFiniteVod, waitWhileSourceStarting } from '../utils/source-probe.js';

import { promisify } from 'util';

import fs from 'fs/promises';

import path from 'path';

import { config } from '../config/index.js';

import { query } from '../db/pool.js';

import * as channelService from './channel.service.js';

import { createChildLogger } from '../utils/logger.js';

import { checkProcessAlive, killProcessTree } from '../utils/process.js';
import {
  startBandwidthTracking,
  stopBandwidthTracking,
  handleFfmpegStderr,
} from './bandwidth.service.js';



const log = createChildLogger('stream-engine');

const execFileAsync = promisify(execFile);

// ── ترميز عتادي لسلّم ABR (VAAPI على معالج Intel الرسومي) ──
// قياس على سيرفر i3-5010U: سلّم 4 درجات برمجياً (libx264) ≈ 1.5 نواة لكل قناة، وعلى
// المعالج الرسومي ≈ 0.5 نواة — أي 3 أضعاف القنوات المتزامنة. يُفحص مرة واحدة: إن لم
// يوجد /dev/dri أو فشل ترميز تجريبي (لا تعريف/لا صلاحية) نرجع للبرمجي كما كان تماماً.
// STREAMRELAY_HWACCEL=off يعطّله يدوياً.
const VAAPI_DEVICE = '/dev/dri/renderD128';
let hwEncoderProbe = null;

/**
 * إعدادات الشعار داخل صورة البث + ملف الصورة على قرص الـworker (يُكتب مرة لكل نسخة شعار).
 * أي خطأ = لا شعار، والقناة تعمل كما كانت (لا نُسقط بثاً بسبب الشعار).
 */
async function prepareBurnOverlay() {
  try {
    const { getBurnOverlay, getOverlayLogo } = await import('./branding.service.js');
    const cfg = await getBurnOverlay();
    if (!cfg) return null;
    const file = path.join('/tmp', `sr-overlay-${cfg.version.replace(/[^0-9a-z]/gi, '')}.img`);
    try {
      await fs.access(file);
    } catch {
      const logo = await getOverlayLogo();
      if (!logo) return null;
      await fs.writeFile(`${file}.tmp`, logo.buffer);
      await fs.rename(`${file}.tmp`, file);
    }
    return { ...cfg, file };
  } catch (err) {
    log.warn({ err: err.message }, 'Stream overlay unavailable — channel starts without logo');
    return null;
  }
}

export function detectHwEncoder() {
  if (hwEncoderProbe) return hwEncoderProbe;
  hwEncoderProbe = (async () => {
    const pref = String(process.env.STREAMRELAY_HWACCEL || 'auto').trim().toLowerCase();
    if (['off', 'none', 'software', '0', 'false'].includes(pref)) return null;
    try {
      await fs.access(VAAPI_DEVICE);
    } catch {
      return null;
    }
    try {
      await execFileAsync(config.streaming.ffmpegPath || 'ffmpeg', [
        '-hide_banner', '-loglevel', 'error',
        '-vaapi_device', VAAPI_DEVICE,
        '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=25', '-t', '1',
        '-vf', 'format=nv12,hwupload', '-c:v', 'h264_vaapi', '-f', 'null', '-',
      ], { timeout: 20000 });
      log.info({ device: VAAPI_DEVICE }, 'ABR: VAAPI hardware encoding available');
      return 'vaapi';
    } catch (err) {
      log.warn({ err: String(err?.stderr || err?.message || err).slice(0, 300) }, 'ABR: VAAPI unavailable — using software x264');
      return null;
    }
  })();
  return hwEncoderProbe;
}



const activeProcesses = new Map();

/** Channels stopped manually — skip auto-restart on FFmpeg exit */

const manuallyStopped = new Set();

/** Prevent duplicate failure handling while startStream is waiting for HLS */

const startupInProgress = new Set();

const FFMPEG_FATAL_RE = /HTTP error 40[0134]|Invalid data found|Connection refused|Protocol not found|Error opening input|Server returned 40[0134]|Unable to open resource|No such file or directory/i;

const FFMPEG_SLOW_RE = /Connection timed out|timed out|Operation timed out|Network unreachable|Network is unreachable/i;



const STREAMING_STATUSES = new Set(['running', 'starting', 'restarting']);



function canAutoRestart(channel) {

  if (!channel?.auto_restart) return false;
  if (channel.on_demand) return false;

  const max = config.streaming.maxRestartAttempts;

  // max = 0 يعني محاولات بلا حد (للقنوات الموثوقة فقط — اضبط MAX_RESTART_ATTEMPTS=0 يدوياً).
  // الافتراضي 10: بعدها تتوقف القناة الفاشلة نهائياً بدل حلقة إعادة تشغيل لا نهائية
  // ترفع حمل السيرفر وتجمّد اللوحة (مثل روابط محظورة جغرافياً أو منتهية).
  if (max === 0) return true;

  return (channel.failure_count || 0) < max;

}



/** Windows FFmpeg exit codes are unsigned 32-bit; PostgreSQL integer is signed. */

function normalizeExitCode(code) {

  if (code == null) return null;

  const n = Number(code);

  if (!Number.isFinite(n)) return null;

  if (n > 2147483647) return n - 4294967296;

  if (n < -2147483648) return -2147483648;

  return Math.trunc(n);

}



export async function scheduleAutoStart(channelId, { delay = null } = {}) {
  const channel = await channelService.getChannelById(channelId);
  if (!channel?.is_active || !canAutoRestart(channel)) return;
  if (channel.on_demand) return;
  if (activeProcesses.has(channelId)) return;

  const { getQueue } = await import('./queue.service.js');
  const queue = getQueue();
  const jobId = `auto-start-${channelId}`;

  try {
    const existing = await queue.getJob(jobId);
    if (existing) {
      const state = await existing.getState();
      if (state === 'delayed' || state === 'waiting' || state === 'active') {
        return;
      }
      await existing.remove();
    }
  } catch { /* ignore */ }

  const delayMs = delay ?? config.streaming.restartCooldown;

  const { enqueueStreamJob } = await import('./queue.service.js');
  await enqueueStreamJob('start-channel', channelId, {
    delay: delayMs,
    jobId,
  });

  log.info({ channelId, delayMs }, 'Auto-start scheduled');
}

export async function scheduleAutoRestart(channelId) {
  const channel = await channelService.getChannelById(channelId);
  if (!canAutoRestart(channel)) return;

  if (channel?.status === 'stopped' || channel?.status === 'error') {
    await scheduleAutoStart(channelId);
    return;
  }

  const { getQueue } = await import('./queue.service.js');

  const queue = getQueue();

  const jobId = `auto-restart-${channelId}`;



  try {

    const existing = await queue.getJob(jobId);

    if (existing) {

      const state = await existing.getState();

      if (state === 'delayed' || state === 'waiting' || state === 'active') {

        return;

      }

      await existing.remove();

    }

  } catch { /* ignore */ }



  const { enqueueStreamJob } = await import('./queue.service.js');
  await enqueueStreamJob('restart-channel', channelId, {
    delay: config.streaming.restartCooldown,
    jobId,
  });



  log.info({ channelId, delayMs: config.streaming.restartCooldown }, 'Auto-restart scheduled');

}



// درجات الجودة القياسية لسلّم ABR. كل درجة مُترمَّزة بسقف بِترﻱت مناسب.
// ملاحظة مهمة: الفلتر scale=-2:min(H,ih) لا يكبّر المصدر أبداً — إذا كان المصدر
// أقل من H تبقى الدقّة كما هي (قناة 560 تبقى 560، لا تُرفع لـ720/1080).
const ABR_RUNGS = {
  1080: { height: 1080, profile: 'high',     vb: '5000k', mr: '5500k', bs: '8000k', ab: '128k' },
  720:  { height: 720,  profile: 'high',     vb: '2800k', mr: '3200k', bs: '5000k', ab: '128k' },
  480:  { height: 480,  profile: 'main',     vb: '1200k', mr: '1400k', bs: '2000k', ab: '128k' },
  360:  { height: 360,  profile: 'main',     vb: '800k',  mr: '900k',  bs: '1400k', ab: '96k'  },
  240:  { height: 240,  profile: 'baseline', vb: '300k',  mr: '350k',  bs: '600k',  ab: '64k'  },
  // درجة «الطوارئ» (مثل 144p في يوتيوب): ≈200 kbps إجمالاً — تعمل حتى على إشارة واي-فاي
  // ضعيفة جداً. تكلفتها على المعالج شبه معدومة، وهي ما يجعل البث يفتح عند الجميع.
  144:  { height: 144,  profile: 'baseline', vb: '150k',  mr: '180k',  bs: '300k',  ab: '48k'  },
};

// طول مقطع HLS لدرجات ABR (بالثواني). مقاطع قصيرة = أول صورة بعد كيلوبايتات قليلة
// (144p × 2ث ≈ 50KB بدل ~3MB سابقاً) وإقلاع أسرع لقنوات On Demand. الكيفريم يُثبَّت
// على نفس الفترة بـ force_key_frames فتخرج المقاطع بطول 2ث بالضبط مهما كان fps المصدر.
const ABR_SEGMENT_SEC = 2;
// عدد المقاطع في القائمة وعتبة الحذف: 60 × 2ث = نافذة دقيقتين (نفس نافذة الاسترجاع
// السابقة تقريباً) — لا يصطدم المشترك البطيء بمقطع محذوف.
const ABR_LIST_SIZE = 60;

// يبني سلّم الجودات حسب اختيار المدير لكل قناة. أعلى درجة أولاً.
// كل سلّم ينتهي بـ 240p ثم 144p حتى يجد أضعف جهاز درجة يستطيع سحبها.
// 'source'  → 720p + 480p + 240p + 144p.
// 'max_*'   → أعلى جودة بسقف محدّد (مُترمَّزة، بلا تكبير فوق المصدر) + درجات أدنى.
function buildAbrLadder(mode) {
  switch (mode) {
    // أعلى درجة مُرمَّزة H.264 (لا copy) — copy للمصدر قد يمرّر HEVC/MPEG-2 فلا تظهر الصورة في المتصفح
    case 'source':   return [ABR_RUNGS[720], ABR_RUNGS[480], ABR_RUNGS[240], ABR_RUNGS[144]];
    case 'max_1080': return [ABR_RUNGS[1080], ABR_RUNGS[480], ABR_RUNGS[240], ABR_RUNGS[144]];
    case 'max_720':  return [ABR_RUNGS[720], ABR_RUNGS[480], ABR_RUNGS[240], ABR_RUNGS[144]];
    // مناسب لمصادر SD (576p): 4 درجات بلا تكبير — 360 بين 480 و240 تجعل النزول/الصعود سلساً
    case 'max_480':  return [ABR_RUNGS[480], ABR_RUNGS[360], ABR_RUNGS[240], ABR_RUNGS[144]];
    case 'max_360':  return [ABR_RUNGS[360], ABR_RUNGS[240], ABR_RUNGS[144]];
    default:         return null;
  }
}

function buildFFmpegArgs(channel, sourceOverride = null, opts = {}) {

  const sourceUrl = String(sourceOverride || channel.source_url || '').trim();

  // البث متعدد الجودات (ABR) — يُختار لكل قناة على حدة (abr_mode)، ولا ينطبق إلا على
  // مخرجات HLS بدون ترميز يدوي. المشغّل ينزل تلقائياً للجودة الأقل عند ضعف النت بدل
  // التقطيع (مثل يوتيوب)، ولا يرفع الجودة فوق جودة المصدر أبداً (scale=-2:min(H,ih)).
  const abrMode = (opts.abrMode && opts.abrMode !== 'off') ? opts.abrMode : null;
  const ladder = (abrMode && channel.output_format === 'hls' && !channel.transcode_enabled)
    ? buildAbrLadder(abrMode)
    : null;
  const useAbr = Array.isArray(ladder) && ladder.length > 1;
  // ترميز عتادي فقط لسلّم ABR وفقط إن نجح فحص detectHwEncoder — وإلا المسار البرمجي كما هو
  const hwAbr = useAbr && opts.hw === 'vaapi';
  // شعار داخل صورة البث: بدل copy نفك الصورة، ندمج الشعار، ونرمّز على المعالج الرسومي بنفس
  // الدقة. فقط لقنوات HLS العادية (بلا سلّم جودات ولا ترميز يدوي) ومع وجود الرسومي — قياس
  // i3-5010U: ≈0.5–0.65 نواة لكل قناة تُشاهَد. بلا رسومي لا ندمج (libx264 يخنق هذا المعالج).
  const burn = (!useAbr && !channel.transcode_enabled && channel.output_format === 'hls'
    && opts.burn?.file && opts.hw === 'vaapi') ? opts.burn : null;

  const args = [

    '-hide_banner',

    '-loglevel', 'warning',

    '-stats_period', '1',

  ];

  if (hwAbr) {
    // خيار عام (قبل -i): جهاز VAAPI لـ hwupload/scale_vaapi/h264_vaapi
    args.push('-vaapi_device', VAAPI_DEVICE);
  }
  if (burn) {
    // جهاز رسومي مسمّى للفلاتر (hwupload) + فك ترميز عتادي للمصدر. بلا hwaccel_output_format
    // تنزل الإطارات للذاكرة العادية لدمج الشعار، ويرجع FFmpeg للفك البرمجي تلقائياً إن لم يدعم
    // الرسومي ترميز المصدر (MPEG-2/HEVC…) — فلا تتعطّل قناة بسبب ترميزها.
    args.push('-init_hw_device', `vaapi=va:${VAAPI_DEVICE}`, '-filter_hw_device', 'va', '-hwaccel', 'vaapi', '-hwaccel_device', 'va');
  }



  // كشف تلقائي: أي رابط فيه .m3u8 هو HLS فعلياً حتى لو صُنّف http عند الاستيراد.
  const sourceLower = sourceUrl.toLowerCase();
  const rawType = channel.source_type || 'hls';
  const inputType = sourceLower.includes('.m3u8') ? 'hls' : rawType;

  // بثّ مباشر يُعاد بثّه (live restream).
  const isLiveRelay = ['hls', 'http', 'm3u'].includes(inputType);

  // تصحيح مهم بناءً على دراسة طريقة عمل Xtream-UI للقنوات المباشرة:
  //   • Xtream لا يستخدم -re أبداً للبث المباشر — يستخدمه فقط لملفات الأفلام (VOD).
  //   • للبث المباشر يستخدم -c copy وتمرير MPEGTS كما هو (passthrough).
  // كنا أضفنا -re للبث المباشر سابقاً ظناً أنها تقنية Xtream، وهذا خطأ:
  // توثيق FFmpeg نفسه يحذّر من -re عندما يكون المصدر مباشراً (realtime source).
  // وهي السبب الكلاسيكي لعرض سلس ثم تقطيع/تكرار المشهد/تجمّد بعد دقيقة أو دقيقتين
  // (انحراف ساعة -re عن ساعة المصدر المباشر → نقص في المخزن المؤقت). لذلك أزلناها.
  //
  // ملاحظة: لا نستخدم reconnect_at_eof أبداً — يسبب حلقة إعادة اتصال لحظية (0s) لا
  // نهائية عند أي مصدر يُرجع EOF بسرعة فلا يخرج فيديو وتعلّق القناة. نكتفي بإعادة
  // الاتصال عند أخطاء الشبكة الحقيقية فقط، وعندها EOF النظيف يُنهي العملية فوراً
  // فتفشل القناة بسرعة وتُجرَّب القناة الاحتياطية إن وُجدت.
  if (isLiveRelay) {
    // تجاهل أخطاء الإشارة بدل توقّف/تعليق العملية (تقنية Xtream، تُطبّق قبل ‎-i)
    args.push('-err_detect', 'ignore_err');
    args.push(
      '-reconnect', '1',
      '-reconnect_streamed', '1',
      '-reconnect_on_network_error', '1',
      '-reconnect_on_http_error', '5xx,408,429',
      '-reconnect_delay_max', '5',
    );
  }



  if (['hls', 'http', 'm3u'].includes(inputType)) {

    args.push(
      '-protocol_whitelist', 'file,http,https,tcp,tls,crypto',
      '-user_agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      '-rw_timeout', '20000000',
      // متابعة إعادة التوجيه: روابط Xtream Codes (host:port/user/pass/id) كثيراً ما ترد 302
      // إلى ملف .ts أو .m3u8، ويجب أن يتبعها FFmpeg ويسمح بإعادة الطلبات.
      '-multiple_requests', '1',
    );

    // allowed_extensions خيار خاص بـ HLS demuxer فقط. كثير من روابط Xtream المصنّفة
    // m3u/hls هي فعلياً mpegts بلا امتداد، وعندها يختار FFmpeg مُفكّك mpegts فيرفض
    // الخيار بخطأ قاتل: "Option allowed_extensions not found". لذلك نطبّقه فقط عندما
    // يكون الرابط قائمة تشغيل .m3u8 حقيقية (حينها يُستخدم مُفكّك hls فعلاً).
    if (sourceLower.includes('.m3u8')) {
      args.push('-allowed_extensions', 'ALL');
    }

  } else if (inputType === 'rtmp') {

    args.push('-rw_timeout', '15000000');

  }



  args.push(
    '-thread_queue_size', '1024',
    '-analyzeduration', '10000000',
    '-probesize', '10000000',
  );

  // قائمة منتهية (VOD): بدون -re يُقرأ الملف بأقصى سرعة فينتهي خلال دقيقة تقريباً
  // ويخرج FFmpeg بالرمز 0، فتُعاد القناة فوراً. -re يبقيه بسرعة العرض، وstream_loop يكرره.
  if (opts.vod) {
    args.push('-re', '-stream_loop', '-1');
  }

  args.push('-i', sourceUrl);

  // صورة الشعار مدخلاً ثانياً مباشرة بعد المصدر — قبل خيارات المخرج التالية، وإلا لُصقت بها
  // (مثل -max_muxing_queue_size التي لا تصلح لمدخل). إطار واحد بالثانية يكرَّر: بلا تكلفة.
  if (burn) {
    args.push('-loop', '1', '-framerate', '1', '-i', burn.file);
  }

  args.push('-fflags', '+genpts+discardcorrupt');
  args.push('-max_muxing_queue_size', '2048');
  args.push('-avoid_negative_ts', 'make_zero');

  // live_start_index خيار خاص بـ HLS demuxer فقط. تطبيقه على بث mpegts مباشر
  // (وهو ما تعطيه كثير من روابط Xtream بدون امتداد) يربك الإدخال ويؤخر الإقلاع.
  if (inputType === 'hls' && !opts.vod) {
    args.push('-live_start_index', '-3');
  }



  const profile = typeof channel.transcode_profile === 'string'

    ? JSON.parse(channel.transcode_profile)

    : channel.transcode_profile || {};



  if (hwAbr) {

    // نفس السلّم على المعالج الرسومي: فك الترميز برمجي (يقبل أي ترميز مصدر: MPEG-2/HEVC…)
    // ثم رفع الإطار مرة واحدة وتقسيمه، وكل درجة تُحجَّم وتُرمَّز على الرسومي.
    // min(H,ih) لا يكبّر فوق المصدر، والنسبة (SAR/DAR) تبقى كما هي — مُختبَر على مصدر 576p.
    const splits = ladder.map((_, i) => `[s${i}]`).join('');
    const chains = ladder.map((rung, i) => `[s${i}]scale_vaapi=w=-2:h=min(${rung.height}\\,ih)[v${i}]`);
    args.push('-filter_complex', `[0:v:0]format=nv12,hwupload,split=${ladder.length}${splits};${chains.join(';')}`);

    ladder.forEach((_, i) => {
      args.push('-map', `[v${i}]`, '-map', '0:a:0');
    });

    ladder.forEach((rung, i) => {
      args.push(
        `-c:v:${i}`, 'h264_vaapi',
        // h264_vaapi لا يعرف baseline — constrained_baseline هو المكافئ المدعوم
        `-profile:v:${i}`, rung.profile === 'baseline' ? 'constrained_baseline' : rung.profile,
        `-b:v:${i}`, rung.vb, `-maxrate:v:${i}`, rung.mr, `-bufsize:v:${i}`, rung.bs,
        // كيفريم مفروض كل ABR_SEGMENT_SEC → مقاطع 2ث بالضبط (مُختبَر)
        `-g:v:${i}`, '250',
        `-force_key_frames:v:${i}`, `expr:gte(t,n_forced*${ABR_SEGMENT_SEC})`,
        `-c:a:${i}`, 'aac', `-b:a:${i}`, rung.ab, `-ac:a:${i}`, '2',
      );
      // الدرجات الصغيرة بسقف 25 إطاراً (مثل يوتيوب) — نصف عمل الرسومي لمصادر 50fps
      if (rung.height < 480) args.push(`-fpsmax:v:${i}`, '25');
    });

  } else if (useAbr) {

    // سلّم ABR ديناميكي حسب اختيار المدير. كل درجة = نسخة منفصلة من نفس المصدر.
    // الدرجة الأعلى قد تكون نسخة طبق الأصل (copy، بلا تكلفة CPU) في وضع 'source'،
    // أو مُترمَّزة بسقف محدّد في أوضاع 'max_*'. كل درجة مُترمَّزة تستخدم
    // scale=-2:min(H,ih) فلا تتجاوز جودة المصدر أبداً (لا تكبير).
    ladder.forEach(() => {
      args.push('-map', '0:v:0', '-map', '0:a:0');
    });

    ladder.forEach((rung, i) => {
      if (rung.copy) {
        args.push(`-c:v:${i}`, 'copy', `-c:a:${i}`, 'copy');
        return;
      }
      args.push(
        `-c:v:${i}`, 'libx264', `-preset:v:${i}`, 'veryfast', `-profile:v:${i}`, rung.profile,
        // الفاصلة داخل min() مهرَّبة (\\,) كي لا يفسّرها مُحلّل الفلاتر كفاصل بين فلترين
        `-filter:v:${i}`, `scale=-2:min(${rung.height}\\,ih)`,
        `-b:v:${i}`, rung.vb, `-maxrate:v:${i}`, rung.mr, `-bufsize:v:${i}`, rung.bs,
        // كيفريم مثبّت بالزمن كل ABR_SEGMENT_SEC ثانية (مستقل عن fps المصدر) — هذا ما
        // يضمن مقاطع HLS بطول 2ث بالضبط. سابقاً كان -g 120 (4.8ث عند 25fps) مع hls_time 6
        // فتخرج المقاطع 9.6ث لأن المقطع لا يُقصّ إلا عند أول كيفريم بعد المهلة.
        // ‎-g كبير = لا كيفريم إضافي بين النقاط المفروضة، و sc_threshold 0 يمنع كيفريم المشاهد.
        `-g:v:${i}`, '250', `-sc_threshold:v:${i}`, '0',
        `-force_key_frames:v:${i}`, `expr:gte(t,n_forced*${ABR_SEGMENT_SEC})`,
        `-c:a:${i}`, 'aac', `-b:a:${i}`, rung.ab, `-ac:a:${i}`, '2',
      );
    });

  } else if (channel.transcode_enabled) {

    args.push('-c:v', profile.video_codec || 'libx264');

    args.push('-c:a', profile.audio_codec || 'aac');

    if (profile.video_codec === 'libx264') {

      args.push('-preset', profile.preset || 'veryfast');

      args.push('-b:v', profile.video_bitrate || '2000k');

    }

  } else if (burn) {

    // الشعار داخل الصورة: عرضه نسبة من عرض الفيديو (scale2ref يقيس على المصدر نفسه فيصلح لأي
    // دقّة)، والوضوح عبر قناة الشفافية، والهامش 3% جانبياً و4%/6% عمودياً — نفس قواعد المشغّلات.
    const right = burn.position.endsWith('right');
    const top = burn.position.startsWith('top');
    const x = right ? 'main_w-overlay_w-main_w*0.03' : 'main_w*0.03';
    const y = top ? 'main_h*0.04' : 'main_h-overlay_h-main_h*0.06';
    const scale = (burn.size / 100).toFixed(3);
    const alpha = (burn.opacity / 100).toFixed(2);
    args.push(
      '-filter_complex',
      `[1:v][0:v:0]scale2ref=w=rw*${scale}:h=ow/a[lg][base];`
      + `[lg]format=rgba,colorchannelmixer=aa=${alpha}[lga];`
      + `[base][lga]overlay=x=${x}:y=${y}:shortest=1,format=nv12,hwupload[vout]`,
      '-map', '[vout]', '-map', '0:a:0?',
      // نفس الدقّة وبِتريت قريب من المصادر (~3.5Mbps) — لا تخفيض للجودة
      '-c:v', 'h264_vaapi', '-b:v', '3500k', '-maxrate', '5000k', '-bufsize', '7000k',
      // كيفريم كل 2ث: مقاطع HLS (6ث) تُقصّ في وقتها ويبدأ المشغّل بسرعة
      '-force_key_frames', 'expr:gte(t,n_forced*2)',
      '-c:a', 'copy',
    );

  } else {

    // ربط صريح للمسارات — يمنع مخرجات HLS صوت-only عند ترتيب غريب لمسارات المصدر
    args.push('-map', '0:v:0?', '-map', '0:a:0?');
    args.push('-c:v', 'copy', '-c:a', 'copy');

  }



  switch (channel.output_format) {

    case 'hls': {

      const hlsDir = path.join(config.streaming.hlsDir, channel.id);

      // بلا ABR (نسخة copy): مقاطع أطول للبث المُعاد (مثل Xtream الذي يستخدم 10ث) —
      // تقلّل تبديل المقاطع وتعطي المشغّل هامشاً أكبر. لا نستطيع التحكم بالكيفريم في
      // وضع copy فنُبقي 6ث كما كانت.
      // مع ABR: مقاطع قصيرة (ABR_SEGMENT_SEC) لأن الكيفريم مفروض كل 2ث — أول صورة تظهر
      // بعد تنزيل مقطع 144p صغير جداً بدل انتظار مقطع 720p بحجم ميغابايتات (سبب «الدوران»
      // الطويل عند أصحاب الإشارة الضعيفة بينما يوتيوب يفتح فوراً).
      const hlsTime = useAbr ? String(ABR_SEGMENT_SEC) : (isLiveRelay ? '6' : '4');

      // نُبقي عدداً أكبر من المقاطع في القائمة ونؤخّر حذفها — هذا يمنح المشترك البعيد
      // البطيء نافذة استرجاع أوسع فلا يصطدم بمقطع محذوف (404 = السبب الرئيسي للتقطيع
      // وإعادة التحميل عند البعيدين). التكلفة مساحة قرص فقط، لا حمل CPU.
      // بلا ABR: قائمة 12 مقطعاً + عتبة حذف 12 = الاحتفاظ بنحو 24 مقطعاً (~144ث).
      // مع ABR: 60 مقطعاً × 2ث = نفس النافذة الزمنية تقريباً.
      const listSize = useAbr ? String(ABR_LIST_SIZE) : '12';
      args.push(

        '-f', 'hls',

        '-hls_time', hlsTime,

        '-hls_list_size', listSize,

        '-hls_delete_threshold', listSize,

        '-hls_flags', 'delete_segments+omit_endlist+program_date_time+independent_segments+temp_file',

        '-hls_start_number_source', 'epoch',
      );

      if (useAbr) {
        // قائمة رئيسية باسم index.m3u8 (نقطة الدخول المعتادة) تشير إلى كل الدرجات.
        // المشغّل (hls.js) يقرأها ويختار الجودة تلقائياً حسب سرعة النت، أو يدوياً.
        const varStreamMap = ladder.map((_, i) => `v:${i},a:${i}`).join(' ');
        args.push(
          '-master_pl_name', 'index.m3u8',
          '-var_stream_map', varStreamMap,
          '-hls_segment_filename', path.join(hlsDir, 'v%v_seg_%03d.ts'),
          path.join(hlsDir, 'v%v.m3u8')
        );
      } else {
        args.push(
          '-hls_segment_filename', path.join(hlsDir, 'seg_%03d.ts'),
          path.join(hlsDir, 'index.m3u8')
        );
      }

      break;

    }

    case 'mpegts': {

      const tsPath = path.join(config.streaming.mpegtsDir, `${channel.slug}.ts`);

      args.push('-f', 'mpegts', tsPath);

      break;

    }

    case 'rtmp': {

      const rtmpUrl = channel.output_url || `${config.public.rtmpIngest}/${channel.slug}`;

      args.push('-f', 'flv', rtmpUrl);

      break;

    }

    case 'relay':

    default:

      args.push('-f', 'mpegts', 'pipe:1');

      break;

  }



  return args;

}



async function ensureOutputDir(channel) {

  if (channel.output_format === 'hls') {

    await fs.mkdir(path.join(config.streaming.hlsDir, channel.id), { recursive: true });

  }

  if (channel.output_format === 'mpegts') {

    await fs.mkdir(config.streaming.mpegtsDir, { recursive: true });

  }

}

export async function clearChannelMediaOutput(channel) {
  const { purgeLocalHlsCache } = await import('./hls-relay.service.js');
  await purgeLocalHlsCache(channel.id, channel.slug);
  if (channel.output_format === 'mpegts' && channel.slug) {
    try {
      await fs.rm(path.join(config.streaming.mpegtsDir, `${channel.slug}.ts`), { force: true });
    } catch { /* ignore */ }
  }
}

async function waitForHlsReady(channelId, procPid, timeoutMs) {
  if (timeoutMs <= 0) return true;

  const hlsDir = path.join(config.streaming.hlsDir, channelId);
  const manifest = path.join(hlsDir, 'index.m3u8');
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (!checkProcessAlive(procPid)) return false;

    try {
      const stat = await fs.stat(manifest);
      if (stat.size > 32) {
        const content = await fs.readFile(manifest, 'utf8');
        // قائمة وسائط عادية (تحوي مقاطع) أو قائمة رئيسية ABR (تحوي EXT-X-STREAM-INF)
        if (content.includes('#EXTM3U')
          && (/\.ts|\.m4s/.test(content) || content.includes('#EXT-X-STREAM-INF'))) {
          return true;
        }
      }
    } catch { /* not ready yet */ }

    // إقلاع أسرع: بمجرد ظهور أول مقطع فعلي على القرص نعتبر البث بدأ،
    // حتى لو لم يُحدّث FFmpeg الـmanifest بعد. يحل بطء/تعثّر إقلاع بعض القنوات.
    try {
      const files = await fs.readdir(hlsDir);
      if (files.some((n) => n.endsWith('.ts') || n.endsWith('.m4s'))) {
        return true;
      }
    } catch { /* dir not created yet */ }

    // فحص كل 250ms (بدل 500ms) لكشف الجاهزية أسرع
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  return false;
}



async function handleUnexpectedStop(channelId, message, channel) {

  await channelService.updateChannelStatus(channelId, 'error', {

    last_error: message,

    pid: null,

    failure_count: (channel?.failure_count || 0) + 1,

  });

  await channelService.logStreamEvent(channelId, 'error', message);

  if (canAutoRestart(channel)) {
    await scheduleAutoRestart(channelId);
  }

}



export async function startStream(channelId, options = {}) {

  const channel = await channelService.getChannelById(channelId);

  if (!channel) throw new Error('Channel not found');

  if (activeProcesses.has(channelId)) {

    log.warn({ channelId }, 'Stream already running');

    return { status: 'already_running', pid: activeProcesses.get(channelId).pid };

  }

  const { assertChannelAssignedToLocal, bindChannelToServer } = await import('./server.service.js');
  const localServer = await assertChannelAssignedToLocal(channel);

  if (activeProcesses.size >= localServer.max_streams) {

    throw new Error('Maximum concurrent streams reached on this node');

  }

  const purgeMedia = options.purgeMedia ?? (
    channel.output_format === 'hls'
      ? ['stopped', 'error', 'starting', 'restarting'].includes(channel.status)
      : (!channel.on_demand && ['stopped', 'error'].includes(channel.status))
  );

  if (purgeMedia) {
    await clearChannelMediaOutput(channel);
  }

  await ensureOutputDir(channel);

  await channelService.updateChannelStatus(channelId, 'starting');

  startupInProgress.add(channelId);

  let fatalError = null;
  let lastStderr = '';
  let eofLoopHits = 0;



  // وضع تعدّد الجودات لكل قناة: 'default' يرجع للإعداد العام (مفعّل = 'source').
  const { isAbrEnabled } = await import('./streaming-config.service.js');
  const rawMode = channel.abr_mode || 'default';
  let abrMode = rawMode;
  if (rawMode === 'default') {
    abrMode = (await isAbrEnabled()) ? 'source' : 'off';
  }

  const sourceForProbe = String(options.sourceOverride || channel.source_url || '').trim();
  // مصدر HLS من لوحة رئيسية قد يردّ 503 «جارٍ التشغيل» (قناة «عند الطلب» هناك) — ننتظره بدل أن يفشل FFmpeg
  if (sourceForProbe.toLowerCase().includes('.m3u8')) {
    const warm = await waitWhileSourceStarting(sourceForProbe, { timeoutMs: 45000 });
    if (warm.waitedMs > 0) {
      log.info({ channelId, waitedMs: warm.waitedMs, status: warm.status }, 'Waited for HLS source to finish starting');
    }
  }
  const vod = await sourceIsFiniteVod(sourceForProbe);
  const abrOn = !!(abrMode && abrMode !== 'off');
  let hw = abrOn ? await detectHwEncoder() : null;
  // شعار داخل صورة البث (من إعدادات اللوحة) — يحتاج المعالج الرسومي؛ بدونه تبقى القناة copy كما كانت
  let burn = abrOn ? null : await prepareBurnOverlay();
  if (burn) {
    hw = await detectHwEncoder();
    if (hw !== 'vaapi') {
      log.warn({ channelId }, 'Stream overlay needs VAAPI — channel stays copy without logo');
      burn = null;
    }
  }
  const args = buildFFmpegArgs(channel, options.sourceOverride || null, { abrMode, vod, hw, burn });

  log.info({ channelId, slug: channel.slug, abrMode, vod, hw: hw || 'software', burn: burn ? burn.position : 'off', args: args.join(' ') }, 'Starting FFmpeg');



  const proc = spawn(config.streaming.ffmpegPath, args, {

    detached: false,

    stdio: ['ignore', 'pipe', 'pipe'],

  });



  activeProcesses.set(channelId, proc);



  proc.stderr.on('data', (data) => {
    handleFfmpegStderr(channelId, data);
    const msg = data.toString();
    if (msg.trim()) {
      lastStderr = msg.trim().slice(0, 300);
      log.debug({ channelId, msg: msg.trim().slice(0, 200) }, 'FFmpeg stderr');
    }
    if (msg && FFMPEG_FATAL_RE.test(msg)) {
      fatalError = msg.trim().slice(0, 500);
    } else if (/error=End of file|Will reconnect at \d+ in 0 second/i.test(msg)) {
      // مصدر يُغلق فوراً (End of file) ويعيد المحاولة بلا توقّف = رابط غير صالح/منتهٍ.
      // نعتبره فادحاً بعد عدة محاولات حتى تفشل القناة بسرعة بدل التعليق حتى نهاية المهلة.
      eofLoopHits += 1;
      if (!fatalError && eofLoopHits >= 3) {
        fatalError = 'رابط المصدر يُغلق فوراً (End of file) — الرابط منتهٍ/غير صالح أو ليس بثاً مباشراً';
      }
    } else if (!fatalError && msg && FFMPEG_SLOW_RE.test(msg)) {
      fatalError = `رابط المصدر لا يستجيب: ${msg.trim().slice(0, 200)}`;
    }
  });



  proc.on('error', async (err) => {

    log.error({ channelId, err }, 'FFmpeg process error');

    activeProcesses.delete(channelId);

    if (startupInProgress.has(channelId)) return;

    const ch = await channelService.getChannelById(channelId);

    if (ch && !manuallyStopped.has(channelId) && canAutoRestart(ch)) {

      await handleUnexpectedStop(channelId, err.message, ch);

    } else {

      await channelService.updateChannelStatus(channelId, 'error', {

        last_error: err.message,

        pid: null,

      });

      await channelService.logStreamEvent(channelId, 'error', `Process error: ${err.message}`);

    }

  });



  proc.on('exit', async (code, signal) => {
    log.info({ channelId, code, signal }, 'FFmpeg exited');
    await stopBandwidthTracking(channelId);
    activeProcesses.delete(channelId);

    if (startupInProgress.has(channelId)) return;

    const wasManualStop = manuallyStopped.has(channelId);

    manuallyStopped.delete(channelId);



    const ch = await channelService.getChannelById(channelId);

    if (!ch) return;



    const wasStreaming = STREAMING_STATUSES.has(ch.status);

    const shouldRecover = !wasManualStop && wasStreaming && canAutoRestart(ch);



    if (shouldRecover) {

      await handleUnexpectedStop(

        channelId,

        `Process exited with code ${code}${signal ? ` signal ${signal}` : ''}`,

        ch

      );

    } else if (ch.on_demand && wasStreaming && !wasManualStop) {

      await channelService.updateChannelStatus(channelId, 'stopped', { pid: null, last_error: null });

      await channelService.logStreamEvent(channelId, 'warn', `On-demand stream ended (code ${code})`);

      setTimeout(() => {
        import('./on-demand.service.js').then(({ recoverOnDemandIfViewersActive }) => {
          recoverOnDemandIfViewersActive(channelId).catch(() => {});
        });
      }, 4000);

    } else if (wasManualStop || ch.status === 'stopped') {

      await channelService.updateChannelStatus(channelId, 'stopped', { pid: null });

    }



    try {

      await query(

        `UPDATE stream_sessions SET stopped_at = NOW(), exit_code = $1

         WHERE channel_id = $2 AND stopped_at IS NULL`,

        [normalizeExitCode(code), channelId]

      );

    } catch (err) {

      log.warn({ channelId, code, err: err.message }, 'Failed to record stream session exit code');

    }

  });



  try {

    // HLS: ينتهي الانتظار فور ظهور مقطع فعلي والعملية حية (FFmpeg يكتبه خلال ~0.3ث حين يرسل المزوّد دفعة)،
    // و startupMinWaitMs حدّ أقصى فقط — كان نوماً ثابتاً (٣ث افتراضياً) يُضاف لكل إقلاع «عند الطلب».
    // موت العملية مبكراً يكشفه الفحص التالي كما كان.
    // (ABR مستثنى: قائمته الرئيسية تُكتب قبل أي مقطع)
    if (channel.output_format === 'hls' && !abrOn) {
      await waitForHlsReady(channel.id, proc.pid, config.streaming.startupMinWaitMs);
    } else {
      await new Promise((resolve) => setTimeout(resolve, config.streaming.startupMinWaitMs));
    }



    if (fatalError || !checkProcessAlive(proc.pid)) {

      proc.removeAllListeners('exit');

      proc.removeAllListeners('error');

      if (checkProcessAlive(proc.pid)) killProcessTree(proc.pid);

      activeProcesses.delete(channelId);

      const earlyDetail = lastStderr ? ` (${lastStderr.slice(0, 150)})` : '';
      const msg = fatalError || `FFmpeg فشل في الإقلاع — تحقق من رابط المصدر${earlyDetail}`;

      if (!options.triedBackup) {
        const chBackup = await channelService.getChannelById(channelId);
        const backup = String(chBackup?.backup_source_url || '').trim();
        const primary = String(options.sourceOverride || chBackup?.source_url || '').trim();
        if (backup && backup !== primary) {
          log.info({ channelId }, 'Primary source failed — trying backup');
          return startStream(channelId, {
            ...options,
            triedBackup: true,
            sourceOverride: backup,
            purgeMedia: true,
          });
        }
      }

      const ch = await channelService.getChannelById(channelId);

      if (ch && canAutoRestart(ch)) {

        await handleUnexpectedStop(channelId, msg, ch);

      } else {

        const failStatus = ch?.on_demand ? 'stopped' : 'error';

        await channelService.updateChannelStatus(channelId, failStatus, {

          last_error: ch?.on_demand ? null : msg,

          pid: null,

        });

        await channelService.logStreamEvent(channelId, ch?.on_demand ? 'warn' : 'error', msg);

      }

      throw new Error(msg);

    }



    if (channel.output_format === 'hls') {

      const hlsReady = await waitForHlsReady(

        channel.id,

        proc.pid,

        config.streaming.hlsReadyTimeoutMs

      );

      if (fatalError || !hlsReady || !checkProcessAlive(proc.pid)) {

        proc.removeAllListeners('exit');

        proc.removeAllListeners('error');

        if (checkProcessAlive(proc.pid)) killProcessTree(proc.pid);

        activeProcesses.delete(channelId);

        const hlsDetail = lastStderr ? ` (${lastStderr.slice(0, 150)})` : '';
        const msg = fatalError

          || (checkProcessAlive(proc.pid)
            ? `HLS output not ready — رابط المصدر لا يعمل أو البث متوقف${hlsDetail}`
            : `FFmpeg توقف قبل إنتاج HLS${hlsDetail}`);

        if (!options.triedBackup) {
          const chBackup = await channelService.getChannelById(channelId);
          const backup = String(chBackup?.backup_source_url || '').trim();
          const primary = String(options.sourceOverride || chBackup?.source_url || '').trim();
          if (backup && backup !== primary) {
            log.info({ channelId }, 'Primary source failed — trying backup');
            return startStream(channelId, {
              ...options,
              triedBackup: true,
              sourceOverride: backup,
              purgeMedia: true,
            });
          }
        }

        const ch = await channelService.getChannelById(channelId);

        if (ch && canAutoRestart(ch)) {

          await handleUnexpectedStop(channelId, msg, ch);

        } else {

          const failStatus = ch?.on_demand ? 'stopped' : 'error';

          await channelService.updateChannelStatus(channelId, failStatus, {

            last_error: ch?.on_demand ? null : msg,

            pid: null,

          });

          await channelService.logStreamEvent(channelId, ch?.on_demand ? 'warn' : 'error', msg);

        }

        throw new Error(msg);

      }

    }



    await channelService.updateChannelStatus(channelId, 'running', {

      pid: proc.pid,

      last_started: new Date(),

      failure_count: 0,

      last_error: null,

    });

    await bindChannelToServer(channelId, localServer, channel.slug);

    await query(

      `INSERT INTO stream_sessions (channel_id, server_id, pid) VALUES ($1, $2, $3)`,

      [channelId, localServer.id, proc.pid]

    );



    await channelService.logStreamEvent(channelId, 'info', `Stream started PID=${proc.pid}`);

    startBandwidthTracking(channelId, proc.pid, channel.id, channel.name, channel.slug);

    return { status: 'running', pid: proc.pid };

  } finally {

    startupInProgress.delete(channelId);

  }

}



export async function stopStream(channelId, options = {}) {

  const { forDelete = false, manual = true } = options;



  if (manual && !forDelete) {

    manuallyStopped.add(channelId);

  }



  const { cancelChannelJobs } = await import('./queue.service.js');

  await cancelChannelJobs(channelId);



  const channelForStatus = await channelService.getChannelById(channelId);

  if (!channelForStatus) {

    manuallyStopped.delete(channelId);

    log.warn({ channelId }, 'Stop skipped: channel not found');

    return { status: 'stopped' };

  }

  await channelService.updateChannelStatus(channelId, 'stopped', {

    pid: null,

    last_stopped: new Date(),

  });



  // الإيقاف لغياب المشاهدين يحذف المخرجات أيضاً: لو بقيت index.m3u8 لخدمها nginx من القرص لأول مشاهد
  // (بث قديم مجمّد) ولم يصل طلبه للـAPI ليرد 503 ويشغّل القناة.
  const skipPurge = forDelete;

  const proc = activeProcesses.get(channelId);

  if (proc) {
    proc.removeAllListeners('exit');
    proc.removeAllListeners('error');
    killProcessTree(proc.pid);
    activeProcesses.delete(channelId);
    await stopBandwidthTracking(channelId);

    if (!skipPurge) {
      const channel = await channelService.getChannelById(channelId);
      if (channel) await clearChannelMediaOutput(channel);
    }

  } else {

    const channel = await channelService.getChannelById(channelId);

    if (channel?.pid && checkProcessAlive(channel.pid)) {

      killProcessTree(channel.pid);

    }

    if (channel && !skipPurge) {
      await clearChannelMediaOutput(channel);
    }

  }



  if (!forDelete) {

    await channelService.logStreamEvent(
      channelId,
      'info',
      options.reason === 'on_demand_idle' ? 'Stream stopped (on-demand idle)' : 'Stream stopped manually'
    );

    const { releaseChannelFromServer } = await import('./server.service.js');
    await releaseChannelFromServer(channelId);

  } else {

    manuallyStopped.delete(channelId);

  }



  return { status: 'stopped' };

}



/** تصفير قناة «عند الطلب» ماتت أو تجمّدت: تنتهي عمليتها وتُحذف مخرجاتها، فلا يُخدَم بث قديم مكرر */
export async function resetOnDemandStream(channelId, reason) {
  const channel = await channelService.getChannelById(channelId);
  if (!channel?.on_demand) return false;

  const proc = activeProcesses.get(channelId);
  if (proc) {
    proc.removeAllListeners('exit');
    proc.removeAllListeners('error');
    killProcessTree(proc.pid);
    activeProcesses.delete(channelId);
    await stopBandwidthTracking(channelId);
  }

  await channelService.updateChannelStatus(channelId, 'stopped', { pid: null, last_error: null });
  await clearChannelMediaOutput(channel);
  await channelService.logStreamEvent(channelId, 'warn', reason);
  return true;
}

export async function recoverStaleStream(channelId) {

  const channel = await channelService.getChannelById(channelId);

  if (!channel || channel.on_demand) return;

  const proc = activeProcesses.get(channelId);

  if (proc) {

    proc.removeAllListeners('exit');

    proc.removeAllListeners('error');

    killProcessTree(proc.pid);

    activeProcesses.delete(channelId);

    await stopBandwidthTracking(channelId);

  } else if (channel?.pid && checkProcessAlive(channel.pid)) {

    killProcessTree(channel.pid);

  }



  if (channel) {

    await channelService.updateChannelStatus(channelId, 'error', {

      pid: null,

      last_error: 'HLS output stale — restarting',

      failure_count: (channel.failure_count || 0) + 1,

    });

    await channelService.logStreamEvent(channelId, 'warn', 'HLS output stale — restarting stream');

    if (canAutoRestart(channel)) {

      await scheduleAutoRestart(channelId);

    }

  }

}



export async function restartStream(channelId) {

  const channel = await channelService.getChannelById(channelId);

  if (!channel) {

    log.warn({ channelId }, 'Restart skipped: channel not found');

    return { status: 'skipped', reason: 'channel_not_found' };

  }



  await channelService.updateChannelStatus(channelId, 'restarting');

  await stopStream(channelId, { manual: false });

  await new Promise((resolve) => setTimeout(resolve, 2000));



  try {

    const result = await startStream(channelId, { purgeMedia: false });

    const updated = await channelService.getChannelById(channelId);

    if (updated?.status === 'running') {

      await channelService.updateChannelStatus(channelId, 'running', {

        restart_count: (updated.restart_count || 0) + 1,

      });

    }

    return result;

  } catch (err) {

    log.warn({ channelId, err: err.message }, 'Restart attempt failed');

    await scheduleAutoRestart(channelId);

    return { status: 'error', error: err.message };

  }

}



export function getActiveStreams() {

  const streams = [];

  for (const [channelId, proc] of activeProcesses) {

    streams.push({

      channelId,

      pid: proc.pid,

      alive: checkProcessAlive(proc.pid),

    });

  }

  return streams;

}



export function getActiveCount() {

  return activeProcesses.size;

}



export function wasManuallyStopped(channelId) {

  return manuallyStopped.has(channelId);

}



export async function stopAllStreams() {

  const ids = [...activeProcesses.keys()];

  await Promise.all(ids.map((id) => stopStream(id)));

}


