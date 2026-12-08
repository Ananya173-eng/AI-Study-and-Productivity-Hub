import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { getAuthenticatedUser } from '@/lib/auth';
import { dbService } from '@/lib/db-service';
import { parsePdfBuffer } from '@/lib/pdf-parser';
import { StudyMaterial } from '@/types';

export const runtime = 'nodejs';
export const maxDuration = 300;

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = getAuthenticatedUser(req);
    const userId = session?.userId || 'user_default';
    const { id } = await params;

    const body = await req.json().catch(() => ({}));
    const materials = await dbService.getMaterials(userId);
    let target = materials.find((m) => m.id === id);

    if (!target && (body?.name || body?.fileUrl)) {
      target = {
        id,
        userId,
        name: body.name || 'Untitled Document.pdf',
        originalName: body.originalName || body.name || 'Untitled Document.pdf',
        fileSize: 0,
        fileSizeFormatted: '0 Bytes',
        mimeType: 'application/pdf',
        uploadDate: new Date().toISOString(),
        textSnippet: '',
        fullText: '',
        pageCount: 1,
        tags: ['PDF Document'],
        isAnalyzed: false,
        fileUrl: body.fileUrl,
      } as StudyMaterial;
    }

    if (!target) {
      return NextResponse.json({ error: 'Material not found' }, { status: 404 });
    }

    let pdfBuffer: Buffer | null = null;
    let resolvedFileUrl = target.fileUrl;

    // 1. Try reading from local public/uploads if fileUrl exists
    if (target.fileUrl) {
      const cleanUrl = target.fileUrl.startsWith('/') ? target.fileUrl.slice(1) : target.fileUrl;
      const localFilePath = path.join(process.cwd(), 'public', cleanUrl);

      if (fs.existsSync(localFilePath)) {
        pdfBuffer = fs.readFileSync(localFilePath);
      }
    }

    // 2. Fallback: Search uploads directory with normalized filename matching
    if (!pdfBuffer) {
      const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
      const targetNorm = normalize((target.originalName || target.name).replace(/\.pdf$/i, ''));
      const uploadsDir = path.join(process.cwd(), 'public', 'uploads');

      if (fs.existsSync(uploadsDir) && targetNorm.length >= 4) {
        const findPdf = (dir: string): string | null => {
          const entries = fs.readdirSync(dir, { withFileTypes: true });
          for (const ent of entries) {
            const full = path.join(dir, ent.name);
            if (ent.isDirectory()) {
              const res = findPdf(full);
              if (res) return res;
            } else if (ent.name.toLowerCase().endsWith('.pdf')) {
              const fileNorm = normalize(ent.name.replace(/^\d+-/, '').replace(/\.pdf$/i, ''));
              if (
                fileNorm === targetNorm ||
                fileNorm.includes(targetNorm.slice(0, 18)) ||
                targetNorm.includes(fileNorm.slice(0, 18))
              ) {
                return full;
              }
            }
          }
          return null;
        };

        const foundPath = findPdf(uploadsDir);
        if (foundPath && fs.existsSync(foundPath)) {
          pdfBuffer = fs.readFileSync(foundPath);
          const relFromPublic = path.relative(path.join(process.cwd(), 'public'), foundPath);
          resolvedFileUrl = '/' + relFromPublic.replace(/\\/g, '/');
        }
      }
    }

    if (!pdfBuffer) {
      return NextResponse.json(
        { error: 'Original PDF file could not be located on the server for re-extraction.' },
        { status: 404 }
      );
    }

    target = { ...target, fileUrl: resolvedFileUrl || target.fileUrl, fileSize: pdfBuffer.length };

    // 3. Run full extraction with server-side OCR
    const extracted = await parsePdfBuffer(pdfBuffer, target.name, {
      runOcr: true,
      preferVisionOcr: Boolean(body?.preferVisionOcr),
    });

    // 4. Update study material in database
    const updatedMaterial: StudyMaterial = {
      ...target,
      pageCount: extracted.pageCount,
      pages: extracted.pages,
      fullText: extracted.text,
      textSnippet: extracted.snippet,
      isAnalyzed: true,
      isVisualOnly: extracted.isVisualOnly,
      needsVisionOcr: Boolean(extracted.needsVisionOcr),
      contentHash: extracted.hash || target.contentHash,
    };

    const saved = await dbService.saveMaterial(userId, updatedMaterial);

    // 5. Re-index in vector store for RAG
    try {
      const { vectorStore } = await import('@/lib/rag/vector-store');
      if (extracted.pages && extracted.pages.length > 0) {
        await vectorStore.indexPdfDocument(userId, target.id, target.name, extracted.pages);
      } else {
        await vectorStore.indexGenericDocument(userId, target.id, target.name, 'pdf', extracted.text);
      }
    } catch (vecErr) {
      console.warn('Vector re-index notice:', vecErr);
    }

    return NextResponse.json({
      success: true,
      material: {
        ...saved,
        pages: extracted.pages,
        fullText: extracted.text,
        textSnippet: extracted.snippet,
        isVisualOnly: extracted.isVisualOnly,
        needsVisionOcr: Boolean(extracted.needsVisionOcr),
        sparsePages: extracted.sparsePages,
      },
      message: `Successfully re-extracted ${extracted.pageCount} page(s) and ${extracted.text.length} characters using OCR.`,
    });
  } catch (err: any) {
    console.error('Re-extract error:', err);
    return NextResponse.json(
      { error: err?.message || 'Failed to re-extract document' },
      { status: 500 }
    );
  }
}
