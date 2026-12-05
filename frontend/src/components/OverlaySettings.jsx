import { useRef, useState } from 'react';
import { ImagePlus, Trash2, RefreshCw, Stamp, Check } from 'lucide-react';
import { uploadOverlayLogo, deleteOverlayLogo, saveBrandingSettings, overlayLogoSrc } from '../api/client';
import { OverlayLogo, refreshStreamOverlay } from './StreamOverlay';

const POSITIONS = [
  // ترتيب الشبكة في الاتجاه العربي: أول عنصر يقع يميناً — فيطابق مكان الزاوية فعلاً
  { id: 'top-right', label: 'أعلى اليمين' },
  { id: 'top-left', label: 'أعلى اليسار' },
  { id: 'bottom-right', label: 'أسفل اليمين' },
  { id: 'bottom-left', label: 'أسفل اليسار' },
];

const ACCEPT = 'image/png,image/jpeg,image/webp,image/gif';
const MAX_BYTES = 1024 * 1024;

function errorText(err, fallback) {
  return err?.response?.data?.error || err?.message || fallback;
}

/**
 * بطاقة «شعار على البث» في صفحة الإعدادات.
 * form/setForm: حالة إعدادات الهوية في الصفحة — نحفظها كاملة لأن الحفظ يستبدل كل الحقول.
 */
