import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth';
import { dbService } from '@/lib/db-service';
import { badRequest, parseJsonBody, validateTaskInput } from '@/lib/api-validation';

export const runtime = 'nodejs';

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = getAuthenticatedUser(req);
    const userId = session?.userId || 'user_default';
    const { id } = await params;

    const parsed = await parseJsonBody(req);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;

    const validationError = validateTaskInput(body, true);
    if (validationError) return badRequest(validationError);

    const existing = (await dbService.getTasks(userId)).find((t) => t.id === id);
    if (!existing) {
      return NextResponse.json({ error: 'Task not found' }, { status: 404 });
    }

    const task = await dbService.saveTask(userId, {
      ...existing,
      ...body,
      id,
      userId,
    });

    return NextResponse.json({ success: true, task });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to update task' },
      { status: 500 }
    );
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  return PUT(req, { params });
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = getAuthenticatedUser(req);
    const userId = session?.userId || 'user_default';
    const { id } = await params;

    await dbService.deleteTask(userId, id);
    return NextResponse.json({ success: true, message: 'Task deleted' });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to delete task' },
      { status: 500 }
    );
  }
}
