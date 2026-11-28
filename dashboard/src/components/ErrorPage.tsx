import { useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, Compass, Copy, Home, RotateCcw } from 'lucide-react';

export function ErrorPage({
  error,
  onReset,
}: {
  error?: unknown;
  onReset?: () => void;
}) {
  const [showDetails, setShowDetails] = useState(false);
  const [copied, setCopied] = useState(false);

  const errObj = error instanceof Error ? error : null;
  const message =
    errObj?.message ||
    (typeof error === 'string' ? error : 'An unexpected error occurred while rendering this view.');
  const stack = errObj?.stack || '';

  const copyError = () => {
    void navigator.clipboard?.writeText(stack || message);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="flex min-h-[70vh] items-center justify-center p-6">
      <div className="w-full max-w-lg rounded-2xl border border-[#1f2b40] bg-[#111927] p-6 shadow-2xl">
        <div className="flex items-start gap-3.5">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-rose-500/35 bg-rose-500/10 text-rose-400">
            <AlertTriangle size={20} />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="m-0 text-base font-semibold text-[#e6edf7]">
              Something went wrong
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[#8a9bb5]">
              {message}
            </p>
          </div>
        </div>

        {stack && (
          <div className="mt-4">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setShowDetails((v) => !v)}
                className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-[#8a9bb5] hover:text-[#e6edf7]"
              >
                {showDetails ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                {showDetails ? 'Hide details' : 'Show technical details'}
              </button>
              <button
                type="button"
                onClick={copyError}
                className="inline-flex cursor-pointer items-center gap-1 text-xs text-[#38bdf8] hover:underline"
              >
                <Copy size={12} /> {copied ? 'Copied' : 'Copy error'}
              </button>
            </div>
            {showDetails && (
              <pre className="code mt-2 max-h-48 text-[11px] text-rose-200">
                {stack}
              </pre>
            )}
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-[#1f2b40] pt-4">
          <a href="/" className="btn btn-sm no-underline">
            <Home size={13} /> Back to Overview
          </a>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              if (onReset) onReset();
              else window.location.reload();
            }}
          >
            <RotateCcw size={13} /> Try Again
          </button>
        </div>
      </div>
    </div>
  );
}

export function NotFoundPage() {
  return (
    <div className="flex min-h-[70vh] items-center justify-center p-6">
      <div className="w-full max-w-md rounded-2xl border border-[#1f2b40] bg-[#111927] p-6 text-center shadow-2xl">
        <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-2xl border border-[#38bdf8]/35 bg-[#38bdf8]/10 text-[#38bdf8]">
          <Compass size={22} />
        </div>
        <h2 className="m-0 text-lg font-semibold text-[#e6edf7]">Page not found</h2>
        <p className="mt-1.5 text-xs leading-relaxed text-[#8a9bb5]">
          The requested console route does not exist or has been moved.
        </p>
        <div className="mt-5 flex justify-center">
          <a href="/" className="btn btn-primary btn-sm no-underline">
            <Home size={13} /> Go to Overview
          </a>
        </div>
      </div>
    </div>
  );
}
