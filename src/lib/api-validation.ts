import { NextRequest, NextResponse } from 'next/server';

const VALID_PRIORITIES = new Set(['low', 'medium', 'high']);
const VALID_TASK_STATUSES = new Set(['todo', 'in-progress', 'completed']);
const VALID_AI_ACTIONS = new Set([
  'summarize',
  'generateQuiz',
  'generateFlashcards',
  'chat',
  'planGoal',
]);

export function badRequest(message: string, details?: Record<string, string>) {
  return NextResponse.json(
    {
      success: false,
      error: message,
      ...(details ? { errors: details } : {}),
    },
    { status: 400 }
  );
}

export async function parseJsonBody(
  req: NextRequest
): Promise<{ ok: true; data: Record<string, any> } | { ok: false; response: NextResponse }> {
  try {
    const data = await req.json();
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return {
        ok: false,
        response: badRequest('Request body must be a valid JSON object.'),
      };
    }
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      response: badRequest('Invalid JSON payload in request body.'),
    };
  }
}

export function validateNoteInput(
  body: Record<string, any>,
  isPartial = false
): string | null {
  if (!isPartial || body.title !== undefined) {
    if (typeof body.title !== 'string' || body.title.trim().length === 0) {
      return 'Note title is required and must be a non-empty string.';
    }
    if (body.title.trim().length > 200) {
      return 'Note title cannot exceed 200 characters.';
    }
  }
  if (body.content !== undefined && typeof body.content !== 'string') {
    return 'Note content must be a string.';
  }
  if (typeof body.content === 'string' && body.content.length > 100_000) {
    return 'Note content cannot exceed 100,000 characters.';
  }
  if (body.category !== undefined && (typeof body.category !== 'string' || body.category.trim().length > 60)) {
    return 'Note category must be a string up to 60 characters.';
  }
  if (body.priority !== undefined && !VALID_PRIORITIES.has(body.priority)) {
    return 'Priority must be one of: low, medium, high.';
  }
  if (body.tags !== undefined && (!Array.isArray(body.tags) || body.tags.some((t) => typeof t !== 'string'))) {
    return 'Tags must be an array of strings.';
  }
  return null;
}

export function validateTaskInput(
  body: Record<string, any>,
  isPartial = false
): string | null {
  if (!isPartial || body.title !== undefined) {
    if (typeof body.title !== 'string' || body.title.trim().length === 0) {
      return 'Task title is required and must be a non-empty string.';
    }
    if (body.title.trim().length > 200) {
      return 'Task title cannot exceed 200 characters.';
    }
  }
  if (body.description !== undefined && typeof body.description !== 'string') {
    return 'Task description must be a string.';
  }
  if (body.priority !== undefined && !VALID_PRIORITIES.has(body.priority)) {
    return 'Priority must be one of: low, medium, high.';
  }
  if (body.status !== undefined && !VALID_TASK_STATUSES.has(body.status)) {
    return 'Status must be one of: todo, in-progress, completed.';
  }
  if (body.deadline !== undefined && body.deadline !== null && typeof body.deadline !== 'string') {
    return 'Deadline must be a valid ISO date string.';
  }
  return null;
}

export function validateQuizInput(body: Record<string, any>): string | null {
  if (typeof body.title !== 'string' || body.title.trim().length === 0) {
    return 'Quiz title is required.';
  }
  if (!Array.isArray(body.questions) || body.questions.length === 0) {
    return 'Quiz must include at least one question.';
  }
  for (const q of body.questions) {
    if (!q || typeof q.question !== 'string' || !Array.isArray(q.options) || q.options.length < 2) {
      return 'Each quiz question must include question text and at least 2 options.';
    }
  }
  return null;
}

export function validateFlashcardDeckInput(body: Record<string, any>): string | null {
  if (typeof body.title !== 'string' || body.title.trim().length === 0) {
    return 'Flashcard deck title is required.';
  }
  if (!Array.isArray(body.cards) || body.cards.length === 0) {
    return 'Flashcard deck must include at least one card.';
  }
  for (const c of body.cards) {
    if (!c || typeof c.term !== 'string' || typeof c.definition !== 'string') {
      return 'Each flashcard must include term and definition strings.';
    }
  }
  return null;
}

export function validateAiRequest(body: Record<string, any>): string | null {
  if (typeof body.action !== 'string' || !VALID_AI_ACTIONS.has(body.action)) {
    return `Invalid or missing AI action. Allowed actions: ${Array.from(VALID_AI_ACTIONS).join(', ')}.`;
  }
  if (!body.payload || typeof body.payload !== 'object' || Array.isArray(body.payload)) {
    return 'AI request requires a payload object.';
  }
  if (body.action === 'chat' && (typeof body.payload.query !== 'string' || !body.payload.query.trim())) {
    return 'Chat action requires a non-empty query string.';
  }
  if (body.action === 'planGoal' && (typeof body.payload.goal !== 'string' || !body.payload.goal.trim())) {
    return 'Task planner action requires a non-empty goal string.';
  }
  return null;
}
