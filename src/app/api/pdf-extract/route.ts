import { NextRequest, NextResponse } from 'next/server';
import { parsePdfBuffer } from '@/lib/pdf-parser';

export const runtime = 'nodejs';
export const maxDuration = 300;

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const file = formData.get('file') as File | null;
    const fastMode = formData.get('fastMode') === 'true';

    if (!file) {
      return NextResponse.json({ error: 'No file uploaded' }, { status: 400 });
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const startedAt = Date.now();
    // In fastMode (used during initial document upload), skip slow sync Vision OCR so the user isn't blocked for 180s.
    // The client or background worker will trigger full Vision OCR asynchronously.
    const extracted = await parsePdfBuffer(buffer, file.name, {
      skipVisionOcr: fastMode,
    });

    return NextResponse.json({
      success: true,
      text: extracted.text,
      pageCount: extracted.pageCount,
      pages: extracted.pages,
      sparsePages: extracted.sparsePages,
      snippet: extracted.snippet,
      hash: extracted.hash,
      isVisualOnly: extracted.isVisualOnly,
      ocrAttempted: Boolean(extracted.ocrAttempted),
      ocrEngine: extracted.ocrEngine,
      needsVisionOcr: Boolean(extracted.needsVisionOcr),
      processingTimeMs: Date.now() - startedAt,
      fileName: file.name,
      fileSize: file.size,
    });
  } catch (err: any) {
    console.error('PDF extraction route error:', err);
    return NextResponse.json(
      { error: err?.message || 'Failed to extract text from PDF document' },
      { status: 500 }
    );
  }
}
