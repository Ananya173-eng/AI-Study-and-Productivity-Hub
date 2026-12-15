import {
  Note,
  Task,
  StudyMaterial,
  Quiz,
  QuizQuestion,
  FlashcardDeck,
  Flashcard,
  User,
  Priority,
  TaskStatus,
} from '@/types';
import { extractRelevantMaterialTags, isGenericOrNoisyTagList } from './material-tags';

const TOKEN_KEY = 'ai_study_hub_jwt_token';
const AUTH_USER_KEY = 'ai_study_hub_auth_user';

export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000'
).replace(/\/+$/, '');

function normalizePath(path: string): string {
  return path.startsWith('/') ? path : `/${path}`;
}

function apiUrl(path: string): string {
  return `${API_BASE_URL}${normalizePath(path)}`;
}

function isCrossOriginBackend(): boolean {
  if (typeof window === 'undefined' || !API_BASE_URL) return false;
  try {
    return new URL(API_BASE_URL).origin !== window.location.origin;
  } catch {
    return false;
  }
}

async function fetchApi(path: string, options: RequestInit = {}): Promise<Response> {
  const normalized = normalizePath(path);
  try {
    return await fetch(apiUrl(normalized), options);
  } catch (err) {
    // Fall back to same-origin Next.js API routes if the standalone Express backend is unreachable
    if (isCrossOriginBackend()) {
      try {
        return await fetch(normalized, options);
      } catch {
        // Fall through to surface a clear connectivity message
      }
    }
    const reason = err instanceof Error && err.message ? ` (${err.message})` : '';
    throw new Error(
      `Unable to connect to API server at ${API_BASE_URL}${reason}. Please make sure the backend server is running.`
    );
  }
}

export const authStorage = {
  getToken(): string {
    if (typeof window === 'undefined') return '';
    return localStorage.getItem(TOKEN_KEY) || '';
  },
  setToken(token: string) {
    if (typeof window === 'undefined') return;
    localStorage.setItem(TOKEN_KEY, token);
  },
  removeToken() {
    if (typeof window === 'undefined') return;
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(AUTH_USER_KEY);
  },
  getCachedUser(): User | null {
    if (typeof window === 'undefined') return null;
    try {
      const raw = localStorage.getItem(AUTH_USER_KEY);
      return raw ? (JSON.parse(raw) as User) : null;
    } catch {
      return null;
    }
  },
  setCachedUser(user: User) {
    if (typeof window === 'undefined') return;
    localStorage.setItem(AUTH_USER_KEY, JSON.stringify(user));
  },
};

function isClientGeneratedId(id: string | undefined, prefixes: string[]): boolean {
  if (!id) return true;
  return prefixes.some((prefix) => id.startsWith(prefix));
}

function extractErrorMessage(result: any, fallback: string): string {
  if (!result || typeof result !== 'object') return fallback;

  if (result.errors && typeof result.errors === 'object') {
    const fieldErrors = result.errors.fieldErrors || result.errors;
    if (fieldErrors && typeof fieldErrors === 'object') {
      for (const value of Object.values(fieldErrors)) {
        if (Array.isArray(value) && value.length > 0 && typeof value[0] === 'string') {
          return value[0];
        }
      }
    }
    if (Array.isArray(result.errors.formErrors) && result.errors.formErrors.length > 0) {
      return result.errors.formErrors[0];
    }
  }

  return result.message || result.error || fallback;
}

async function fetchWithAuth(path: string, options: RequestInit = {}) {
  const token = authStorage.getToken();
  const headers = new Headers(options.headers || {});

  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  return fetchApi(path, {
    ...options,
    headers,
  });
}

// --- Schema Mappers (Backend Prisma <-> Frontend Types) ---

