import { useEffect, useState } from 'react';
import { getPublicBranding, overlayLogoSrc } from '../api/client';

// مواضع الشعار فوق الفيديو — نسب مئوية حتى يبقى في نفس المكان النسبي بأي حجم وفي ملء الشاشة
export const OVERLAY_POSITION_STYLE = {
  'top-right': { top: '4%', right: '3%' },
  'top-left': { top: '4%', left: '3%' },
  'bottom-right': { bottom: '6%', right: '3%' },
  'bottom-left': { bottom: '6%', left: '3%' },
};

// كاش على مستوى الصفحة: إعدادات الشعار تُجلب مرة واحدة لكل المشغّلات، وتُحدَّث بعد الحفظ
let cached = null;
let inflight = null;
const listeners = new Set();

function load() {
  if (!inflight) {
    inflight = getPublicBranding()
      .then(({ data }) => { cached = data || {}; })
      .catch(() => { cached = cached || {}; })
      .finally(() => {
        inflight = null;
        listeners.forEach((fn) => fn(cached));
      });
  }
  return inflight;
}

/** بعد حفظ إعدادات الشعار في اللوحة: تحديث كل المشغّلات المفتوحة بلا إعادة تحميل الصفحة */
export function refreshStreamOverlay(data) {
  if (data) {
    cached = data;
    listeners.forEach((fn) => fn(cached));
  } else {
    load();
  }
}

/** الشعار نفسه — يُستعمل فوق المشغّل وفي معاينة الإعدادات بنفس الشكل تماماً */
export function OverlayLogo({ src, position, size, opacity }) {
  if (!src) return null;
  return (
    <img
      src={src}
      alt=""
      draggable={false}
      className="absolute z-10 pointer-events-none select-none drop-shadow-[0_2px_6px_rgba(0,0,0,0.45)]"
      style={{
        ...(OVERLAY_POSITION_STYLE[position] || OVERLAY_POSITION_STYLE['top-right']),
        width: `${size || 12}%`,
        height: 'auto',
        opacity: Math.min(100, Math.max(10, opacity || 85)) / 100,
      }}
    />
  );
}

/** طبقة الشعار فوق أي مشغّل — لا تظهر إن كان الشعار معطّلاً أو غير مرفوع */
export default function StreamOverlay() {
  const [cfg, setCfg] = useState(cached);

  useEffect(() => {
    listeners.add(setCfg);
    if (!cached) load();
    return () => { listeners.delete(setCfg); };
  }, []);

  if (!cfg?.overlay_enabled || !cfg?.overlay_url) return null;
  return (
    <OverlayLogo
      src={overlayLogoSrc(cfg.overlay_url)}
      position={cfg.overlay_position}
      size={cfg.overlay_size}
      opacity={cfg.overlay_opacity}
    />
  );
}
