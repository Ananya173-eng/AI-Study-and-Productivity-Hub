'use client';

import React, { Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { AuthCard } from '@/components/Common/AuthModal';
import { Storage } from '@/lib/storage';
import { User } from '@/types';
import { ArrowLeft, LayoutDashboard } from 'lucide-react';

function AuthPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const signedOut = searchParams.get('signedOut') === '1';
  const modeParam = searchParams.get('mode');
  const initialMode = modeParam === 'register' || modeParam === 'signup' ? 'signup' : 'signin';

  const handleLogin = (loggedInUser: User) => {
    Storage.setUser(loggedInUser);
    router.push('/');
  };

  return (
    <div className="relative min-h-screen w-full bg-slate-950 text-slate-100 flex flex-col items-center justify-center p-4 md:p-8 overflow-x-hidden">
      {/* Ambient glowing background */}
      <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-slate-950" aria-hidden="true">
        <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[1000px] h-[500px] bg-gradient-to-b from-indigo-600/20 via-purple-600/10 to-transparent blur-[120px] rounded-full" />
        <div className="absolute -top-32 -left-20 w-[30rem] h-[30rem] bg-gradient-to-tr from-fuchsia-600/25 via-violet-600/15 to-indigo-500/15 rounded-full blur-3xl opacity-45 animate-pulse" />
        <div className="absolute top-1/3 -right-20 w-[28rem] h-[28rem] bg-gradient-to-b from-blue-600/20 via-cyan-500/15 to-violet-600/15 rounded-full blur-3xl opacity-35 animate-pulse [animation-delay:2s]" />
        <div className="absolute inset-0 bg-[linear-gradient(to_right,#1e293b15_1px,transparent_1px),linear-gradient(to_bottom,#1e293b15_1px,transparent_1px)] bg-[size:4rem_4rem] [mask-image:radial-gradient(ellipse_60%_50%_at_50%_0%,#000_70%,transparent_100%)]" />
      </div>

      {/* Top Navigation Bar */}
      <div className="w-full max-w-4xl flex items-center justify-between mb-5">
        <Link
          href="/?view=landing"
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-900/80 hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-300 hover:text-white transition-all"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Landing Page</span>
        </Link>

        <Link
          href="/"
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-900/80 hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-300 hover:text-white transition-all"
        >
          <LayoutDashboard className="w-3.5 h-3.5 text-indigo-400" />
          <span>Continue as Guest</span>
        </Link>
      </div>

      <AuthCard
        variant="page"
        initialMode={initialMode}
        onLogin={handleLogin}
        notice={
          signedOut
            ? 'You have been signed out from your workspace. Sign in with your existing account or register as a new student.'
            : undefined
        }
      />
    </div>
  );
}

export default function AuthPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen w-full bg-slate-950 text-slate-300 flex items-center justify-center text-sm">
          Loading student portal...
        </div>
      }
    >
      <AuthPageContent />
    </Suspense>
  );
}