function mapBackendNote(raw: any, fallback?: Partial<Note>): Note {
  return {
    id: raw.id,
    userId: raw.userId || fallback?.userId || 'user_default',
    title: raw.title || fallback?.title || 'Untitled Note',
    content: raw.content ?? fallback?.content ?? '',
    category: raw.category || fallback?.category || 'General',
    tags: Array.isArray(raw.tags)
      ? raw.tags
      : Array.isArray(fallback?.tags)
        ? fallback.tags
        : [],
    priority: (raw.priority || fallback?.priority || 'medium') as Priority,
    createdAt: raw.createdAt || fallback?.createdAt || new Date().toISOString(),
    updatedAt: raw.updatedAt || raw.createdAt || new Date().toISOString(),
  };
}

function toBackendTaskStatus(status?: string): 'TODO' | 'IN_PROGRESS' | 'COMPLETED' {
  switch (status) {
    case 'completed':
    case 'COMPLETED':
      return 'COMPLETED';
    case 'in-progress':
    case 'IN_PROGRESS':
      return 'IN_PROGRESS';
    default:
      return 'TODO';
  }
}

function fromBackendTaskStatus(status?: string): TaskStatus {
  switch (status) {
    case 'COMPLETED':
    case 'completed':
      return 'completed';
    case 'IN_PROGRESS':
    case 'in-progress':
      return 'in-progress';
    default:
      return 'todo';
  }
}

function toBackendPriority(priority?: string): 'LOW' | 'MEDIUM' | 'HIGH' {
  switch (priority) {
    case 'high':
    case 'HIGH':
      return 'HIGH';
    case 'low':
    case 'LOW':
      return 'LOW';
    default:
      return 'MEDIUM';
  }
}

function fromBackendPriority(priority?: string): Priority {
  switch (priority) {
    case 'HIGH':
    case 'high':
      return 'high';
    case 'LOW':
    case 'low':
      return 'low';
    default:
      return 'medium';
  }
}

