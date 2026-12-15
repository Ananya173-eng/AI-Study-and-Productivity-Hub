'use client';

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import {
  ViewType,
  Note,
  Task,
  StudyMaterial,
  Quiz,
  FlashcardDeck,
  User,
  ToastAlert,
} from '@/types';
import { Storage, DEFAULT_USER } from '@/lib/storage';
import { isGenericOrNoisyTagList } from '@/lib/material-tags';
import { apiClient, authStorage } from '@/lib/api-client';
import { VSCodeExplorer } from '@/components/Sidebar/VSCodeExplorer';
import { DashboardView } from '@/components/Dashboard/DashboardView';
import { NotesView } from '@/components/Notes/NotesView';
import { TasksView } from '@/components/Tasks/TasksView';
import { DeadlinesProgressView } from '@/components/Deadlines/DeadlinesProgressView';
import { MaterialsView } from '@/components/Materials/MaterialsView';
import { AISummarizer } from '@/components/AI/AISummarizer';
import { AIQuizGenerator } from '@/components/AI/AIQuizGenerator';
import { AIFlashcards } from '@/components/AI/AIFlashcards';
import { AIStudyAssistant } from '@/components/AI/AIStudyAssistant';
import { AITaskPlanner } from '@/components/AI/AITaskPlanner';
import { AuthModal } from '@/components/Common/AuthModal';
import { SettingsModal } from '@/components/Common/SettingsModal';
import { ToastContainer } from '@/components/Common/ToastContainer';
import { AIStudyHubLanding } from '@/components/Landing/AIStudyHubLanding';
import {
  Menu,
  Search,
  Sparkles,
  Flame,
  Settings,
  SunMedium,
  Moon,
  Eye,
  PanelLeft,
  X,
  Home as HomeIcon,
  LogOut,
} from 'lucide-react';

