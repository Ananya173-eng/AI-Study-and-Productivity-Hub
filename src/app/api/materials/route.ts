import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { getAuthenticatedUser } from '@/lib/auth';
import { dbService } from '@/lib/db-service';
import { uploadToStorage } from '@/lib/s3';
import { parsePdfBuffer } from '@/lib/pdf-parser';
import { StudyMaterial } from '@/types';

export const runtime = 'nodejs';
export const maxDuration = 300;

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

// GET all study materials for current authenticated user
export async function GET(req: NextRequest) {
  try {
    const session = getAuthenticatedUser(req);
    const userId = session?.userId || 'user_default';

    const materials = await dbService.getMaterials(userId);
    return NextResponse.json({ success: true, materials });
  } catch (err: any) {
    console.error('Error fetching materials:', err);
    return NextResponse.json(
      { error: err?.message || 'Failed to fetch materials' },
      { status: 500 }
    );
  }
}

// POST upload file to S3-compatible storage + parse text + save in PostgreSQL
export async function POST(req: NextRequest) {
  try {
    const session = getAuthenticatedUser(req);
    const userId = session?.userId || 'user_default';

    const contentType = req.headers.get('content-type') || '';

    // If client sends JSON directly (e.g. updating or adding extracted material)
    if (contentType.includes('application/json')) {
      const body = await req.json();
      const materialId = body.id || `mat_${Date.now()}`;
      const matToSave: StudyMaterial = {
        id: materialId,
        userId,
        name: body.name || 'Untitled Document',
        originalName: body.originalName || body.name || 'Untitled Document',
        fileSize: body.fileSize || 0,
        fileSizeFormatted: body.fileSizeFormatted || formatBytes(body.fileSize || 0),
        mimeType: body.mimeType || 'application/pdf',
        uploadDate: body.uploadDate || new Date().toISOString(),
        textSnippet: body.textSnippet || '',
        fullText: body.fullText || '',
        pageCount: body.pageCount || 1,
        tags: Array.isArray(body.tags) ? body.tags : [],
        isAnalyzed: Boolean(body.isAnalyzed),
        isVisualOnly: Boolean(body.isVisualOnly),
        needsVisionOcr: Boolean(body.needsVisionOcr),
        contentHash: body.contentHash,
        ...(body.fileUrl ? { fileUrl: body.fileUrl } : {}),
        ...(body.s3Key ? { s3Key: body.s3Key } : {}),
      } as StudyMaterial;

      const saved = await dbService.saveMaterial(userId, matToSave);

      // Index material in semantic vector store for RAG
      try {
        const { vectorStore } = await import('@/lib/rag/vector-store');
        if (Array.isArray(body.pages) && body.pages.length > 0) {
          await vectorStore.indexPdfDocument(userId, matToSave.id, matToSave.name, body.pages);
        } else {
          await vectorStore.indexGenericDocument(userId, matToSave.id, matToSave.name, 'pdf', matToSave.fullText);
        }
      } catch (vecErr) {
        console.warn('Vector indexing notice:', vecErr);
      }

      return NextResponse.json(
        {
          success: true,
          material: {
            ...saved,
            ...(Array.isArray(body.pages) ? { pages: body.pages } : {}),
          },
        },
        { status: 201 }
      );
    }

    // Multipart form file upload
    const formData = await req.formData();
    const file = formData.get('file') as File | null;
    const customTags = (formData.get('tags') as string | null) || '';

    if (!file) {
      return NextResponse.json({ error: 'No file uploaded' }, { status: 400 });
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    // 1. Calculate SHA-256 hash for content-based duplicate detection
    const hash = crypto.createHash('sha256').update(buffer).digest('hex');

    // 2. Upload file to S3-compatible storage (or resilient local fallback)
    const storageResult = await uploadToStorage({
      buffer,
      fileName: file.name,
      contentType: file.type || 'application/pdf',
      userId,
    });

    if (formData.get('saveFileOnly') === 'true') {
      return NextResponse.json(
        {
          success: true,
          fileUrl: storageResult.url,
          s3Key: storageResult.key,
          storageType: storageResult.isS3 ? 'S3-compatible' : 'Local Fallback',
        },
        { status: 201 }
      );
    }

    // 3. Extract text from PDF using unified parsePdfBuffer
    const extracted = await parsePdfBuffer(buffer, file.name);

    // 4. Save to PostgreSQL via Prisma
    const materialId = `mat_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const parsedTags = customTags
      ? customTags.split(',').map((t) => t.trim()).filter(Boolean)
      : ['PDF Document'];

    const newMaterial: StudyMaterial & { s3Key?: string; fileUrl?: string } = {
      id: materialId,
      userId,
      name: file.name,
      originalName: file.name,
      fileSize: file.size,
      fileSizeFormatted: formatBytes(file.size),
      mimeType: file.type || 'application/pdf',
      uploadDate: new Date().toISOString(),
      textSnippet: extracted.snippet,
      fullText: extracted.text,
      pageCount: extracted.pageCount,
      tags: parsedTags,
      isAnalyzed: true,
      contentHash: extracted.hash,
      s3Key: storageResult.key,
      fileUrl: storageResult.url,
    };

    const saved = await dbService.saveMaterial(userId, newMaterial as any);

    // Index PDF pages or extracted text in semantic vector store for RAG
    try {
      const { vectorStore } = await import('@/lib/rag/vector-store');
      if (extracted.pages && extracted.pages.length > 0) {
        await vectorStore.indexPdfDocument(userId, newMaterial.id, newMaterial.name, extracted.pages);
      } else {
        await vectorStore.indexGenericDocument(userId, newMaterial.id, newMaterial.name, 'pdf', extracted.text);
      }
    } catch (vecErr) {
      console.warn('Vector indexing background notice:', vecErr);
    }

    return NextResponse.json(
      {
        success: true,
        material: {
          ...saved,
          pages: extracted.pages,
          isVisualOnly: extracted.isVisualOnly,
          sparsePages: extracted.sparsePages,
          fileUrl: storageResult.url,
          s3Key: storageResult.key,
          storageType: storageResult.isS3 ? 'S3-compatible' : 'Local Fallback',
        },
      },
      { status: 201 }
    );
  } catch (err: any) {
    console.error('Upload material route error:', err);
    return NextResponse.json(
      { error: err?.message || 'Failed to process and store material' },
      { status: 500 }
    );
  }
}
