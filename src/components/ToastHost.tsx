import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';
import { useApp } from '../context/AppContext';

const ICONS = {
  info: Info,
  success: CheckCircle2,
  warning: AlertTriangle,
  error: XCircle,
};

export function ToastHost() {
  const { toasts } = useApp();
  if (toasts.length === 0) return null;
  return (
    <div className="toast-host" aria-live="polite">
      {toasts.map((item) => {
        const Icon = ICONS[item.type];
        return (
          <div key={item.id} className={`toast toast-${item.type}`}>
            <Icon size={17} />
            <span>{item.message}</span>
          </div>
        );
      })}
    </div>
  );
}