export default function OverlaySettings({ form, setForm }) {
  const fileRef = useRef(null);
  const [busy, setBusy] = useState('');       // upload | delete | save
  const [message, setMessage] = useState({ text: '', error: false });
  const [dragOver, setDragOver] = useState(false);

  const logoSrc = overlayLogoSrc(form.overlay_url);
  const update = (patch) => setForm((prev) => ({ ...prev, ...patch }));
  const say = (text, error = false) => setMessage({ text, error });

  const applyServer = (data) => {
    setForm((prev) => ({ ...prev, ...data }));
    refreshStreamOverlay(data);
  };

  const handleFile = async (file) => {
    if (!file) return;
    if (!ACCEPT.split(',').includes(file.type)) {
      say('الملف ليس صورة مدعومة — استخدم PNG (يُفضّل بخلفية شفافة) أو JPG أو WEBP', true);
      return;
    }
    if (file.size > MAX_BYTES) {
      say('حجم الشعار أكبر من 1 ميغابايت — صغّره ثم أعد الرفع', true);
      return;
    }
    setBusy('upload');
    say('جاري رفع الشعار...');
    try {
      const { data } = await uploadOverlayLogo(file);
      applyServer(data);
      say(data.overlay_enabled ? 'تم رفع الشعار وتفعيله — يظهر الآن فوق البث' : 'تم رفع الشعار — فعّله ليظهر فوق البث');
    } catch (err) {
      say(errorText(err, 'تعذّر رفع الشعار'), true);
    }
    setBusy('');
    if (fileRef.current) fileRef.current.value = '';
  };

  const handleDelete = async () => {
    if (!window.confirm('حذف شعار البث؟ سيختفي من فوق كل القنوات.')) return;
    setBusy('delete');
    say('جاري الحذف...');
    try {
      const { data } = await deleteOverlayLogo();
      applyServer(data);
      say('تم حذف الشعار');
    } catch (err) {
      say(errorText(err, 'تعذّر حذف الشعار'), true);
    }
    setBusy('');
  };

  const handleSave = async () => {
    setBusy('save');
    say('جاري الحفظ...');
    try {
      const { data } = await saveBrandingSettings(form);
      applyServer(data);
      say('تم حفظ إعدادات الشعار — تظهر للمشاهدين عند فتح القناة');
    } catch (err) {
      say(errorText(err, 'تعذّر حفظ إعدادات الشعار'), true);
    }
    setBusy('');
  };

  const onDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    handleFile(e.dataTransfer?.files?.[0]);
  };

  return (
    <div className="card mt-6">
      <h2 className="font-bold text-slate-800 flex items-center gap-2">
        <Stamp className="w-5 h-5 text-teal-600" />
        شعار على البث
      </h2>
      <p className="text-xs text-slate-500 mt-1 leading-relaxed">
        يظهر شعارك فوق الفيديو في بوابة المشاهدة ومشغّل اللوحة. هو طبقة عرض فوق المشغّل،
        فلا يعيد ترميز البث ولا يضيف أي حمل على معالج السيرفر.
      </p>

      <div className="mt-5 grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* ── الإعدادات ── */}
        <div className="space-y-5">
          {/* الصورة */}
          <div>
            <label className="label">صورة الشعار</label>
            <input ref={fileRef} type="file" accept={ACCEPT} className="hidden" onChange={(e) => handleFile(e.target.files?.[0])} />
            {logoSrc ? (
              <div className="flex items-center gap-3 rounded-xl border border-slate-200 p-3">
                <div
                  className="w-20 h-14 shrink-0 rounded-lg flex items-center justify-center overflow-hidden border border-slate-200"
                  style={{ backgroundImage: 'repeating-conic-gradient(#e2e8f0 0% 25%, #fff 0% 50%)', backgroundSize: '12px 12px' }}
                >
                  <img src={logoSrc} alt="الشعار الحالي" className="max-w-full max-h-full object-contain" />
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn btn-secondary text-sm" disabled={!!busy} onClick={() => fileRef.current?.click()}>
                    <RefreshCw className="w-4 h-4" /> تغيير
                  </button>
                  <button type="button" className="btn text-sm text-red-600 border border-red-200 bg-white hover:bg-red-50" disabled={!!busy} onClick={handleDelete}>
                    <Trash2 className="w-4 h-4" /> حذف
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                disabled={!!busy}
                onClick={() => fileRef.current?.click()}
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={onDrop}
                className={`w-full rounded-xl border-2 border-dashed p-6 text-center transition-colors disabled:opacity-60 ${
                  dragOver ? 'border-teal-500 bg-teal-50' : 'border-slate-300 hover:border-teal-400 hover:bg-slate-50'
                }`}
              >
                <ImagePlus className="w-8 h-8 mx-auto text-teal-600" />
                <p className="font-bold text-slate-700 text-sm mt-2">
                  {busy === 'upload' ? 'جاري الرفع...' : 'اضغط لرفع الشعار أو اسحبه إلى هنا'}
                </p>
                <p className="text-xs text-slate-400 mt-1">PNG بخلفية شفافة هو الأفضل — حتى 1 ميغابايت</p>
              </button>
            )}
          </div>

          {/* التفعيل */}
          <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 p-4">
            <div>
              <p className="font-bold text-slate-800 text-sm">{form.overlay_enabled ? 'الشعار ظاهر' : 'الشعار مخفي'}</p>
              <p className="text-xs text-slate-500 mt-0.5">
                {logoSrc ? 'إظهار الشعار فوق كل القنوات والأفلام' : 'ارفع صورة الشعار أولاً'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={!!form.overlay_enabled}
              disabled={!logoSrc || !!busy}
              onClick={() => update({ overlay_enabled: !form.overlay_enabled })}
              className={`relative inline-flex h-7 w-14 shrink-0 items-center rounded-full transition-colors disabled:opacity-40 ${
                form.overlay_enabled ? 'bg-teal-600' : 'bg-slate-300'
              }`}
            >
              <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                form.overlay_enabled ? 'translate-x-8' : 'translate-x-1'
              }`} />
            </button>
          </div>

          {/* الموضع */}
          <div>
            <label className="label">مكان الشعار</label>
            <div className="grid grid-cols-2 gap-2">
              {POSITIONS.map(({ id, label }) => {
                const active = form.overlay_position === id;
                return (
                  <button
                    type="button"
                    key={id}
                    onClick={() => update({ overlay_position: id })}
                    className={`relative rounded-lg border px-3 py-2.5 text-sm transition-all ${
                      active ? 'border-teal-500 bg-teal-50 text-teal-800 font-bold ring-1 ring-teal-500' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                    }`}
                  >
                    {active && <Check className="w-3.5 h-3.5 inline-block ml-1 text-teal-600" />}
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* الحجم والشفافية */}
          <div>
            <div className="flex items-center justify-between">
              <label className="label mb-0">الحجم</label>
              <span className="text-xs font-bold text-teal-700">{form.overlay_size}% من عرض الفيديو</span>
            </div>
            <input
              type="range" min="4" max="40" step="1"
              value={form.overlay_size}
              onChange={(e) => update({ overlay_size: Number(e.target.value) })}
              className="w-full mt-2 accent-teal-600"
            />
          </div>
          <div>
            <div className="flex items-center justify-between">
              <label className="label mb-0">الوضوح</label>
              <span className="text-xs font-bold text-teal-700">{form.overlay_opacity}%</span>
            </div>
            <input
              type="range" min="10" max="100" step="5"
              value={form.overlay_opacity}
              onChange={(e) => update({ overlay_opacity: Number(e.target.value) })}
              className="w-full mt-2 accent-teal-600"
            />
            <p className="text-xs text-slate-400 mt-1">أقل من 100% يجعل الشعار شبه شفاف فلا يغطي الصورة</p>
          </div>
        </div>

        {/* ── المعاينة ── */}
        <div>
          <label className="label">معاينة</label>
          <div className="relative w-full aspect-video rounded-xl overflow-hidden bg-gradient-to-br from-slate-700 via-slate-800 to-slate-950">
            <div className="absolute inset-0 flex items-center justify-center">
              <p className="text-slate-500 text-sm">صورة البث</p>
            </div>
            {form.overlay_enabled && logoSrc ? (
              <OverlayLogo src={logoSrc} position={form.overlay_position} size={form.overlay_size} opacity={form.overlay_opacity} />
            ) : (
              <p className="absolute bottom-3 inset-x-0 text-center text-xs text-slate-400">
                {logoSrc ? 'الشعار مخفي — فعّله لترى مكانه' : 'لا يوجد شعار بعد'}
              </p>
            )}
          </div>
          <p className="text-xs text-slate-400 mt-2 leading-relaxed">
            هكذا يظهر للمشاهد بالضبط، وبنفس النسبة في ملء الشاشة.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 mt-5 pt-4 border-t border-slate-100">
        <button type="button" className="btn btn-primary" disabled={!!busy} onClick={handleSave}>
          {busy === 'save' ? 'جاري الحفظ...' : 'حفظ إعدادات الشعار'}
        </button>
        {message.text && (
          <p className={`text-sm ${message.error ? 'text-red-600' : 'text-emerald-700'}`}>{message.text}</p>
        )}
      </div>
    </div>
  );
}