export default function Home() {
  const router = useRouter();
  // Mode state: 'app' (Direct interactive study workspace) or 'landing' (showcase interface)
  const [mode, setMode] = useState<'app' | 'landing'>('app');

  // Navigation State
  const [currentView, setCurrentView] = useState<ViewType>('dashboard');
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);

  // Core Data State
  const [user, setUser] = useState<User>(DEFAULT_USER);
  const [notes, setNotes] = useState<Note[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [materials, setMaterials] = useState<StudyMaterial[]>([]);
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const [flashcards, setFlashcards] = useState<FlashcardDeck[]>([]);

  // Global Search in Top Bar
  const [globalSearch, setGlobalSearch] = useState('');
  const [isSearchActive, setIsSearchActive] = useState(false);

  // AI Active Context Transfer
  const [aiInitialTitle, setAiInitialTitle] = useState('');
  const [aiInitialContent, setAiInitialContent] = useState('');

  // Modals & Notifications
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastAlert[]>([]);

  // Eye-care theme modes: 'calm' (balanced eye-care slate), 'soft' (softer paper tone), 'dark' (midnight)
  const [themeMode, setThemeMode] = useState<'calm' | 'soft' | 'dark'>('calm');
  const [backendConnected, setBackendConnected] = useState<boolean | null>(null);

  // Fetch user session and user-specific data from Express Backend API (study-hub-backend)
  const refreshUserData = async () => {
    try {
      await apiClient.getHealth();
      setBackendConnected(true);
    } catch {
      setBackendConnected(false);
    }

    const token = authStorage.getToken();
    if (!token) {
      setUser(Storage.getUser());
      setNotes(Storage.getNotes());
      setTasks(Storage.getTasks());
      setMaterials(Storage.getMaterials());
      setQuizzes(Storage.getQuizzes());
      setFlashcards(Storage.getFlashcards());
      return;
    }

    try {
      const currentUser = await apiClient.getCurrentUser();
      if (!currentUser) {
        setUser(Storage.getUser());
        setNotes(Storage.getNotes());
        setTasks(Storage.getTasks());
        setMaterials(Storage.getMaterials());
        setQuizzes(Storage.getQuizzes());
        setFlashcards(Storage.getFlashcards());
        return;
      }

      setUser(currentUser);
      Storage.setUser(currentUser);

      const [notesRes, tasksRes, materialsRes, quizzesRes, decksRes] =
        await Promise.allSettled([
          apiClient.getNotes(),
          apiClient.getTasks(),
          apiClient.getMaterials(),
          apiClient.getQuizzes(),
          apiClient.getFlashcards(),
        ]);

      if (notesRes.status === 'fulfilled') {
        const backendNotes = notesRes.value;
        const demoNoteIds = new Set(['note_1', 'note_2', 'note_3', 'note_4']);
        const localUnsyncedNotes = Storage.getNotes().filter(
          (n) =>
            n.id.startsWith('note_') &&
            !demoNoteIds.has(n.id) &&
            !backendNotes.some((b) => b.title.toLowerCase() === n.title.toLowerCase())
        );
        const mergedNotes = [...localUnsyncedNotes, ...backendNotes];
        setNotes(mergedNotes);
        Storage.setNotes(mergedNotes);
        if (localUnsyncedNotes.length > 0) {
          Promise.allSettled(localUnsyncedNotes.map((n) => apiClient.saveNote(n))).catch(() => {});
        }
      }

      if (tasksRes.status === 'fulfilled') {
        const backendTasks = tasksRes.value;
        const demoTaskIds = new Set(['task_1', 'task_2', 'task_3', 'task_4', 'task_5']);
        const localUnsyncedTasks = Storage.getTasks().filter(
          (t) =>
            t.id.startsWith('task_') &&
            !demoTaskIds.has(t.id) &&
            !backendTasks.some((b) => b.title.toLowerCase() === t.title.toLowerCase())
        );
        const mergedTasks = [...localUnsyncedTasks, ...backendTasks];
        setTasks(mergedTasks);
        Storage.setTasks(mergedTasks);
        if (localUnsyncedTasks.length > 0) {
          Promise.allSettled(localUnsyncedTasks.map((t) => apiClient.saveTask(t))).catch(() => {});
        }
      }

      if (materialsRes.status === 'fulfilled') {
        const cachedLocal = Storage.getMaterials();
        const cachedTagsByKey = new Map<string, string[]>();
        for (const cm of cachedLocal) {
          if (!isGenericOrNoisyTagList(cm.tags)) {
            cachedTagsByKey.set(cm.id, cm.tags);
            cachedTagsByKey.set(cm.name.toLowerCase(), cm.tags);
          }
        }
        const backendMaterials = materialsRes.value.map((bm) => {
          const customTags = cachedTagsByKey.get(bm.id) || cachedTagsByKey.get(bm.name.toLowerCase());
          return customTags && customTags.length > 0 ? { ...bm, tags: customTags } : bm;
        });
        const demoMaterialIds = new Set(['mat_1', 'mat_2']);
        const localUnsyncedMaterials = cachedLocal.filter(
          (m) =>
            m.id.startsWith('mat_') &&
            !demoMaterialIds.has(m.id) &&
            !backendMaterials.some(
              (b) =>
                b.name.toLowerCase() === m.name.toLowerCase() ||
                b.originalName.toLowerCase() === m.originalName.toLowerCase()
            )
        );
        const mergedMaterials = [...localUnsyncedMaterials, ...backendMaterials];
        setMaterials(mergedMaterials);
        Storage.setMaterials(mergedMaterials);
      }

      if (quizzesRes.status === 'fulfilled') {
        const backendQuizzes = quizzesRes.value;
        const localUnsyncedQuizzes = Storage.getQuizzes().filter(
          (q) =>
            q.id.startsWith('quiz_') &&
            q.id !== 'quiz_1' &&
            !backendQuizzes.some((b) => b.title.toLowerCase() === q.title.toLowerCase())
        );
        const mergedQuizzes = [...localUnsyncedQuizzes, ...backendQuizzes];
        setQuizzes(mergedQuizzes);
        Storage.setQuizzes(mergedQuizzes);
      }

      if (decksRes.status === 'fulfilled') {
        const backendDecks = decksRes.value;
        const localUnsyncedDecks = Storage.getFlashcards().filter(
          (d) =>
            d.id.startsWith('deck_') &&
            d.id !== 'deck_1' &&
            !backendDecks.some((b) => b.title.toLowerCase() === d.title.toLowerCase())
        );
        const mergedDecks = [...localUnsyncedDecks, ...backendDecks];
        setFlashcards(mergedDecks);
        Storage.setFlashcards(mergedDecks);
      }
    } catch {
      // Fallback gracefully to local storage
      setUser(Storage.getUser());
      setNotes(Storage.getNotes());
      setTasks(Storage.getTasks());
      setMaterials(Storage.getMaterials());
      setQuizzes(Storage.getQuizzes());
      setFlashcards(Storage.getFlashcards());
    }
  };

  useEffect(() => {
    // Initial local read for instant render
    setUser(Storage.getUser());
    setNotes(Storage.getNotes());
    setTasks(Storage.getTasks());
    setMaterials(Storage.getMaterials());
    setQuizzes(Storage.getQuizzes());
    setFlashcards(Storage.getFlashcards());

    // Fetch live isolated user data from PostgreSQL / local resilient store
    refreshUserData();

    if (typeof window !== 'undefined') {
      if (window.innerWidth < 768) {
        setIsSidebarOpen(false);
      }
      if (window.location.search.includes('view=landing')) {
        setMode('landing');
      } else if (window.location.hash === '#app' || window.location.search.includes('view=app')) {
        setMode('app');
      }
    }
  }, []);

  // Keyboard shortcut Ctrl+B to toggle sidebar
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setIsSidebarOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // System Toast Alert helper
  const addToast = (
    type: 'success' | 'error' | 'warning' | 'info',
    title: string,
    message: string
  ) => {
    const newToast: ToastAlert = {
      id: `toast_${Date.now()}_${Math.random()}`,
      type,
      title,
      message,
    };
    setToasts((prev) => [...prev, newToast]);

    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== newToast.id));
    }, 4500);
  };

  const removeToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  // User Actions
  const handleLogin = (updatedUser: User) => {
    setUser(updatedUser);
    Storage.setUser(updatedUser);
    // Refresh user-specific data from database for this account
    refreshUserData();
  };

  const handleSignOut = async () => {
    await apiClient.logout();
    Storage.clearWorkspaceData();
    const guestUser: User = {
      id: 'guest_student',
      name: 'Student User',
      email: 'student@university.edu',
      major: 'General Studies',
      targetWeeklyHours: 20,
      streakDays: 1,
    };
    setUser(guestUser);
    Storage.setUser(guestUser);
    setNotes([]);
    setTasks([]);
    setMaterials([]);
    setQuizzes([]);
    setFlashcards([]);
    setIsAuthOpen(false);
    router.push('/auth?signedOut=1');
  };

  // Notes Actions
  const handleSaveNote = async (note: Note) => {
    setNotes((prev) => {
      const exists = prev.some((n) => n.id === note.id);
      const updated = exists ? prev.map((n) => (n.id === note.id ? note : n)) : [note, ...prev];
      Storage.setNotes(updated);
      return updated;
    });

    if (!authStorage.getToken()) return;

    try {
      const saved = await apiClient.saveNote(note);
      if (saved && saved.id !== note.id) {
        setNotes((prev) => {
          const updated = prev.map((n) => (n.id === note.id ? saved : n));
          Storage.setNotes(updated);
          return updated;
        });
      }
    } catch (err) {
      console.warn('Backend note sync notice:', err);
    }
  };

  const handleDeleteNote = async (noteId: string) => {
    setNotes((prev) => {
      const updated = prev.filter((n) => n.id !== noteId);
      Storage.setNotes(updated);
      return updated;
    });

    if (!authStorage.getToken()) return;

    try {
      await apiClient.deleteNote(noteId);
    } catch (err) {
      console.warn('Backend note delete notice:', err);
    }
  };

  // Tasks Actions
  const handleSaveTask = async (task: Task) => {
    setTasks((prev) => {
      const exists = prev.some((t) => t.id === task.id);
      const updated = exists ? prev.map((t) => (t.id === task.id ? task : t)) : [task, ...prev];
      Storage.setTasks(updated);
      return updated;
    });

    if (!authStorage.getToken()) return;

    try {
      const saved = await apiClient.saveTask(task);
      if (saved && saved.id !== task.id) {
        setTasks((prev) => {
          const updated = prev.map((t) => (t.id === task.id ? saved : t));
          Storage.setTasks(updated);
          return updated;
        });
      }
    } catch (err) {
      console.warn('Backend task sync notice:', err);
    }
  };

  const handleToggleTaskStatus = async (taskId: string) => {
    let toggledTask: Task | undefined;
    setTasks((prev) => {
      const updated = prev.map((t) => {
        if (t.id === taskId) {
          const nextStatus = t.status === 'completed' ? 'todo' : 'completed';
          toggledTask = {
            ...t,
            status: nextStatus as any,
            completedAt: nextStatus === 'completed' ? new Date().toISOString() : undefined,
          };
          return toggledTask;
        }
        return t;
      });
      Storage.setTasks(updated);
      return updated;
    });

    if (toggledTask && authStorage.getToken()) {
      try {
        const saved = await apiClient.saveTask(toggledTask);
        if (saved && saved.id !== toggledTask.id) {
          const oldId = toggledTask.id;
          setTasks((prev) => {
            const updated = prev.map((t) => (t.id === oldId ? saved : t));
            Storage.setTasks(updated);
            return updated;
          });
        }
      } catch (err) {
        console.warn('Backend task status update notice:', err);
      }
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    setTasks((prev) => {
      const updated = prev.filter((t) => t.id !== taskId);
      Storage.setTasks(updated);
      return updated;
    });

    if (!authStorage.getToken()) return;

    try {
      await apiClient.deleteTask(taskId);
    } catch (err) {
      console.warn('Backend task delete notice:', err);
    }
  };

  const handleAddTasksBatch = async (newTasks: Task[]) => {
    setTasks((prev) => {
      const updated = [...newTasks, ...prev];
      Storage.setTasks(updated);
      return updated;
    });

    if (!authStorage.getToken()) return;

    try {
      const savedTasks = await apiClient.saveTasksBatch(newTasks);
      setTasks((prev) => {
        const idMap = new Map(newTasks.map((orig, idx) => [orig.id, savedTasks[idx] || orig]));
        const updated = prev.map((t) => idMap.get(t.id) || t);
        Storage.setTasks(updated);
        return updated;
      });
    } catch (err) {
      console.warn('Backend batch tasks sync notice:', err);
    }
  };

  // Study Materials Actions
  const handleAddMaterial = async (material: StudyMaterial) => {
    setMaterials((prev) => {
      const exists = prev.some((m) => m.id === material.id);
      const updated = exists
        ? prev.map((m) => (m.id === material.id ? material : m))
        : [material, ...prev];
      Storage.setMaterials(updated);
      return updated;
    });

    if (!authStorage.getToken()) return;

    try {
      await apiClient.saveMaterial(material);
    } catch (err) {
      console.warn('Backend material sync notice:', err);
    }
  };

  const handleDeleteMaterial = async (matId: string) => {
    setMaterials((prev) => {
      const updated = prev.filter((m) => m.id !== matId);
      Storage.setMaterials(updated);
      return updated;
    });

    if (!authStorage.getToken()) return;

    try {
      await apiClient.deleteMaterial(matId);
    } catch (err) {
      console.warn('Backend material delete notice:', err);
    }
  };

  const handleUpdateMaterial = async (updatedMaterial: StudyMaterial) => {
    setMaterials((prev) => {
      const exists = prev.some((m) => m.id === updatedMaterial.id);
      const updated = exists
        ? prev.map((m) => (m.id === updatedMaterial.id ? updatedMaterial : m))
        : [updatedMaterial, ...prev];
      Storage.setMaterials(updated);
      return updated;
    });

    if (!authStorage.getToken()) return;

    try {
      await apiClient.saveMaterial(updatedMaterial);
    } catch (err) {
      console.warn('Backend material update notice:', err);
    }
  };

  // Quizzes & Flashcards
  const handleSaveQuiz = async (quiz: Quiz, materialId?: string | null) => {
    setQuizzes((prev) => {
      const exists = prev.some((q) => q.id === quiz.id);
      const updated = exists ? prev.map((q) => (q.id === quiz.id ? quiz : q)) : [quiz, ...prev];
      Storage.setQuizzes(updated);
      return updated;
    });

    if (!authStorage.getToken()) return;

    try {
      const saved = await apiClient.saveQuiz(quiz, materialId);
      if (saved && saved.id !== quiz.id) {
        setQuizzes((prev) => {
          const updated = prev.map((q) => (q.id === quiz.id ? saved : q));
          Storage.setQuizzes(updated);
          return updated;
        });
      }
    } catch (err) {
      console.warn('Backend quiz sync notice:', err);
    }
  };

  const handleSaveDeck = async (
    deck: FlashcardDeck,
    refs?: { noteId?: string; materialId?: string }
  ) => {
    setFlashcards((prev) => {
      const exists = prev.some((d) => d.id === deck.id);
      const updated = exists ? prev.map((d) => (d.id === deck.id ? deck : d)) : [deck, ...prev];
      Storage.setFlashcards(updated);
      return updated;
    });

    if (!authStorage.getToken()) return;

    try {
      const savedDeck = await apiClient.saveFlashcards(deck, refs);
      setFlashcards((prev) => {
        const updated = prev.map((d) => (d.id === deck.id ? savedDeck : d));
        Storage.setFlashcards(updated);
        return updated;
      });
    } catch (err) {
      console.warn('Backend flashcards sync notice:', err);
    }
  };

  // AI Content Hand-off
  const handleSetAIContent = (title: string, content: string) => {
    setAiInitialTitle(title);
    setAiInitialContent(content);
  };

  // Reset to Demo
  const handleResetData = () => {
    setUser(Storage.getUser());
    setNotes(Storage.getNotes());
    setTasks(Storage.getTasks());
    setMaterials(Storage.getMaterials());
    setQuizzes(Storage.getQuizzes());
    setFlashcards(Storage.getFlashcards());
  };

  // Handle global search submission
  const handleGlobalSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!globalSearch.trim()) return;
    setCurrentView('notes');
  };

  // If in Landing Mode, render the full AI Study Hub website interface (matching aistudyhub.org)
  if (mode === 'landing') {
    return (
      <>
        <AIStudyHubLanding
          onOpenApp={(view) => {
            if (view) setCurrentView(view);
            setMode('app');
          }}
          onOpenAuth={() => setIsAuthOpen(true)}
        />
        <AuthModal
          isOpen={isAuthOpen}
          currentUser={user}
          onClose={() => setIsAuthOpen(false)}
          onLogin={(updatedUser) => {
            handleLogin(updatedUser);
            setMode('app');
          }}
        />
        <ToastContainer toasts={toasts} onDismiss={removeToast} />
      </>
    );
  }

  // Theme Classes for the requested balanced "na hi jyada light na jyada dark"
  const themeClass =
    themeMode === 'soft'
      ? 'bg-[#21242d] text-[#e8ebf2]'
      : themeMode === 'dark'
      ? 'bg-[#121418] text-[#e0e3ea]'
      : 'bg-[#1a1d24] text-[#edf0f7]'; // default eye-care calm

  return (
    <div className="relative flex h-screen w-screen overflow-hidden bg-slate-950 text-slate-100 font-sans selection:bg-purple-500 selection:text-white">
      {/* Ambient background glows from aistudyhub.org */}
      <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-slate-950" aria-hidden="true">
        <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[1000px] h-[500px] bg-gradient-to-b from-indigo-600/15 via-purple-600/10 to-transparent blur-[120px] rounded-full pointer-events-none" />
        <div className="absolute -top-32 -left-20 w-[30rem] h-[30rem] bg-gradient-to-tr from-fuchsia-600/20 via-violet-600/15 to-indigo-500/15 rounded-full blur-3xl opacity-40 animate-pulse" />
        <div className="absolute top-1/3 -right-20 w-[28rem] h-[28rem] bg-gradient-to-b from-blue-600/15 via-cyan-500/15 to-violet-600/15 rounded-full blur-3xl opacity-30 animate-pulse [animation-delay:2s]" />
        <div className="absolute bottom-10 left-1/3 w-[22rem] h-[22rem] bg-gradient-to-tr from-purple-600/15 via-indigo-500/15 to-pink-500/15 rounded-full blur-3xl opacity-25 animate-pulse [animation-delay:4s]" />
        <div className="absolute inset-0 bg-[linear-gradient(to_right,#1e293b15_1px,transparent_1px),linear-gradient(to_bottom,#1e293b15_1px,transparent_1px)] bg-[size:4rem_4rem] [mask-image:radial-gradient(ellipse_60%_50%_at_50%_0%,#000_70%,transparent_100%)]" />
      </div>

      {/* 1. Left Modern Explorer Sidebar (Responsive Drawer on Mobile, Docked on Desktop) */}
      {isSidebarOpen && (
        <>
          <div
            onClick={() => setIsSidebarOpen(false)}
            className="fixed inset-0 z-30 bg-black/60 backdrop-blur-xs md:hidden"
            aria-hidden="true"
          />
          <div className="fixed inset-y-0 left-0 z-40 md:static md:z-10 flex h-full">
            <VSCodeExplorer
              currentView={currentView}
              onSelectView={(view) => {
                setCurrentView(view);
                if (typeof window !== 'undefined' && window.innerWidth < 768) {
                  setIsSidebarOpen(false);
                }
              }}
              notes={notes}
              tasks={tasks}
              materials={materials}
              onSelectNote={(n) => {
                handleSetAIContent(n.title, n.content);
                setCurrentView('notes');
                if (typeof window !== 'undefined' && window.innerWidth < 768) {
                  setIsSidebarOpen(false);
                }
              }}
              onSelectMaterial={(m) => {
                handleSetAIContent(m.name, m.fullText);
                setCurrentView('materials');
                if (typeof window !== 'undefined' && window.innerWidth < 768) {
                  setIsSidebarOpen(false);
                }
              }}
              onNewNote={() => setCurrentView('notes')}
              onNewTask={() => setCurrentView('tasks')}
              onUploadPDF={() => setCurrentView('materials')}
              onToggleSidebar={() => setIsSidebarOpen(false)}
            />
          </div>
        </>
      )}

      {/* 2. Main Content Workspace */}
      <main className="flex-1 flex flex-col h-full min-w-0 overflow-hidden bg-slate-950/40 backdrop-blur-sm">
        {/* Sleek Dark Header with Centered Pill Search Bar */}
        <header className="h-16 px-4 md:px-8 border-b border-slate-800/80 bg-slate-950/80 backdrop-blur-xl flex items-center justify-between gap-4 shrink-0 z-20">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setMode('landing')}
              title="View Marketing Landing Page"
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900/80 hover:bg-slate-800 text-xs font-semibold text-slate-300 hover:text-white border border-slate-800 transition-all shadow-sm"
            >
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-indigo-400 to-fuchsia-400 font-extrabold text-sm">✦</span>
              <span className="hidden sm:inline">Landing Page</span>
            </button>

            {!isSidebarOpen && (
              <button
                onClick={() => setIsSidebarOpen(true)}
                title="Open Sidebar (Ctrl+B)"
                className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-900 transition-colors border border-slate-800"
              >
                <PanelLeft className="w-4 h-4" />
              </button>
            )}

            <div className="hidden sm:flex items-center gap-2 text-xs text-slate-400">
              <span className="font-bold text-white tracking-tight">AI Study Hub</span>
              <span>/</span>
              <span className="capitalize bg-clip-text text-transparent bg-gradient-to-r from-indigo-400 to-fuchsia-400 font-semibold">
                {currentView.replace('ai-', 'AI ')}
              </span>
            </div>
          </div>

          {/* Centered Pill Search Bar */}
          <div className="flex-1 max-w-xl mx-2 md:mx-4">
            <form onSubmit={handleGlobalSearchSubmit} className="relative">
              <Search className="absolute left-4 top-2.5 w-4 h-4 text-slate-400" />
              <input
                type="text"
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                placeholder="Search notes, tasks, or ask AI anything..."
                className="w-full pl-11 pr-12 py-2 bg-slate-900/80 hover:bg-slate-900 focus:bg-slate-900 border border-slate-800 focus:border-indigo-500/60 rounded-full text-xs text-slate-100 placeholder-slate-400 focus:outline-none transition-all shadow-sm"
              />
              {globalSearch ? (
                <button
                  type="button"
                  onClick={() => setGlobalSearch('')}
                  className="absolute right-3.5 top-2.5 text-slate-400 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              ) : (
                <span className="absolute right-4 top-2.5 text-[10px] font-mono font-semibold text-slate-400 bg-slate-950 px-1.5 py-0.5 rounded border border-slate-800">
                  ⌘K
                </span>
              )}
            </form>
          </div>

          {/* Right Header Controls */}
          <div className="flex items-center gap-2.5 shrink-0">
            {/* Backend Connection Indicator */}
            {backendConnected !== null && (
              <div
                title={
                  backendConnected
                    ? 'Connected to Express Backend API'
                    : 'Backend server offline — using local browser storage'
                }
                className={`hidden md:flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                  backendConnected
                    ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300'
                    : 'bg-amber-500/10 border-amber-500/25 text-amber-300'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    backendConnected ? 'bg-emerald-400' : 'bg-amber-400'
                  }`}
                />
                <span>{backendConnected ? 'API Connected' : 'Local Mode'}</span>
              </div>
            )}

            {/* Streak Pill */}
            <div className="hidden lg:flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-amber-500/10 border border-amber-500/20 text-amber-300 text-xs font-semibold shadow-sm">
              <Flame className="w-3.5 h-3.5 text-amber-400" />
              <span>{user.streakDays || 7} Days</span>
            </div>

            {/* Settings */}
            <button
              onClick={() => setIsSettingsOpen(true)}
              title="Hub Settings & AI Keys"
              className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-900 border border-slate-800 transition-colors"
            >
              <Settings className="w-4 h-4" />
            </button>

            {/* User Profile Pill & Sign-Out Button */}
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setIsAuthOpen(true)}
                title="Account Settings"
                className="flex items-center gap-2 pl-2 pr-3 py-1 rounded-full bg-slate-900/80 hover:bg-slate-800 border border-slate-800 text-xs text-slate-200 transition-all shadow-sm"
              >
                <div className="w-6 h-6 rounded-full bg-gradient-to-tr from-indigo-500 to-fuchsia-500 flex items-center justify-center text-[10px] font-bold text-white shadow-sm overflow-hidden">
                  {(user?.name || 'Student').charAt(0)}
                </div>
                <span className="hidden sm:inline font-semibold">{(user?.name || 'Student').split(' ')[0]}</span>
              </button>

              {user.id !== 'guest_student' ? (
                <button
                  onClick={handleSignOut}
                  title="Sign Out of Workspace"
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-red-500/10 hover:bg-red-500/20 text-red-300 hover:text-red-200 border border-red-500/20 text-xs font-semibold transition-all shadow-sm"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Sign Out</span>
                </button>
              ) : (
                <button
                  onClick={() => router.push('/auth')}
                  title="Sign In or Register Student Account"
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-200 hover:text-white border border-indigo-500/30 text-xs font-semibold transition-all shadow-sm"
                >
                  <Sparkles className="w-3.5 h-3.5 text-fuchsia-400" />
                  <span className="hidden sm:inline">Sign In / Register</span>
                </button>
              )}
            </div>
          </div>
        </header>

        {/* View Router with Smooth Custom Scrollbar */}
        <div className="flex-1 overflow-y-auto custom-scrollbar">
          {currentView === 'dashboard' && (
            <DashboardView
              user={user}
              notes={notes}
              tasks={tasks}
              materials={materials}
              onSelectView={setCurrentView}
              onNewNote={() => setCurrentView('notes')}
              onNewTask={() => setCurrentView('tasks')}
              onUploadPDF={() => setCurrentView('materials')}
              onToggleTaskStatus={handleToggleTaskStatus}
              onSelectNote={(note) => {
                handleSetAIContent(note.title, note.content);
                setCurrentView('notes');
              }}
            />
          )}

          {currentView === 'notes' && (
            <NotesView
              notes={notes}
              onSaveNote={handleSaveNote}
              onDeleteNote={handleDeleteNote}
              onSelectView={setCurrentView}
              onSetAIContent={handleSetAIContent}
              onNotify={addToast}
            />
          )}

          {currentView === 'tasks' && (
            <TasksView
              tasks={tasks}
              onSaveTask={handleSaveTask}
              onDeleteTask={handleDeleteTask}
              onToggleStatus={handleToggleTaskStatus}
              onNotify={addToast}
            />
          )}

          {currentView === 'deadlines' && (
            <DeadlinesProgressView
              tasks={tasks}
              user={user}
              onToggleStatus={handleToggleTaskStatus}
            />
          )}

          {currentView === 'materials' && (
            <MaterialsView
              materials={materials}
              onAddMaterial={handleAddMaterial}
              onDeleteMaterial={handleDeleteMaterial}
              onUpdateMaterial={handleUpdateMaterial}
              onSelectView={setCurrentView}
              onSetAIContent={handleSetAIContent}
              onNotify={addToast}
            />
          )}

          {currentView === 'ai-summarizer' && (
            <AISummarizer
              notes={notes}
              materials={materials}
              initialTitle={aiInitialTitle}
              initialContent={aiInitialContent}
              onSaveAsNote={handleSaveNote}
              onNotify={addToast}
            />
          )}

          {currentView === 'ai-quiz' && (
            <AIQuizGenerator
              materials={materials}
              notes={notes}
              quizzes={quizzes}
              onSaveQuiz={handleSaveQuiz}
              onNotify={addToast}
            />
          )}

          {currentView === 'ai-flashcards' && (
            <AIFlashcards
              materials={materials}
              notes={notes}
              decks={flashcards}
              onSaveDeck={handleSaveDeck}
              onNotify={addToast}
            />
          )}

          {currentView === 'ai-assistant' && (
            <AIStudyAssistant
              materials={materials}
              notes={notes}
              initialDocumentTitle={aiInitialTitle}
              onNotify={addToast}
            />
          )}

          {currentView === 'ai-planner' && (
            <AITaskPlanner
              existingTasks={tasks}
              onAddTasks={handleAddTasksBatch}
              onSelectView={setCurrentView}
              onNotify={addToast}
            />
          )}
        </div>
      </main>

      {/* Auth & Profile Modal */}
      <AuthModal
        isOpen={isAuthOpen}
        currentUser={user}
        onClose={() => setIsAuthOpen(false)}
        onLogin={handleLogin}
        onSignOut={handleSignOut}
      />

      {/* Settings & API Key Modal */}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        onResetData={handleResetData}
        onNotify={addToast}
      />

      {/* Global Alerts & Toast System */}
      <ToastContainer toasts={toasts} onDismiss={removeToast} />
    </div>
  );
}
