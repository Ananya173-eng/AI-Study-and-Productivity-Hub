'use client';

import React, { useEffect, useState } from 'react';
import { User } from '@/types';
import { apiClient, authStorage } from '@/lib/api-client';
import {
  X,
  Lock,
  Mail,
  User as UserIcon,
  GraduationCap,
  Sparkles,
  CheckCircle,
  ArrowRight,
  LogOut,
  Info,
} from 'lucide-react';

export interface AuthCardProps {
  currentUser?: User;
  onClose?: () => void;
  onLogin: (user: User) => void;
  onSignOut?: () => void;
  variant?: 'modal' | 'page';
  initialMode?: 'signin' | 'signup';
  notice?: string;
}

export const AuthCard: React.FC<AuthCardProps> = ({
  currentUser,
  onClose,
  onLogin,
  onSignOut,
  variant = 'modal',
  initialMode = 'signin',
  notice,
}) => {
  const isGuest = !currentUser || currentUser.id === 'guest_student';
  const [mode, setMode] = useState<'signin' | 'signup'>(initialMode);
  const [name, setName] = useState(!isGuest ? currentUser?.name || '' : '');
  const [email, setEmail] = useState(!isGuest ? currentUser?.email || '' : '');
  const [password, setPassword] = useState('');
  const [major, setMajor] = useState(
    !isGuest && currentUser?.major ? currentUser.major : 'Computer Science & AI'
  );
  const [weeklyGoal, setWeeklyGoal] = useState(
    !isGuest && currentUser?.targetWeeklyHours ? currentUser.targetWeeklyHours : 25
  );
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const hasToken = typeof window !== 'undefined' && Boolean(authStorage.getToken());
  const canSignOut = Boolean(onSignOut && (hasToken || !isGuest));

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    const guest = !currentUser || currentUser.id === 'guest_student';
    setName(!guest ? currentUser?.name || '' : '');
    setEmail(!guest ? currentUser?.email || '' : '');
    setMajor(!guest && currentUser?.major ? currentUser.major : 'Computer Science & AI');
    setWeeklyGoal(!guest && currentUser?.targetWeeklyHours ? currentUser.targetWeeklyHours : 25);
  }, [currentUser]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');

    if (!email || !email.includes('@')) {
      setError('Please provide a valid student or institutional email address.');
      return;
    }

    if (mode === 'signup' && (!name || name.trim().length < 2)) {
      setError('Please provide your full name.');
      return;
    }

    if (password.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }

    setIsSubmitting(true);
    try {
      const result =
        mode === 'signup'
          ? await apiClient.register({
              name: name || 'Student User',
              email,
              password,
              major,
              targetWeeklyHours: Number(weeklyGoal),
            })
          : await apiClient.login({
              email,
              password,
            });

      onLogin(result.user);
      setSuccess(
        mode === 'signup'
          ? 'Account created and authenticated securely!'
          : 'Signed in successfully!'
      );

      setTimeout(() => {
        setSuccess('');
        setIsSubmitting(false);
        onClose?.();
      }, 450);
    } catch (err: any) {
      setIsSubmitting(false);
      setError(err?.message || 'Authentication failed. Please check your credentials.');
    }
  };

  const handleDemoLogin = async () => {
    setIsSubmitting(true);
    setError('');
    setSuccess('');
    try {
      const result = await apiClient.login({
        email: 'alex.rivera@university.edu',
        password: 'password123',
      });
      onLogin(result.user);
      setSuccess('Signed in with Demo Student Account!');
      setTimeout(() => {
        setSuccess('');
        setIsSubmitting(false);
        onClose?.();
      }, 450);
    } catch {
      try {
        const registered = await apiClient.register({
          name: 'Alex Rivera',
          email: 'alex.rivera@university.edu',
          password: 'password123',
          major: 'Computer Science & AI',
          targetWeeklyHours: 25,
        });
        onLogin(registered.user);
        setSuccess('Demo Student Account initialized!');
        setTimeout(() => {
          setSuccess('');
          setIsSubmitting(false);
          onClose?.();
        }, 450);
      } catch (regErr: any) {
        setIsSubmitting(false);
        setError(regErr?.message || 'Failed to sign in with demo account');
      }
    }
  };

  return (
    <div className="relative w-full max-w-4xl bg-slate-900/95 backdrop-blur-2xl border border-slate-800 rounded-3xl shadow-2xl overflow-hidden flex flex-col md:flex-row text-slate-100">
      {/* Left Visual Column with AI Study Hero Image */}
      <div className="relative w-full md:w-5/12 bg-cover bg-center min-h-[220px] md:min-h-[540px] flex flex-col justify-between p-6 md:p-8 overflow-hidden select-none">
        <div
          className="absolute inset-0 bg-cover bg-center scale-105 filter brightness-90"
          style={{ backgroundImage: `url('/images/ai_study_hero.jpg')` }}
        />
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/70 to-transparent" />
        <div className="absolute inset-0 bg-gradient-to-r from-transparent to-slate-950/80 md:block hidden" />

        <div className="relative z-10">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold bg-slate-900/80 text-fuchsia-300 border border-fuchsia-500/30 backdrop-blur-md shadow-lg">
            <Sparkles className="w-3.5 h-3.5 text-fuchsia-400" />
            ✦ AI Study Hub
          </span>
        </div>

        <div className="relative z-10 space-y-2 mt-auto">
          <h2 className="text-xl md:text-2xl font-extrabold text-white tracking-tight leading-snug drop-shadow-md">
            Elevate your academic workflow.
          </h2>
          <p className="text-xs text-slate-300 leading-relaxed drop-shadow">
            Synthesize notes, master complex syllabus topics with MCQs & 3D flashcards, and chat with your PDFs using RAG.
          </p>

          <div className="flex flex-wrap gap-1.5 pt-2">
            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 backdrop-blur-sm">
              ⚡ Intent-Driven
            </span>
            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300 border border-purple-500/30 backdrop-blur-sm">
              🧠 Context-Aware
            </span>
            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-fuchsia-500/20 text-fuchsia-300 border border-fuchsia-500/30 backdrop-blur-sm">
              🎯 Active Recall
            </span>
          </div>
        </div>
      </div>

      {/* Right Form Column */}
      <div className="flex-1 p-6 md:p-8 flex flex-col justify-between bg-slate-950/60 backdrop-blur-xl">
        <div>
          <div className="flex items-center justify-between pb-3 border-b border-slate-800">
            <div>
              <h3 className="text-lg font-bold text-white">
                {mode === 'signin' ? 'Welcome Back' : 'Create Student Account'}
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                {mode === 'signin'
                  ? 'Sign in to access your notes, tasks, and uploaded PDFs'
                  : 'Register as a new student to start your personalized workspace'}
              </p>
            </div>
            {variant === 'modal' && onClose && (
              <button
                onClick={onClose}
                className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                aria-label="Close authentication modal"
              >
                <X className="w-5 h-5" />
              </button>
            )}
          </div>

          {/* Mode Switcher Tabs & Optional Sign-Out */}
          <div className="flex bg-slate-950 p-1 rounded-xl my-4 border border-slate-800 gap-1.5">
            <button
              type="button"
              onClick={() => {
                setMode('signin');
                setError('');
              }}
              className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-all ${
                mode === 'signin'
                  ? 'bg-gradient-to-r from-indigo-500 via-purple-500 to-fuchsia-500 text-white shadow-md'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                setError('');
              }}
              className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-all ${
                mode === 'signup'
                  ? 'bg-gradient-to-r from-indigo-500 via-purple-500 to-fuchsia-500 text-white shadow-md'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Register
            </button>
            {canSignOut && onSignOut && (
              <button
                type="button"
                onClick={() => {
                  onSignOut();
                  onClose?.();
                }}
                className="flex-1 py-2 text-xs font-semibold rounded-lg transition-all text-red-400 hover:text-red-300 hover:bg-red-500/15 flex items-center justify-center gap-1.5 border border-red-500/20"
                title="Sign Out of Workspace"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            )}
          </div>

          {notice && !error && !success && (
            <div className="mb-3.5 p-3 rounded-xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-200 text-xs flex items-center gap-2">
              <Info className="w-4 h-4 shrink-0 text-indigo-400" />
              <span>{notice}</span>
            </div>
          )}

          {error && (
            <div className="mb-3.5 p-3 rounded-xl bg-red-500/15 border border-red-500/30 text-red-300 text-xs">
              {error}
            </div>
          )}

          {success && (
            <div className="mb-3.5 p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs flex items-center gap-2">
              <CheckCircle className="w-4 h-4 shrink-0" />
              <span>{success}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5">
            {mode === 'signup' && (
              <div>
                <label className="block text-xs font-medium text-[#9aa2b4] mb-1">Full Name</label>
                <div className="relative">
                  <UserIcon className="absolute left-3.5 top-3 w-4 h-4 text-slate-400" />
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Ananya Chaturvedi"
                    className="w-full pl-10 pr-3 py-2.5 bg-slate-900 border border-slate-800 rounded-xl text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500 transition-colors"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1">
                Student Email Address
              </label>
              <div className="relative">
                <Mail className="absolute left-3.5 top-3 w-4 h-4 text-slate-400" />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="student@university.edu"
                  className="w-full pl-10 pr-3 py-2.5 bg-slate-900 border border-slate-800 rounded-xl text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500 transition-colors"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1">Password</label>
              <div className="relative">
                <Lock className="absolute left-3.5 top-3 w-4 h-4 text-slate-400" />
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pl-10 pr-3 py-2.5 bg-slate-900 border border-slate-800 rounded-xl text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500 transition-colors"
                />
              </div>
            </div>

            {mode === 'signup' && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">
                    Major / Field
                  </label>
                  <div className="relative">
                    <GraduationCap className="absolute left-3 top-3 w-4 h-4 text-slate-400" />
                    <input
                      type="text"
                      value={major}
                      onChange={(e) => setMajor(e.target.value)}
                      placeholder="Computer Science"
                      className="w-full pl-9 pr-2 py-2.5 bg-slate-900 border border-slate-800 rounded-xl text-xs text-slate-100 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">
                    Target Hours/Wk
                  </label>
                  <input
                    type="number"
                    min="5"
                    max="80"
                    value={weeklyGoal}
                    onChange={(e) => setWeeklyGoal(Number(e.target.value))}
                    className="w-full px-3 py-2.5 bg-slate-900 border border-slate-800 rounded-xl text-xs text-slate-100 focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full mt-2 py-3 bg-gradient-to-r from-indigo-500 via-purple-500 to-fuchsia-500 hover:from-indigo-400 hover:via-purple-400 hover:to-fuchsia-400 disabled:opacity-60 text-white font-semibold text-xs rounded-xl shadow-lg shadow-indigo-500/25 hover:shadow-indigo-500/40 transition-all flex items-center justify-center gap-1.5 active:scale-[0.98]"
            >
              <span>
                {isSubmitting
                  ? 'Please wait...'
                  : mode === 'signin'
                    ? 'Sign In to Workspace'
                    : 'Create Student Account'}
              </span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </form>
        </div>

        {/* 1-Click Demo Login Button */}
        <div className="pt-4 mt-4 border-t border-slate-800">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={handleDemoLogin}
            className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 border border-slate-800 rounded-xl text-xs font-semibold text-slate-200 hover:text-white transition-all flex items-center justify-center gap-2 group shadow-sm"
          >
            <Sparkles className="w-4 h-4 text-fuchsia-400 group-hover:rotate-12 transition-transform" />
            <span>Sign In with 1-Click Demo Student Account</span>
          </button>
        </div>
      </div>
    </div>
  );
};

interface AuthModalProps {
  isOpen: boolean;
  currentUser: User;
  onClose: () => void;
  onLogin: (user: User) => void;
  onSignOut?: () => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  currentUser,
  onClose,
  onLogin,
  onSignOut,
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fade-in">
      <AuthCard
        currentUser={currentUser}
        onClose={onClose}
        onLogin={onLogin}
        onSignOut={onSignOut}
        variant="modal"
      />
    </div>
  );
};