function toIsoDatetimeOrNull(value?: string | null): string | null {
  if (!value || !value.trim()) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

function mapBackendTask(raw: any, fallback?: Partial<Task>): Task {
  const status = fromBackendTaskStatus(raw.status);
  return {
    id: raw.id,
    userId: raw.userId || fallback?.userId || 'user_default',
    title: raw.title || fallback?.title || 'Untitled Task',
    description: raw.description ?? fallback?.description ?? '',
    category: raw.category || fallback?.category || 'General',
    priority: fromBackendPriority(raw.priority),
    status,
    deadline: raw.deadline || fallback?.deadline || new Date().toISOString(),
    createdAt: raw.createdAt || fallback?.createdAt || new Date().toISOString(),
    completedAt:
      status === 'completed'
        ? raw.completedAt || raw.updatedAt || fallback?.completedAt || new Date().toISOString()
        : undefined,
  };
}

function mapBackendMaterial(raw: any, fallback?: Partial<StudyMaterial>): StudyMaterial {
  const fullText = raw.extractedText ?? raw.fullText ?? fallback?.fullText ?? '';
  const name = raw.title || raw.name || raw.fileName || fallback?.name || 'Study Material';
  const originalName = raw.fileName || raw.originalName || fallback?.originalName || name;
  const fileSize = raw.fileSize ?? fallback?.fileSize ?? 0;

  let fileSizeFormatted = raw.fileSizeFormatted || fallback?.fileSizeFormatted;
  if (!fileSizeFormatted) {
    if (fileSize > 0) {
      const k = 1024;
      const sizes = ['Bytes', 'KB', 'MB', 'GB'];
      const i = Math.floor(Math.log(fileSize) / Math.log(k));
      fileSizeFormatted = `${parseFloat((fileSize / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
    } else if (fullText) {
      fileSizeFormatted = `${Math.max(1, Math.round(fullText.length / 1024))} KB text`;
    } else {
      fileSizeFormatted = 'Stored on backend';
    }
  }

  return {
    id: raw.id,
    userId: raw.userId || fallback?.userId || 'user_default',
    name,
    originalName,
    fileSize,
    fileSizeFormatted,
    mimeType: raw.mimeType || fallback?.mimeType || 'application/pdf',
    uploadDate: raw.createdAt || raw.uploadDate || fallback?.uploadDate || new Date().toISOString(),
    textSnippet:
      fallback?.textSnippet ||
      (fullText
        ? fullText.slice(0, 220) + (fullText.length > 220 ? '...' : '')
        : 'Stored in backend database'),
    fullText,
    pageCount:
      fallback?.pageCount ||
      Math.max(1, (fullText.match(/\[Page\s+\d+/gi) || []).length || 1),
    pages: fallback?.pages,
    tags:
      Array.isArray(raw.tags) && !isGenericOrNoisyTagList(raw.tags)
        ? raw.tags
        : Array.isArray(fallback?.tags) && !isGenericOrNoisyTagList(fallback.tags)
          ? fallback.tags
          : extractRelevantMaterialTags(name, fullText),
    isAnalyzed: Boolean(fullText),
    fileUrl: (() => {
      const url = raw.fileUrl || fallback?.fileUrl;
      if (!url) return undefined;
      if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('/')) {
        return url;
      }
      return `${API_BASE_URL}/uploads/${encodeURIComponent(url)}`;
    })(),
    contentHash: fallback?.contentHash,
    isVisualOnly: fallback?.isVisualOnly,
    needsVisionOcr: fallback?.needsVisionOcr,
  };
}

function mapBackendQuiz(raw: any, fallback?: Partial<Quiz>): Quiz {
  const rawQuestions = Array.isArray(raw.questions) ? raw.questions : fallback?.questions || [];
  const questions: QuizQuestion[] = rawQuestions.map((q: any, index: number) => {
    const options: string[] = Array.isArray(q.options) ? q.options : [];
    let correctAnswerIndex =
      typeof q.correctAnswerIndex === 'number' ? q.correctAnswerIndex : -1;

    if (correctAnswerIndex < 0 && typeof q.correctAnswer === 'string') {
      correctAnswerIndex = options.indexOf(q.correctAnswer);
    }

    return {
      id: q.id || `q_${raw.id || 'quiz'}_${index}`,
      question: q.question || '',
      options,
      correctAnswerIndex: correctAnswerIndex >= 0 ? correctAnswerIndex : 0,
      explanation: q.explanation || '',
    };
  });

  return {
    id: raw.id,
    title: raw.title || fallback?.title || 'Untitled Quiz',
    sourceType: fallback?.sourceType || (raw.materialId ? 'material' : 'topic'),
    sourceTitle: fallback?.sourceTitle || raw.title || 'Saved Quiz',
    questions,
    createdAt: raw.createdAt || fallback?.createdAt || new Date().toISOString(),
    bestScore: fallback?.bestScore,
  };
}

export interface AISummaryResponse {
  summary: string;
  length: 'short' | 'medium' | 'detailed';
  provider?: string;
  message?: string;
}

export interface StudyAssistantResponse {
  question: string;
  answer: string;
  materialId: string;
  materialTitle: string;
  provider?: string;
  message?: string;
}

export const apiClient = {
  // Authentication
  async register(data: {
    name: string;
    email: string;
    password: string;
    major?: string;
    targetWeeklyHours?: number;
  }): Promise<{ user: User; token: string }> {
    const res = await fetchApi('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: data.name,
        email: data.email,
        password: data.password,
        ...(data.major ? { major: data.major } : {}),
        ...(data.targetWeeklyHours ? { targetWeeklyHours: data.targetWeeklyHours } : {}),
      }),
    });

    const result = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(extractErrorMessage(result, 'Registration failed'));
    }

    const payload = result.data ?? result;
    const rawUser = payload.user || {};
    const user: User = {
      id: rawUser.id,
      name: rawUser.name || data.name,
      email: rawUser.email || data.email,
      major: data.major || 'Computer Science & AI',
      targetWeeklyHours: data.targetWeeklyHours || 25,
      streakDays: 1,
    };

    if (payload.token) {
      authStorage.setToken(payload.token);
      authStorage.setCachedUser(user);
    }
    return { user, token: payload.token };
  },

  async login(data: { email: string; password: string }): Promise<{ user: User; token: string }> {
    const res = await fetchApi('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });

    const result = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(extractErrorMessage(result, 'Login failed'));
    }

    const payload = result.data ?? result;
    const rawUser = payload.user || {};
    const cached = authStorage.getCachedUser();
    const user: User = {
      id: rawUser.id,
      name: rawUser.name || data.email.split('@')[0],
      email: rawUser.email || data.email,
      major:
        cached && cached.id === rawUser.id
          ? cached.major
          : 'Computer Science & AI',
      targetWeeklyHours:
        cached && cached.id === rawUser.id ? cached.targetWeeklyHours : 25,
      streakDays: cached && cached.id === rawUser.id ? cached.streakDays : 1,
    };

    if (payload.token) {
      authStorage.setToken(payload.token);
      authStorage.setCachedUser(user);
    }
    return { user, token: payload.token };
  },

  async getCurrentUser(): Promise<User | null> {
    if (!authStorage.getToken()) return null;

    try {
      const res = await fetchWithAuth('/api/auth/me');
      if (res.status === 401) {
        authStorage.removeToken();
        return null;
      }
      if (!res.ok) return null;

      const data = await res.json();
      const userId = data.user?.id || data.userId;
      if (!userId) return null;

      const cached = authStorage.getCachedUser();
      if (data.user) {
        const merged: User = { ...cached, ...data.user };
        authStorage.setCachedUser(merged);
        return merged;
      }

      if (cached && cached.id === userId) {
        return cached;
      }

      return {
        id: userId,
        name: cached?.name || 'Student User',
        email: cached?.email || 'student@university.edu',
        major: cached?.major || 'Computer Science & AI',
        targetWeeklyHours: cached?.targetWeeklyHours || 25,
        streakDays: cached?.streakDays || 1,
      };
    } catch {
      return null;
    }
  },

  async logout(): Promise<void> {
    authStorage.removeToken();
  },

  // Notes
  async getNotes(): Promise<Note[]> {
    const res = await fetchWithAuth('/api/notes');
    if (!res.ok) throw new Error('Failed to fetch notes');
    const data = await res.json();
    const list = data.data || data.notes || [];
    return Array.isArray(list) ? list.map((n: any) => mapBackendNote(n)) : [];
  },

  async saveNote(note: Note): Promise<Note> {
    const body = {
      title: note.title,
      content: note.content ?? '',
      category: note.category || 'General',
    };

    const isNew = isClientGeneratedId(note.id, ['note_']);
    let res = await fetchWithAuth(isNew ? '/api/notes' : `/api/notes/${note.id}`, {
      method: isNew ? 'POST' : 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    if (!isNew && res.status === 404) {
      res = await fetchWithAuth('/api/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(extractErrorMessage(data, 'Failed to save note'));
    }

    return mapBackendNote(data.data || data.note || note, note);
  },

  async deleteNote(id: string): Promise<void> {
    if (isClientGeneratedId(id, ['note_'])) return;
    const res = await fetchWithAuth(`/api/notes/${id}`, { method: 'DELETE' });
    if (!res.ok && res.status !== 404) {
      throw new Error('Failed to delete note');
    }
  },

  // Tasks
  async getTasks(): Promise<Task[]> {
    const res = await fetchWithAuth('/api/tasks');
    if (!res.ok) throw new Error('Failed to fetch tasks');
    const data = await res.json();
    const list = data.data || data.tasks || [];
    return Array.isArray(list) ? list.map((t: any) => mapBackendTask(t)) : [];
  },

  async saveTask(task: Task): Promise<Task> {
    const body = {
      title: task.title,
      description: task.description ?? '',
      status: toBackendTaskStatus(task.status),
      priority: toBackendPriority(task.priority),
      deadline: toIsoDatetimeOrNull(task.deadline),
    };

    const isNew = isClientGeneratedId(task.id, ['task_']);
    let res = await fetchWithAuth(isNew ? '/api/tasks' : `/api/tasks/${task.id}`, {
      method: isNew ? 'POST' : 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    if (!isNew && res.status === 404) {
      res = await fetchWithAuth('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(extractErrorMessage(data, 'Failed to save task'));
    }

    return mapBackendTask(data.data || data.task || task, task);
  },

  async saveTasksBatch(tasks: Task[]): Promise<Task[]> {
    return Promise.all(tasks.map((t) => apiClient.saveTask(t)));
  },

  async deleteTask(id: string): Promise<void> {
    if (isClientGeneratedId(id, ['task_'])) return;
    const res = await fetchWithAuth(`/api/tasks/${id}`, { method: 'DELETE' });
    if (!res.ok && res.status !== 404) {
      throw new Error('Failed to delete task');
    }
  },

  // Study Materials
  async getMaterials(): Promise<StudyMaterial[]> {
    const res = await fetchWithAuth('/api/materials');
    if (!res.ok) throw new Error('Failed to fetch materials');
    const data = await res.json();
    const summaries: any[] = data.data || data.materials || [];
    if (!Array.isArray(summaries)) return [];

    // List endpoint omits extractedText; fetch full material details so AI/preview features work
    const detailed = await Promise.all(
      summaries.map(async (item) => {
        try {
          const detailRes = await fetchWithAuth(`/api/materials/${item.id}`);
          if (detailRes.ok) {
            const detailJson = await detailRes.json();
            return mapBackendMaterial(detailJson.data || item);
          }
        } catch {}
        return mapBackendMaterial(item);
      })
    );

    return detailed;
  },

  async getMaterialById(id: string): Promise<StudyMaterial> {
    const res = await fetchWithAuth(`/api/materials/${id}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(extractErrorMessage(data, 'Failed to fetch material'));
    }
    return mapBackendMaterial(data.data || data);
  },

  async uploadMaterial(
    file: File,
    tags: string[] = [],
    title?: string
  ): Promise<StudyMaterial> {
    const formData = new FormData();
    formData.append('file', file);
    if (title?.trim()) {
      formData.append('title', title.trim());
    }

    const res = await fetchWithAuth('/api/materials', {
      method: 'POST',
      body: formData,
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(extractErrorMessage(data, 'Failed to upload material'));
    }

    const created = data.data || data.material;
    if (created?.id) {
      try {
        const full = await apiClient.getMaterialById(created.id);
        return {
          ...full,
          fileSize: file.size,
          tags: tags.length > 0 ? tags : full.tags,
        };
      } catch {}
    }

    return mapBackendMaterial(created, {
      fileSize: file.size,
      tags,
    });
  },

  async saveMaterial(material: StudyMaterial): Promise<StudyMaterial> {
    // Express backend creates materials via multipart upload; return as-is if already synced
    return material;
  },

  async reextractMaterial(
    id: string,
    meta?: { name?: string; originalName?: string; fileUrl?: string; preferVisionOcr?: boolean }
  ): Promise<StudyMaterial> {
    if (!isClientGeneratedId(id, ['mat_'])) {
      try {
        return await apiClient.getMaterialById(id);
      } catch {}
    }
    const res = await fetch(`/api/materials/${id}/re-extract`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(meta || {}),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Failed to re-extract document');
    }
    const data = await res.json();
    return data.material;
  },

  async deleteMaterial(id: string): Promise<void> {
    if (isClientGeneratedId(id, ['mat_'])) return;
    const res = await fetchWithAuth(`/api/materials/${id}`, { method: 'DELETE' });
    if (!res.ok && res.status !== 404) {
      throw new Error('Failed to delete material');
    }
  },

  // Quizzes
  async getQuizzes(): Promise<Quiz[]> {
    const res = await fetchWithAuth('/api/quizzes');
    if (!res.ok) throw new Error('Failed to fetch quizzes');
    const data = await res.json();
    const summaries: any[] = data.data || data.quizzes || [];
    if (!Array.isArray(summaries)) return [];

    // List endpoint omits questions; fetch full quiz details for each quiz
    const detailed = await Promise.all(
      summaries.map(async (item) => {
        try {
          const detailRes = await fetchWithAuth(`/api/quizzes/${item.id}`);
          if (detailRes.ok) {
            const detailJson = await detailRes.json();
            return mapBackendQuiz(detailJson.data || item);
          }
        } catch {}
        return mapBackendQuiz(item);
      })
    );

    return detailed;
  },

  async saveQuiz(quiz: Quiz, materialId?: string | null): Promise<Quiz> {
    const formattedQuestions = (quiz.questions || []).map((q) => {
      const options = Array.isArray(q.options) && q.options.length >= 2 ? q.options : ['Option A', 'Option B'];
      const correctAnswer = options[q.correctAnswerIndex] ?? options[0];
      return {
        question: q.question,
        options,
        correctAnswer,
        ...(q.explanation ? { explanation: q.explanation } : {}),
      };
    });

    const isNew = isClientGeneratedId(quiz.id, ['quiz_']);
    const createBody: Record<string, any> = {
      title: quiz.title,
      questions: formattedQuestions,
    };
    if (materialId && !isClientGeneratedId(materialId, ['mat_'])) {
      createBody.materialId = materialId;
    }

    let res = await fetchWithAuth(isNew ? '/api/quizzes' : `/api/quizzes/${quiz.id}`, {
      method: isNew ? 'POST' : 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        isNew
          ? createBody
          : { title: quiz.title, questions: formattedQuestions }
      ),
    });

    if (!isNew && res.status === 404) {
      res = await fetchWithAuth('/api/quizzes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(createBody),
      });
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(extractErrorMessage(data, 'Failed to save quiz'));
    }

    return mapBackendQuiz(data.data || data.quiz || quiz, quiz);
  },

  async deleteQuiz(id: string): Promise<void> {
    if (isClientGeneratedId(id, ['quiz_'])) return;
    const res = await fetchWithAuth(`/api/quizzes/${id}`, { method: 'DELETE' });
    if (!res.ok && res.status !== 404) {
      throw new Error('Failed to delete quiz');
    }
  },

  // Flashcards (Backend stores individual cards; group into FlashcardDeck[] for UI)
  async getFlashcards(): Promise<FlashcardDeck[]> {
    const res = await fetchWithAuth('/api/flashcards');
    if (!res.ok) throw new Error('Failed to fetch flashcards');
    const data = await res.json();
    const rawCards: any[] = data.flashcards || data.data || [];
    if (!Array.isArray(rawCards) || rawCards.length === 0) return [];

    // If already shaped as decks, return directly
    if (Array.isArray(rawCards[0]?.cards)) {
      return rawCards as FlashcardDeck[];
    }

    const groups = new Map<string, FlashcardDeck>();
    for (const c of rawCards) {
      const groupKey = c.materialId
        ? `material_${c.materialId}`
        : c.noteId
          ? `note_${c.noteId}`
          : 'general_deck';

      if (!groups.has(groupKey)) {
        groups.set(groupKey, {
          id: `deck_${groupKey}`,
          title: c.materialId
            ? 'Material Flashcards'
            : c.noteId
              ? 'Note Flashcards'
              : 'Study Flashcards',
          sourceType: c.materialId ? 'material' : c.noteId ? 'note' : 'custom',
          sourceTitle: c.materialId || c.noteId || 'Backend Library',
          cards: [],
          createdAt: c.createdAt || new Date().toISOString(),
        });
      }

      const card: Flashcard = {
        id: c.id,
        term: c.front,
        definition: c.back,
      };
      groups.get(groupKey)!.cards.push(card);
    }

    return Array.from(groups.values());
  },

  async saveFlashcards(
    deck: FlashcardDeck,
    refs?: { noteId?: string; materialId?: string }
  ): Promise<FlashcardDeck> {
    const noteId =
      refs?.noteId && !isClientGeneratedId(refs.noteId, ['note_']) ? refs.noteId : undefined;
    const materialId =
      refs?.materialId && !isClientGeneratedId(refs.materialId, ['mat_'])
        ? refs.materialId
        : undefined;

    const savedCards: Flashcard[] = [];
    for (const card of deck.cards) {
      const isNew = isClientGeneratedId(card.id, ['fc_', 'deck_']);
      const res = await fetchWithAuth(isNew ? '/api/flashcards' : `/api/flashcards/${card.id}`, {
        method: isNew ? 'POST' : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          front: card.term,
          back: card.definition,
          ...(noteId ? { noteId } : {}),
          ...(materialId ? { materialId } : {}),
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(extractErrorMessage(data, 'Failed to save flashcard'));
      }

      const saved = data.flashcard || data.data || {};
      savedCards.push({
        ...card,
        id: saved.id || card.id,
        term: saved.front || card.term,
        definition: saved.back || card.definition,
      });
    }

    return {
      ...deck,
      cards: savedCards,
    };
  },

  async deleteFlashcards(id: string): Promise<void> {
    if (isClientGeneratedId(id, ['deck_', 'fc_'])) return;
    const res = await fetchWithAuth(`/api/flashcards/${id}`, { method: 'DELETE' });
    if (!res.ok && res.status !== 404) {
      throw new Error('Failed to delete flashcard');
    }
  },

  // AI Summarizer (Express Backend)
  async summarizeText(
    text: string,
    length: 'short' | 'medium' | 'detailed' = 'medium'
  ): Promise<AISummaryResponse> {
    const res = await fetchWithAuth('/api/ai-summarizer/text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: text.slice(0, 50000), length }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(extractErrorMessage(data, 'Failed to summarize text'));
    }
    return data.data;
  },

  async summarizeNote(
    noteId: string,
    length: 'short' | 'medium' | 'detailed' = 'medium'
  ): Promise<AISummaryResponse> {
    const res = await fetchWithAuth('/api/ai-summarizer/note', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ noteId, length }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(extractErrorMessage(data, 'Failed to summarize note'));
    }
    return data.data;
  },

  async summarizeMaterial(
    materialId: string,
    length: 'short' | 'medium' | 'detailed' = 'medium'
  ): Promise<AISummaryResponse> {
    const res = await fetchWithAuth('/api/ai-summarizer/material', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ materialId, length }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(extractErrorMessage(data, 'Failed to summarize material'));
    }
    return data.data;
  },

  // AI Study Assistant (Express Backend)
  async askStudyAssistant(input: {
    question: string;
    materialId: string;
    conversationId?: string;
  }): Promise<StudyAssistantResponse> {
    const res = await fetchWithAuth('/api/study-assistant/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(extractErrorMessage(data, 'Failed to get answer from Study Assistant'));
    }
    return data.data;
  },

  // Health & Dashboard Statistics
  async getHealth(): Promise<{ success: boolean; message: string }> {
    const res = await fetch(apiUrl('/api/health'));
    if (!res.ok) {
      throw new Error('Backend health check failed');
    }
    return res.json();
  },

  async getDashboardStats(): Promise<{
    statistics: {
      totalNotes: number;
      totalTasks: number;
      completedTasks: number;
      inProgressTasks: number;
      todoTasks: number;
      completionPercentage: number;
    };
    upcomingDeadlines: Array<{
      id: string;
      title: string;
      deadline: string | null;
      status: string;
      priority: string;
    }>;
  }> {
    const res = await fetchWithAuth('/api/dashboard');
    if (!res.ok) throw new Error('Failed to fetch dashboard stats');
    const data = await res.json();
    return data.data;
  },
};
