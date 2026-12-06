/* StreamRelay — تطبيق شاشات سامسونج (Tizen). عميل للوحة البث مثل تطبيق الأندرويد:
 * دخول بحساب مشاهد → الأقسام والقنوات → رابط تشغيل كل قناة من اللوحة (تُقلع قناة «عند الطلب»
 * ثم يبدأ العرض) → نبضات حضور ومشاهدة حتى لا تتوقف القناة أثناء العرض.
 * الواجهة نفسها لمشغّل شاشة LG: عمودان (الأقسام يميناً والقنوات)، أرقام، CH±، الأصفر لنسبة العرض.
 * مكتوب بـ ES5 حتى يعمل على شاشات Tizen القديمة أيضاً.
 */
(function () {
  'use strict';

  var CFG = window.SR_CONFIG || {};
  var API = String(CFG.server || 'http://10.33.10.1').replace(/\/+$/, '') + '/api';
  var KEY = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, OK: 13, BACK: 10009, BACK_PC: 8, ESC: 27,
    CH_UP: 427, CH_DOWN: 428, PG_UP: 33, PG_DOWN: 34, RED: 403, GREEN: 404, YELLOW: 405, BLUE: 406, INFO: 457 };
  // الافتراضي ملء الشاشة (تمديد): قنوات SD بدقة 720×576 بكسلاتها مستطيلة (SAR 64:45 = 16:9)
  // ومتصفح Tizen يعرضها بنسبتها الخام 5:4 فيظهر فراغ على الجنبين — التمديد يعيدها 16:9 بلا قص.
  var FITS = [
    { cls: 'fit-fill', name: 'ملء الشاشة' },
    { cls: '', name: 'الحجم الأصلي' },
    { cls: 'fit-cover', name: 'تكبير' }
  ];
  var STALL_MS = 20000;
  var MAX_RETRIES = 8;
  var CACHE_KEY = 'sr_list_v1';

  var $ = function (id) { return document.getElementById(id); };
  var video = $('v'), list = $('list'), track = $('track'), items = $('items');

  var store = {
    get: function (k, d) { try { var v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem(k, String(v)); return true; } catch (e) { return false; } }
  };

  // ── مفاتيح ريموت سامسونج: الأرقام والألوان وCH± لا تصل للتطبيق إلا بعد تسجيلها ──
  (function registerKeys() {
    try {
      var names = ['ChannelUp', 'ChannelDown', 'ColorF0Red', 'ColorF1Green', 'ColorF2Yellow', 'ColorF3Blue', 'Info',
        '0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
      for (var i = 0; i < names.length; i++) {
        try { window.tizen.tvinputdevice.registerKey(names[i]); } catch (e) {}
      }
    } catch (e) {}
  })();
  function exitApp() {
    try { window.tizen.application.getCurrentApplication().exit(); } catch (e) { try { window.close(); } catch (e2) {} }
  }

  // ── الاتصال باللوحة ──
  var token = store.get('tok', '');
  function rawReq(method, path, body, timeoutMs, cb) {
    var x = new XMLHttpRequest(), done = false;
    var t = setTimeout(function () { if (!done) { done = true; try { x.abort(); } catch (e) {} cb({ code: 0, msg: 'timeout' }); } }, timeoutMs || 20000);
    x.open(method, API + path);
    x.setRequestHeader('Content-Type', 'application/json');
    if (token) x.setRequestHeader('Authorization', 'Bearer ' + token);
    x.onload = function () {
      if (done) return; done = true; clearTimeout(t);
      var j = null; try { j = JSON.parse(x.responseText); } catch (e) {}
      if (x.status >= 200 && x.status < 300) cb(null, j);
      else cb({ code: x.status, msg: (j && (j.error || j.message)) || ('HTTP ' + x.status) });
    };
    x.onerror = function () { if (!done) { done = true; clearTimeout(t); cb({ code: 0, msg: 'network' }); } };
    x.send(body ? JSON.stringify(body) : null);
  }
  var loggingIn = false, loginWaiters = [];
  function login(cb) {
    loginWaiters.push(cb);
    if (loggingIn) return;
    loggingIn = true;
    token = '';
    rawReq('POST', '/auth/login', { username: CFG.username, password: CFG.password }, 20000, function (err, j) {
      loggingIn = false;
      if (!err && j && j.access_token) { token = j.access_token; store.set('tok', token); }
      var ws = loginWaiters; loginWaiters = [];
      for (var i = 0; i < ws.length; i++) ws[i](err || (token ? null : { code: 0, msg: 'no token' }));
    });
  }
  // طلب بمصادقة: عند 401 (انتهى الرمز) ندخل من جديد ونعيد الطلب مرة واحدة
  function api(method, path, body, timeoutMs, cb) {
    function go(retried) {
      rawReq(method, path, body, timeoutMs, function (err, j) {
        if (err && err.code === 401 && !retried) {
          login(function (e2) { if (e2) cb(e2); else go(true); });
          return;
        }
        cb(err, j);
      });
    }
    if (!token) login(function (e) { if (e) cb(e); else go(true); });
    else go(false);
  }

  // ── البيانات ──
  // cats: [{id, name, count}] ، channels: [{id, name, cat, onDemand, vod}] مرتّبة حسب الأقسام
  var cats = [], channels = [], catStart = {};
  var current = 0, focus = 0, viewCat = 0;

  function byOrder(a, b) {
    var sa = a.sort_order || 0, sb = b.sort_order || 0;
    if (sa !== sb) return sa - sb;
    return String(a.name).localeCompare(String(b.name), 'ar');
  }
  // أقسام اللوحة بترتيبها (غير الفارغة فقط) + «قنوات أخرى» لما بلا قسم + «أفلام» لملفات الفيديو
  function setData(rawCats, rawChannels) {
    var groups = {}, order = [];
    rawCats.sort(byOrder);
    for (var i = 0; i < rawCats.length; i++) { groups[rawCats[i].id] = []; order.push({ id: rawCats[i].id, name: rawCats[i].name }); }
    var others = [], vods = [];
    for (var j = 0; j < rawChannels.length; j++) {
      var c = rawChannels[j];
      if (c.is_public === false || c.is_active === false) continue;
      var vod = (c.content_type || 'live') === 'vod';
      var item = { id: c.id, name: c.name, onDemand: !!c.on_demand, vod: vod, status: c.status, sort_order: c.sort_order };
      if (vod) vods.push(item);
      else if (c.category_id && groups[c.category_id]) groups[c.category_id].push(item);
      else others.push(item);
    }
    var nc = [], nch = [], starts = {};
    function add(id, name, arr) {
      if (!arr.length) return;
      arr.sort(byOrder);
      starts[id] = nch.length;
      nc.push({ id: id, name: name, count: arr.length });
      for (var k = 0; k < arr.length; k++) { arr[k].cat = nc.length - 1; nch.push(arr[k]); }
    }
    for (var o = 0; o < order.length; o++) add(order[o].id, order[o].name, groups[order[o].id]);
    add('__other', nc.length ? 'قنوات أخرى' : 'كل القنوات', others);
    add('__vod', 'أفلام وفيديو', vods);

    var playingId = channels[current] && channels[current].id;
    cats = nc; channels = nch; catStart = starts;
    current = 0;
    if (playingId) for (var m = 0; m < channels.length; m++) if (channels[m].id === playingId) { current = m; break; }
    focus = current; viewCat = channels.length ? channels[current].cat : 0;
  }

  // ── الحالة الدائمة ──
  var fit = parseInt(store.get('fit_v2', '0'), 10); if (!(fit >= 0 && fit <= 2)) fit = 0;
  var attempt = 0, stallTimer = null, bannerTimer = null, digitTimer = null, toastTimer = null, digits = '';
  var lastBack = 0, loadSeq = 0;

  // ── القائمة: عمودان ──
  var ITEM_H = 92, CAT_H = 78;
  var shown = [], pane = 'ch';
  var cattrack = $('cattrack'), catitems = $('catitems');

  function centerTrack(trackEl, box, pos, count, h) {
    var viewH = box.clientHeight || 700;
    var top = Math.round(viewH / 2 - h / 2 - pos * h);
    var minTop = Math.min(0, viewH - count * h - 20);
    trackEl.style.top = Math.max(Math.min(top, 0), minTop) + 'px';
  }
  function buildCats() {
    $('count').textContent = channels.length + ' قناة · ' + cats.length + ' قسم';
    var html = '';
    for (var i = 0; i < cats.length; i++) html += '<div class="cat" data-c="' + i + '"><span class="cnum">' + (i + 1) + '</span><span class="name"></span><span class="cnt"></span></div>';
    cattrack.innerHTML = html;
    var nodes = cattrack.children;
    for (var j = 0; j < nodes.length; j++) {
      nodes[j].querySelector('.name').textContent = cats[j].name;
      nodes[j].querySelector('.cnt').textContent = cats[j].count;
      nodes[j].addEventListener('click', onCatClick);
    }
    renderCats();
  }
  function renderCats() {
    var nodes = cattrack.children, playCat = channels[current] ? channels[current].cat : -1;
    for (var i = 0; i < nodes.length; i++) {
      nodes[i].className = 'cat' + (i === viewCat ? ' sel' : '') + (i === playCat ? ' playing' : '');
    }
    centerTrack(cattrack, catitems, viewCat, cats.length, CAT_H);
  }
  function buildList() {
    var c = cats[viewCat];
    $('chtitle').innerHTML = '';
    if (c) {
      var bEl = document.createElement('b'); bEl.textContent = c.name;
      $('chtitle').appendChild(bEl);
      $('chtitle').appendChild(document.createTextNode('  ·  ' + c.count + ' قناة'));
    }
    shown = [];
    var html = '';
    if (c) {
      var st = catStart[c.id];
      for (var i = st; i < st + c.count; i++) {
        shown.push(i);
        html += '<div class="item" data-i="' + i + '"><span class="num">' + (i + 1) + '</span><span class="name"></span><span class="tag"></span></div>';
      }
    }
    track.innerHTML = html;
    var nodes = track.children;
    for (var j = 0; j < nodes.length; j++) {
      var ch = channels[shown[j]];
      nodes[j].querySelector('.name').textContent = ch.name;
      var tag = nodes[j].querySelector('.tag');
      if (ch.vod) tag.textContent = 'فيلم'; else tag.parentNode.removeChild(tag);
      nodes[j].addEventListener('click', onItemClick);
    }
    if (shown.indexOf(focus) < 0) focus = shown.length ? shown[0] : 0;
    renderList();
  }
  function onItemClick(e) { var i = parseInt(this.getAttribute('data-i'), 10); focus = i; play(i); hideList(); e.stopPropagation(); }
  function onCatClick(e) { selectCat(parseInt(this.getAttribute('data-c'), 10)); setPane('ch'); e.stopPropagation(); }
  function renderList() {
    if (!shown.length) { track.style.top = '0px'; return; }
    var nodes = track.children, pos = 0;
    for (var i = 0; i < nodes.length; i++) {
      var idx = shown[i];
      if (idx === focus) pos = i;
      nodes[i].className = 'item' + (idx === focus ? ' focus' : '') + (idx === current ? ' playing' : '');
    }
    centerTrack(track, items, pos, shown.length, ITEM_H);
  }
  function setPane(p) {
    pane = p;
    $('catcol').className = 'col' + (p === 'cat' ? ' active' : '');
    $('chcol').className = 'col' + (p === 'ch' ? ' active' : '');
  }
  function selectCat(ci) {
    if (!cats.length) return;
    viewCat = (ci + cats.length) % cats.length;
    focus = (channels[current] && channels[current].cat === viewCat) ? current : catStart[cats[viewCat].id];
    buildList(); renderCats();
  }
  function showList() {
    if (!channels.length) return;
    focus = current; viewCat = channels[current].cat;
    list.className = ''; setPane('ch');
    buildCats(); buildList();
  }
  function hideList() { list.className = 'hidden'; }
  function listOpen() { return list.className.indexOf('hidden') < 0; }

  // ── واجهات مساعدة ──
  function status(text, spinning) {
    if (!text) { $('status').className = 'hidden'; return; }
    $('stext').textContent = text;
    $('spin').style.display = spinning ? '' : 'none';
    $('status').className = '';
  }
  function banner(i, state) {
    if (!channels[i]) return;
    $('bnum').textContent = i + 1;
    $('bname').textContent = channels[i].name;
    $('bstate').textContent = (cats[channels[i].cat] ? cats[channels[i].cat].name : '') + (state ? '  ·  ' + state : '');
    $('banner').className = '';
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(function () { $('banner').className = 'hidden'; }, 4000);
  }
  function toast(text, ms) {
    var t = $('toast'); t.textContent = text; t.className = '';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.className = 'gone'; }, ms || 1800);
  }
  function applyFit() { video.className = FITS[fit].cls; $('fitname').textContent = FITS[fit].name; }
  function cycleFit() { fit = (fit + 1) % 3; store.set('fit_v2', fit); applyFit(); toast('نسبة العرض: ' + FITS[fit].name); }

  // ── التشغيل: رابط من اللوحة لكل قناة (قناة «عند الطلب» تُقلع على السيرفر أولاً) ──
  function armStall() {
    clearTimeout(stallTimer);
    stallTimer = setTimeout(function () { retry('تأخّر البث'); }, STALL_MS);
  }
  function stopVideo() {
    try { video.pause(); } catch (e) {}
    video.removeAttribute('src');
    try { video.load(); } catch (e) {}
  }
  function load() {
    var ch = channels[current];
    if (!ch) return;
    var seq = ++loadSeq, tries = 0;
    clearTimeout(stallTimer);
    status(attempt === 0 ? 'جاري تشغيل ' + ch.name + '…' : 'إعادة المحاولة (' + attempt + ')…', true);
    stopVideo();
    (function ask() {
      api('GET', '/channels/' + encodeURIComponent(ch.id) + '/playback-url', null, 30000, function (err, r) {
        if (seq !== loadSeq) return;                       // المستخدم بدّل القناة أثناء الانتظار
        if (err) {
          if (err.code === 409) { status('القناة متوقفة حالياً على السيرفر — اختر قناة أخرى', false); return; }
          if (err.code === 403 || err.code === 404) { status('غير متاحة: ' + err.msg, false); return; }
          tries += 1;
          if (tries > 20) { retry('تعذّر الوصول للسيرفر'); return; }
          status('تعذّر الاتصال بالسيرفر — إعادة المحاولة…', true);
          setTimeout(ask, 2500);
          return;
        }
        if (r && r.starting && !ch.vod) {
          tries += 1;
          if (tries > 45) { retry('تأخّر تشغيل القناة على السيرفر'); return; }
          status(r.note || 'جاري تشغيل القناة على السيرفر — ثوانٍ…', true);
          setTimeout(ask, 2000);
          return;
        }
        if (!r || !r.url) { status('لا يوجد رابط تشغيل لهذه القناة', false); return; }
        ch.onDemand = !!r.on_demand || ch.onDemand;
        video.src = r.url;
        var p = video.play();
        if (p && p['catch']) p['catch'](function () {});
        armStall();
      });
    })();
  }
  function play(i) {
    if (!channels.length) return;
    current = (i + channels.length) % channels.length;
    store.set('last_id', channels[current].id);
    attempt = 0;
    banner(current, 'جاري التحميل…');
    if (listOpen()) { renderList(); renderCats(); }
    load();
  }
  function retry(reason) {
    clearTimeout(stallTimer);
    attempt += 1;
    if (attempt > MAX_RETRIES) {
      status('تعذّر تشغيل القناة — ' + reason + '. اضغط OK للمحاولة أو اختر قناة أخرى', false);
      return;
    }
    setTimeout(load, attempt < 3 ? 1000 : 3000);
  }

  video.addEventListener('playing', function () {
    clearTimeout(stallTimer);
    attempt = 0;
    status('');
    banner(current, channels[current] && channels[current].vod ? 'فيلم' : 'بث مباشر');
  });
  video.addEventListener('waiting', function () { status('جاري التحميل…', true); armStall(); });
  video.addEventListener('stalled', armStall);
  video.addEventListener('error', function () { if (video.getAttribute('src')) retry('خطأ في المصدر'); });
  video.addEventListener('ended', function () {
    var ch = channels[current];
    if (ch && ch.vod) play(current + 1); else retry('انقطع البث');
  });

  // نبضة مشاهدة كل 30ث لقناة «عند الطلب» المعروضة، ونبضة حضور كل 45ث (مثل تطبيق الجوال)
  setInterval(function () {
    var ch = channels[current];
    if (ch && ch.onDemand && !document.hidden && video.getAttribute('src')) {
      api('POST', '/channels/' + encodeURIComponent(ch.id) + '/pulse', null, 15000, function () {});
    }
  }, 30000);
  setInterval(function () {
    if (!document.hidden) api('POST', '/auth/presence', null, 15000, function () {});
  }, 45000);

  // ── الريموت ──
  function onDigit(d) {
    digits = (digits + d).slice(-4);
    var el = $('digits'); el.textContent = digits; el.className = '';
    clearTimeout(digitTimer);
    digitTimer = setTimeout(function () {
      var n = parseInt(digits, 10); digits = ''; el.className = 'gone';
      if (n >= 1 && n <= channels.length) { play(n - 1); hideList(); }
      else toast('لا توجد قناة برقم ' + n);
    }, 1500);
  }

  document.addEventListener('keydown', function (e) {
    var k = e.keyCode;
    var isBack = (k === KEY.BACK || k === KEY.BACK_PC || k === KEY.ESC);
    if (!channels.length) {
      if (isBack) exitApp();
      return;
    }
    if (k >= 48 && k <= 57) { onDigit(String(k - 48)); e.preventDefault(); return; }
    if (k >= 96 && k <= 105) { onDigit(String(k - 96)); e.preventDefault(); return; }

    if (listOpen()) {
      if (pane === 'cat') {
        switch (k) {
          case KEY.UP: selectCat(viewCat - 1); break;
          case KEY.DOWN: selectCat(viewCat + 1); break;
          case KEY.LEFT: case KEY.OK: if (shown.length) setPane('ch'); break;
          case KEY.RIGHT: break;
          case KEY.YELLOW: cycleFit(); break;
          default:
            if (isBack) { setPane('ch'); break; }
            return;
        }
        e.preventDefault();
        return;
      }
      var p = shown.indexOf(focus); if (p < 0) p = 0;
      switch (k) {
        case KEY.UP: focus = shown[(p - 1 + shown.length) % shown.length]; renderList(); break;
        case KEY.DOWN: focus = shown[(p + 1) % shown.length]; renderList(); break;
        case KEY.CH_UP: case KEY.PG_UP: focus = shown[Math.max(0, p - 8)]; renderList(); break;
        case KEY.CH_DOWN: case KEY.PG_DOWN: focus = shown[Math.min(shown.length - 1, p + 8)]; renderList(); break;
        case KEY.RIGHT: setPane('cat'); break;
        case KEY.LEFT: break;
        case KEY.OK: play(focus); hideList(); break;
        case KEY.YELLOW: cycleFit(); break;
        default:
          if (isBack) { hideList(); break; }
          return;
      }
      e.preventDefault();
      return;
    }

    switch (k) {
      case KEY.OK:
        if (attempt > MAX_RETRIES) { attempt = 0; load(); } else showList();
        break;
      case KEY.UP: case KEY.CH_UP: play(current + 1); break;
      case KEY.DOWN: case KEY.CH_DOWN: play(current - 1); break;
      case KEY.LEFT: showList(); break;
      case KEY.RIGHT: showList(); setPane('cat'); break;
      case KEY.INFO: case KEY.GREEN: banner(current, video.videoHeight ? (video.videoHeight + 'p') : ''); break;
      case KEY.YELLOW: cycleFit(); break;
      default:
        if (isBack) {
          var now = Date.now();
          if (now - lastBack < 2500) exitApp();
          else { lastBack = now; toast('اضغط رجوع مرة ثانية للخروج'); }
          break;
        }
        return;
    }
    e.preventDefault();
  });

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { clearTimeout(stallTimer); loadSeq++; stopVideo(); }
    else if (channels.length) { attempt = 0; load(); }
  });

  // ── البدء: القائمة المحفوظة فوراً، ثم من اللوحة، وتحديث كل 5 دقائق ──
  var started = false;
  function applyLists(rawCats, rawChannels) {
    var wasOpen = listOpen(), keepCat = cats[viewCat] && cats[viewCat].id, keepPane = pane;
    setData(rawCats, rawChannels);
    if (!channels.length) { status('لا توجد قنوات متاحة لهذا الحساب بعد', false); return; }
    if (!started) {
      started = true;
      var lastId = store.get('last_id', '');
      for (var i = 0; i < channels.length; i++) if (channels[i].id === lastId) { current = i; break; }
      hideList(); play(current);
      return;
    }
    if (wasOpen) {
      for (var j = 0; j < cats.length; j++) if (cats[j].id === keepCat) { viewCat = j; break; }
      buildCats(); buildList(); setPane(keepPane);
    }
  }
  function refresh(first) {
    api('GET', '/categories', null, 30000, function (e1, rc) {
      api('GET', '/channels?limit=500', null, 30000, function (e2, rch) {
        if (e2 || !rch) {
          if (!started) {
            status(e2 && e2.code === 401 ? 'تعذّر الدخول — تحقّق من حساب الشاشة في اللوحة' : 'تعذّر الوصول لسيرفر البث — إعادة المحاولة…', true);
            setTimeout(function () { refresh(true); }, 5000);
          }
          return;
        }
        var cs = (!e1 && rc && rc.length !== undefined) ? rc : (rc && rc.categories) || [];
        var chs = rch.channels || [];
        store.set(CACHE_KEY, JSON.stringify({ cats: cs, channels: chs }));
        applyLists(cs, chs);
      });
    });
  }

  applyFit();
  hideList();
  try {
    var cache = JSON.parse(store.get(CACHE_KEY, 'null'));
    if (cache && cache.channels && cache.channels.length) applyLists(cache.cats || [], cache.channels);
    else status('جاري الاتصال بسيرفر البث…', true);
  } catch (e) { status('جاري الاتصال بسيرفر البث…', true); }
  refresh(true);
  setInterval(function () { if (!document.hidden) refresh(false); }, 300000);

})();
