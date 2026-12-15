'use client';

import React, { useEffect } from 'react';
import { AlertTriangle, RefreshCw, RotateCcw } from 'lucide-react';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('AI Study Hub client render error:', error);
  }, [error]);

  const handleClearCacheAndReload = () => {
    try {
      const keysToClear = [
        'ai_study_hub_user',
        'ai_study_hub_auth_user',
        'ai_study_hub_jwt_token',
      ];
      keysToClear.forEach((k) => localStorage.removeItem(k));
    } catch {}
    window.location.href = '/';
  };

  return (
    <div className="min-h-screen w-full bg-slate-950 text-slate-100 flex items-center justify-center p-6">
      <div className="max-w-md w-full rounded-2xl bg-slate-900 border border-slate-800 p-6 shadow-2xl space-y-4">
        <div className="flex items-center gap-3 text-amber-400">
          <AlertTriangle className="w-6 h-6 shrink-0" />
          <h2 className="text-lg font-bold text-white">Something went wrong loading the workspace</h2>
        </div>
        <p className="text-xs text-slate-300 leading-relaxed">
          {error?.message || 'An unexpected client error occurred while rendering the dashboard.'}
        </p>
        <div className="flex flex-wrap items-center gap-2 pt-2">
          <button
            onClick={() => reset()}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Try Again
          </button>
          <button
            onClick={handleClearCacheAndReload}
            className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Session & Reload
          </button>
        </div>
      </div>
    </div>
  );
}
