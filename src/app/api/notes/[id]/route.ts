import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth';
import { dbService } from '@/lib/db-service';
import { badRequest, parseJsonBody, validateNoteInput } from '@/lib/api-validation';

export const runtime = 'nodejs';

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = getAuthenticatedUser(req);
    const userId = session?.userId || 'user_default';
    const { id } = await params;

    if (!id) {
      return NextResponse.json({ error: 'Note ID required' }, { status: 400 });
    }

    const parsed = await parseJsonBody(req);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;

    const validationError = validateNoteInput(body, true);
    if (validationError) return badRequest(validationError);

    const existing = (await dbService.getNotes(userId)).find((n) => n.id === id);
    if (!existing) {
      return NextResponse.json({ error: 'Note not found' }, { status: 404 });
    }

    const saved = await dbService.saveNote(userId, {
      ...existing,
      ...body,
      id,
      userId,
      updatedAt: new Date().toISOString(),
    });

    return NextResponse.json({ success: true, note: saved });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to update note' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = getAuthenticatedUser(req);
    const userId = session?.userId || 'user_default';
    const { id } = await params;

    if (!id) {
      return NextResponse.json({ error: 'Note ID required' }, { status: 400 });
    }

    await dbService.deleteNote(userId, id);

    try {
      const { vectorStore } = await import('@/lib/rag/vector-store');
      await vectorStore.deleteDocument(userId, id);
    } catch {}

    return NextResponse.json({ success: true, message: 'Note deleted' });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to delete note' },
      { status: 500 }
    );
  }
}
