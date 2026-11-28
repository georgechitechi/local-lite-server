import { AlertTriangle } from 'lucide-react';
import { SlideOver } from './SlideOver';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  loading?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Delete',
  loading = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <SlideOver
      open={open}
      title={title}
      width={400}
      onClose={onCancel}
      footer={
        <>
          <button type="button" className="btn" onClick={onCancel} disabled={loading}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-danger"
            disabled={loading}
            onClick={() => void onConfirm()}
          >
            {loading ? 'Working...' : confirmLabel}
          </button>
        </>
      }
    >
      <div className="flex items-start gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-100">
        <AlertTriangle size={18} className="mt-0.5 shrink-0 text-rose-400" />
        <p className="m-0 leading-relaxed">{description}</p>
      </div>
    </SlideOver>
  );
}
