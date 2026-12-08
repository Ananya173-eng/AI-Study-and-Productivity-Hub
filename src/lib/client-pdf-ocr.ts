'use client';

import { enhanceExtractedDiagrams } from './diagram-formatter';

export interface PdfPageContent {
  num: number;
  text: string;
}

export interface ClientPdfResult {
  pageCount: number;
  pages: PdfPageContent[];
  text: string;
  snippet: string;
  isVisualOnly: boolean;
}

const MAX_OCR_PAGES = 15;

export function buildCombinedPdfText(pages: PdfPageContent[]): string {
  if (!pages || pages.length === 0) return '';
  if (pages.length === 1) return pages[0].text.trim();

  return pages
    .map((p) => {
      const clean = (p.text || '').trim();
      return clean ? `[Page ${p.num}]\n${clean}` : `[Page ${p.num}]\n(Visual / Diagram page)`;
    })
    .join('\n\n');
}

export function parsePagesFromFullText(fullText: string, fallbackPageCount?: number): PdfPageContent[] {
  if (!fullText || !fullText.trim()) return [];

  const pageMarkerRegex = /(?:^|\n)\[Page\s+(\d+)\]\s*\n/g;
  const matches = Array.from(fullText.matchAll(pageMarkerRegex));

  if (matches.length > 0) {
    const pages: PdfPageContent[] = [];
    for (let i = 0; i < matches.length; i++) {
      const m = matches[i];
      const pageNum = parseInt(m[1], 10);
      const start = (m.index ?? 0) + m[0].length;
      const end = i + 1 < matches.length ? (matches[i + 1].index ?? fullText.length) : fullText.length;
      const text = enhanceExtractedDiagrams(fullText.slice(start, end).trim());
      pages.push({ num: pageNum, text });
    }
    return pages;
  }

  if (fallbackPageCount && fallbackPageCount === 1) {
    return [{ num: 1, text: enhanceExtractedDiagrams(fullText.trim()) }];
  }

  return [];
}

export function isPlaceholderExtractionText(text: string): boolean {
  if (!text) return true;
  const trimmed = text.trim();
  if (trimmed.length < 25) return true;
  return (
    trimmed.includes('[Note: This PDF is an image-scanned document') ||
    trimmed.includes('This PDF document has been parsed and indexed into your AI study workspace') ||
    trimmed.includes('[Visual/Scanned PDF: No embedded text layer') ||
    trimmed.includes('[Visual/Diagram Document:') ||
    trimmed.includes('AI Vision OCR transcribing') ||
    trimmed.includes('Handwritten / scanned page — AI Vision OCR')
  );
}

/**
 * Browser-side PDF.js text extraction + Tesseract.js OCR fallback.
 * Used when server extraction fails OR when pages are image-scanned / visual-only.
 */
