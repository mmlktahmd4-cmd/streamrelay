import { useEffect, useRef, useState } from 'react';
import { Link2, X, Copy, Check, RefreshCw } from 'lucide-react';
import { getRelayFeed, rotateRelayFeed } from '../../api/client';
import LoadingSpinner from '../ui/LoadingSpinner';

// رابط اللوحة الفرعية: لوحة محلية تستورد قنوات هذه اللوحة وتعيد بثها «عند الطلب»
export default function RelayFeedDialog({ open, onClose }) {
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    setError('');
    setCopied(false);
    setLoading(true);
    getRelayFeed()
      .then((data) => setUrl(data.url || ''))
      .catch((err) => setError(err.response?.data?.error || 'تعذّر جلب الرابط'))
      .finally(() => setLoading(false));
  }, [open]);

  if (!open) return null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // المتصفح يمنع الحافظة على http: نحدّد النص لينسخه المستخدم يدوياً
      inputRef.current?.select();
    }
  };

  const rotate = async () => {
    const ok = window.confirm('الرابط الحالي سيتوقف. القنوات التي استوردتها اللوحات الفرعية تبقى تعمل، لكن أي استيراد جديد يحتاج الرابط الجديد.');
    if (!ok) return;
    setRotating(true);
    setError('');
    try {
      const data = await rotateRelayFeed();
      setUrl(data.url || '');
      setCopied(false);
    } catch (err) {
      setError(err.response?.data?.error || 'تعذّر تغيير المفتاح');
    } finally {
      setRotating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40" onClick={onClose}>
      <div
        className="bg-white rounded-xl shadow-xl w-full max-w-lg flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between p-4 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <Link2 className="w-5 h-5 text-blue-600" />
            <h2 className="font-bold text-lg">رابط للوحة فرعية</h2>
          </div>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="إغلاق">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <p className="text-sm text-slate-600 leading-relaxed">
            الصقه في اللوحة المحلية في «استيراد من رابط»، واختر القنوات، وفعّل «عند الطلب».
            اللوحة المحلية تسحب القناة من هنا فقط حين يشاهدها أحد.
          </p>

          {loading ? (
            <LoadingSpinner className="py-6" />
          ) : (
            <div className="flex gap-2">
              <input
                ref={inputRef}
                readOnly
                dir="ltr"
                value={url}
                onFocus={(e) => e.target.select()}
                className="input py-2 text-xs font-mono flex-1 min-w-0"
                aria-label="رابط اللوحة الفرعية"
              />
              <button type="button" className="btn btn-primary btn-sm shrink-0" onClick={copy} disabled={!url}>
                {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                {copied ? 'نُسخ' : 'نسخ'}
              </button>
            </div>
          )}

          {error && <p className="text-sm text-red-600 bg-red-50 rounded-lg p-2">{error}</p>}

          <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-100">
            <p className="text-xs text-slate-500">الرابط سرّي: من يملكه يستطيع استيراد قنواتك.</p>
            <button type="button" className="btn btn-secondary btn-sm shrink-0" onClick={rotate} disabled={rotating || loading}>
              <RefreshCw className={`w-3.5 h-3.5 ${rotating ? 'animate-spin' : ''}`} /> تغيير المفتاح
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