export async function extractAndOcrPdfClientSide(
  file: File,
  options: {
    existingPages?: PdfPageContent[];
    sparsePages?: number[];
    runOcrOnSparse?: boolean;
    onProgress?: (status: string) => void;
  } = {}
): Promise<ClientPdfResult | null> {
  if (typeof window === 'undefined') return null;

  try {
    const pdfjs = await import('pdfjs-dist');
    pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';

    const buffer = await file.arrayBuffer();
    const loadingTask = pdfjs.getDocument({
      data: new Uint8Array(buffer),
      verbosity: 0,
    });
    const doc = await loadingTask.promise;
    const totalPages = doc.numPages || 1;

    const pages: PdfPageContent[] = [];

    // 1. Ensure we have text layer for every page
    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      const existing = options.existingPages?.find((p) => p.num === pageNum);
      if (existing && existing.text && existing.text.replace(/[^a-zA-Z0-9]/g, '').length >= 20) {
        pages.push({ num: pageNum, text: existing.text.trim() });
        continue;
      }

      options.onProgress?.(`Reading page ${pageNum} of ${totalPages}...`);
      const page = await doc.getPage(pageNum);
      const content = await page.getTextContent();

      const lines: string[] = [];
      let currentLine = '';
      let lastY: number | null = null;

      for (const item of content.items as any[]) {
        if (!item || typeof item.str !== 'string') continue;
        const y = Array.isArray(item.transform) ? item.transform[5] : null;
        if (lastY !== null && y !== null && Math.abs(lastY - y) > 4) {
          if (currentLine.trim()) lines.push(currentLine.trim());
          currentLine = item.str;
        } else {
          currentLine = currentLine
            ? currentLine.endsWith(' ') || item.str.startsWith(' ')
              ? `${currentLine}${item.str}`
              : `${currentLine} ${item.str}`
            : item.str;
        }
        if (item.hasEOL) {
          if (currentLine.trim()) lines.push(currentLine.trim());
          currentLine = '';
        }
        if (y !== null) lastY = y;
      }
      if (currentLine.trim()) lines.push(currentLine.trim());

      pages.push({
        num: pageNum,
        text: lines.join('\n').trim(),
      });
      page.cleanup();
    }

    // 2. Run Tesseract.js OCR on pages lacking embedded text
    const pagesNeedingOcr = pages.filter(
      (p) =>
        p.text.replace(/[^a-zA-Z0-9]/g, '').length < 20 ||
        (options.sparsePages && options.sparsePages.includes(p.num) && p.text.length < 30)
    );

    if (options.runOcrOnSparse !== false && pagesNeedingOcr.length > 0) {
      const targetPages = pagesNeedingOcr.slice(0, MAX_OCR_PAGES);
      let worker: any = null;

      try {
        const { createWorker } = await import('tesseract.js');
        options.onProgress?.('Initializing AI OCR engine for scanned pages...');
        worker = await createWorker('eng');

        for (let i = 0; i < targetPages.length; i++) {
          const target = targetPages[i];
          options.onProgress?.(
            `Running OCR on page ${target.num} of ${totalPages} (${i + 1}/${targetPages.length})...`
          );

          const page = await doc.getPage(target.num);
          const viewport = page.getViewport({ scale: 2.0 });
          const canvas = document.createElement('canvas');
          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);

          const ctx = canvas.getContext('2d');
          if (ctx) {
            await page.render({ canvasContext: ctx, viewport, canvas } as any).promise;
            const ocrResult = await worker.recognize(canvas);
            const ocrText = (ocrResult?.data?.text || '').replace(/\n{3,}/g, '\n\n').trim();
            if (ocrText.replace(/[^a-zA-Z0-9]/g, '').length > 10) {
              target.text = target.text
                ? `${target.text}\n\n[OCR Extracted Text]\n${ocrText}`
                : ocrText;
            }
          }
          page.cleanup();
          canvas.width = 0;
          canvas.height = 0;
        }
      } catch (ocrErr) {
        console.warn('Client-side OCR notice:', ocrErr);
      } finally {
        if (worker) {
          try {
            await worker.terminate();
          } catch {}
        }
      }
    }

    await doc.destroy();

    const combinedText = buildCombinedPdfText(pages);
    const totalAlphaNum = combinedText.replace(/[^a-zA-Z0-9]/g, '').length;
    const isVisualOnly = totalAlphaNum < 20;

    const finalText = isVisualOnly
      ? `Document: ${file.name}\nPage Count: ${totalPages} ${totalPages === 1 ? 'page' : 'pages'}\n\n[Visual Document: ${totalPages} page(s) detected, but no readable text could be extracted.]`
      : combinedText;

    const snippet =
      finalText.slice(0, 240).replace(/\s+/g, ' ').trim() +
      (finalText.length > 240 ? '...' : '');

    return {
      pageCount: totalPages,
      pages,
      text: finalText,
      snippet,
      isVisualOnly,
    };
  } catch (err) {
    console.warn('Client-side PDF.js extraction notice:', err);
    return null;
  }
}
