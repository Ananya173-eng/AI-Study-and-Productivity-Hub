import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { pathToFileURL } from 'url';
import { runServerPdfOcr, isDigitalTextGarbled } from './server-pdf-ocr';
import { enhanceExtractedDiagrams } from './diagram-formatter';

export interface ExtractedPdfPage {
  num: number;
  text: string;
}

export interface ExtractedPdfData {
  text: string;
  pageCount: number;
  pages: ExtractedPdfPage[];
  sparsePages: number[];
  snippet: string;
  hash: string;
  isVisualOnly: boolean;
  ocrAttempted?: boolean;
  ocrEngine?: string;
  needsVisionOcr?: boolean;
}

function getPdfJsAssetUrls() {
  const cmapsDir = path.join(process.cwd(), 'node_modules', 'pdfjs-dist', 'cmaps');
  const fontsDir = path.join(process.cwd(), 'node_modules', 'pdfjs-dist', 'standard_fonts');

  const cMapUrl = fs.existsSync(cmapsDir)
    ? `${pathToFileURL(cmapsDir).href.replace(/\/?$/, '/')}`
    : undefined;
  const standardFontDataUrl = fs.existsSync(fontsDir)
    ? `${pathToFileURL(fontsDir).href.replace(/\/?$/, '/')}`
    : undefined;

  return { cMapUrl, standardFontDataUrl };
}

export function normalizePageText(text: string): string {
  return (text || '')
    .replace(/\r\n/g, '\n')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .replace(/--\s*\d+\s+of\s+\d+\s*--/gi, '')
    .trim();
}

/**
 * Extracts raw page count directly from PDF binary structure,
 * including PDF 1.5+ compressed object streams (/ObjStm).
 */
export function extractPageCountFromBinary(buffer: Buffer): number {
  try {
    const raw = buffer.toString('latin1');
    let bestCount = 0;

    for (const match of raw.matchAll(/\/Count\s+(\d+)/g)) {
      const n = parseInt(match[1], 10);
      if (Number.isFinite(n) && n > bestCount && n < 50000) {
        bestCount = n;
      }
    }

    const pageMatches = raw.match(/\/Type\s*\/Page\b(?!\s*s)/g);
    if (pageMatches && pageMatches.length > bestCount) {
      bestCount = pageMatches.length;
    }

    // Inspect compressed object streams (/ObjStm) for modern PDF 1.5+ files
    if (bestCount === 0 && raw.includes('/ObjStm')) {
      const streamRegex = /\/Type\s*\/ObjStm[\s\S]*?stream\r?\n([\s\S]*?)\r?\nendstream/g;
      let m: RegExpExecArray | null;
      while ((m = streamRegex.exec(raw)) !== null) {
        const startIdx = m.index + m[0].indexOf(m[1]);
        const streamBuf = buffer.subarray(startIdx, startIdx + Buffer.byteLength(m[1], 'latin1'));
        try {
          const decompressed = zlib.inflateSync(streamBuf).toString('latin1');
          for (const countMatch of decompressed.matchAll(/\/Count\s+(\d+)/g)) {
            const n = parseInt(countMatch[1], 10);
            if (Number.isFinite(n) && n > bestCount && n < 50000) {
              bestCount = n;
            }
          }
          const compressedPageMatches = decompressed.match(/\/Type\s*\/Page\b(?!\s*s)/g);
          if (compressedPageMatches && compressedPageMatches.length > bestCount) {
            bestCount = compressedPageMatches.length;
          }
        } catch {}
      }
    }

    if (bestCount > 0) {
      return bestCount;
    }

    const simplePageMatches = raw.match(/\/Page\b(?!\s*s)/g);
    if (simplePageMatches && simplePageMatches.length > 0) {
      return Math.max(1, simplePageMatches.length);
    }
  } catch (err) {
    console.warn('Binary page count detection notice:', err);
  }
  return 1;
}

/**
 * Direct pdfjs-dist extraction fallback when PDFParse misses pages.
 */
async function extractViaPdfJsDirect(
  buffer: Buffer
): Promise<{ pageCount: number; pages: ExtractedPdfPage[] } | null> {
  try {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const { cMapUrl, standardFontDataUrl } = getPdfJsAssetUrls();

    const loadingTask = pdfjs.getDocument({
      data: new Uint8Array(buffer),
      useSystemFonts: true,
      disableFontFace: true,
      isEvalSupported: false,
      verbosity: 0,
      ...(cMapUrl ? { cMapUrl, cMapPacked: true } : {}),
      ...(standardFontDataUrl ? { standardFontDataUrl } : {}),
    });

    const doc = await loadingTask.promise;
    const pages: ExtractedPdfPage[] = [];

    try {
      for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
        const page = await doc.getPage(pageNumber);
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
          num: pageNumber,
          text: normalizePageText(lines.join('\n')),
        });
        page.cleanup();
      }

      return { pageCount: doc.numPages, pages };
    } finally {
      await doc.destroy();
    }
  } catch (err) {
    console.warn('Direct pdfjs-dist extraction notice:', err);
    return null;
  }
}

export function buildCombinedText(pages: ExtractedPdfPage[]): string {
  const nonEmpty = pages.filter((p) => p.text.trim().length > 0);
  if (nonEmpty.length === 0) return '';
  if (pages.length === 1 && nonEmpty.length === 1) return nonEmpty[0].text;

  return pages
    .map((p) => {
      const content = p.text.trim();
      return content ? `[Page ${p.num}]\n${content}` : `[Page ${p.num}]\n(Visual / Diagram page)`;
    })
    .join('\n\n');
}

/**
 * Universal, robust PDF extractor supporting:
 * - Multi-page text PDFs (instant digital text extraction)
 * - Scanned documents, handwritten notes, diagrams, charts, and slide decks (automatic OCR)
 * - Exact page counts and per-page indexed text
 */
export async function parsePdfBuffer(
  buffer: Buffer,
  fileName: string = 'document.pdf',
  options: { runOcr?: boolean; maxOcrPages?: number; skipVisionOcr?: boolean; preferVisionOcr?: boolean } = {}
): Promise<ExtractedPdfData> {
  const hash = crypto.createHash('sha256').update(buffer).digest('hex');
  const structuralPageCount = extractPageCountFromBinary(buffer);
  const { cMapUrl, standardFontDataUrl } = getPdfJsAssetUrls();

  let finalPageCount = structuralPageCount;
  let pages: ExtractedPdfPage[] = [];

  // 1. Primary digital extraction via PDFParse
  try {
    const { PDFParse } = await import('pdf-parse');
    const parser = new PDFParse({
      data: buffer,
      useSystemFonts: true,
      disableFontFace: true,
      isEvalSupported: false,
      verbosity: 0,
      ...(cMapUrl ? { cMapUrl, cMapPacked: true } : {}),
      ...(standardFontDataUrl ? { standardFontDataUrl } : {}),
    } as any);

    const textResult = await parser.getText();

    if (textResult) {
      if (typeof textResult.total === 'number' && textResult.total > 0) {
        finalPageCount = Math.max(structuralPageCount, textResult.total);
      }

      if (Array.isArray(textResult.pages) && textResult.pages.length > 0) {
        pages = textResult.pages.map((p: any, idx: number) => ({
          num: typeof p.num === 'number' && p.num > 0 ? p.num : idx + 1,
          text: normalizePageText(p.text || ''),
        }));
        finalPageCount = Math.max(finalPageCount, pages.length);
      }
    }

    await parser.destroy();
  } catch (parseErr) {
    console.warn('PDFParse notice, trying pdfjs-dist:', parseErr);
  }

  // 2. Secondary digital extraction via pdfjs-dist if PDFParse returned 0 pages
  if (pages.length === 0) {
    const directResult = await extractViaPdfJsDirect(buffer);
    if (directResult) {
      finalPageCount = Math.max(finalPageCount, directResult.pageCount);
      pages = directResult.pages;
    }
  }

  // Ensure an entry exists for every page
  if (finalPageCount < 1) {
    finalPageCount = Math.max(1, pages.length, structuralPageCount);
  }

  if (pages.length < finalPageCount) {
    for (let p = 1; p <= finalPageCount; p++) {
      if (!pages.some((item) => item.num === p)) {
        pages.push({ num: p, text: '' });
      }
    }
    pages.sort((a, b) => a.num - b.num);
  }

  // Detect repeated short watermark / header / footer lines (e.g. "Coreconcepts: engineering")
  // so watermark-only scanned or handwritten pages are properly recognized as sparse & cleaned.
  const repeatedWatermarkLines = new Set<string>();
  if (pages.length >= 3) {
    const linePageCounts = new Map<string, number>();
    for (const pg of pages) {
      const uniqueLines = new Set(
        (pg.text || '')
          .split('\n')
          .map((l) => l.trim())
          .filter((l) => l.length >= 3 && l.length <= 90)
      );
      for (const line of uniqueLines) {
        linePageCounts.set(line, (linePageCounts.get(line) || 0) + 1);
      }
    }
    const minPagesForWatermark = Math.max(3, Math.ceil(pages.length * 0.5));
    for (const [line, count] of linePageCounts.entries()) {
      if (count >= minPagesForWatermark) {
        repeatedWatermarkLines.add(line);
      }
    }
  }

  const stripRepeatedWatermarks = (text: string): string => {
    if (repeatedWatermarkLines.size === 0) return (text || '').trim();
    return (text || '')
      .split('\n')
      .filter((l) => !repeatedWatermarkLines.has(l.trim()))
      .join('\n')
      .trim();
  };

  // Identify pages that lack meaningful text (< 50 alphanumeric chars) OR have a garbled embedded OCR layer
  const isSparse = (text: string) => {
    const cleaned = stripRepeatedWatermarks(text);
    const meaningful = cleaned.replace(/\bpage\s*\d+(?:\s*of\s*\d+)?\b/gi, '');
    if (meaningful.replace(/[^a-zA-Z0-9]/g, '').length < 50) return true;
    return isDigitalTextGarbled(cleaned);
  };
  let sparsePages = pages.filter((p) => isSparse(p.text)).map((p) => p.num);

  // 3. Automatic Server-side OCR for scanned, handwritten, or diagram-heavy pages
  const shouldRunOcr = options.runOcr !== false && (sparsePages.length > 0 || pages.length === 0);
  let ocrAttempted = false;
  let ocrEngine: string | undefined;
  let needsVisionOcr = false;

  if (shouldRunOcr) {
    ocrAttempted = true;
    try {
      console.log(`[PDF Parser] Engaging Server-Side OCR for ${sparsePages.length} sparse/handwritten page(s) in "${fileName}"...`);
      const ocrResult = await runServerPdfOcr(buffer, {
        sparsePages,
        maxPages: options.maxOcrPages || Math.min(finalPageCount, 25),
        dpi: 120,
        skipVisionOcr: options.skipVisionOcr,
        preferVisionOcr: options.preferVisionOcr,
      });

      if (ocrResult.engine) {
        ocrEngine = ocrResult.engine;
      }
      if (ocrResult.needsVisionOcr) {
        needsVisionOcr = true;
      }

      if (ocrResult.success && ocrResult.pages.length > 0) {
        for (const ocrPage of ocrResult.pages) {
          const target = pages.find((p) => p.num === ocrPage.num);
          const ocrText = ocrPage.text.trim();
          if (ocrText.length > 0) {
            if (target) {
              const digitalWithoutWatermarks = stripRepeatedWatermarks(target.text);
              const digitalAlphaNum = digitalWithoutWatermarks.replace(/[^a-zA-Z0-9]/g, '').length;
              const digitalGarbled = isDigitalTextGarbled(digitalWithoutWatermarks);
              // If the digital layer was only a watermark, < 15 chars, or garbled OCR, replace cleanly
              target.text =
                digitalAlphaNum >= 15 && !digitalGarbled
                  ? `${digitalWithoutWatermarks}\n\n[OCR Notes / Diagram Text]\n${ocrText}`
                  : ocrText;
            } else {
              pages.push({ num: ocrPage.num, text: ocrText });
            }
          }
        }
        pages.sort((a, b) => a.num - b.num);
        if (ocrResult.totalPages > finalPageCount) {
          finalPageCount = ocrResult.totalPages;
        }
      }
    } catch (ocrErr) {
      console.warn('[PDF Parser] Server OCR step completed with notice:', ocrErr);
    }
  }

  // Re-evaluate sparse pages after OCR
  sparsePages = pages.filter((p) => isSparse(p.text)).map((p) => p.num);

  // Enhance diagrams (e.g. MapReduce word count) with clear ASCII/arrow visual flow
  pages = pages.map((p) => ({
    num: p.num,
    text: enhanceExtractedDiagrams(p.text),
  }));

  let extractedText = buildCombinedText(pages);
  const totalAlphaNum = extractedText.replace(/[^a-zA-Z0-9]/g, '').length;
  const isVisualOnly = totalAlphaNum < 25;

  if (isVisualOnly) {
    extractedText = `Document: ${fileName}\nPage Count: ${finalPageCount} ${finalPageCount === 1 ? 'page' : 'pages'}\n\n[Visual Document: No readable text could be detected even after AI OCR.]`;
  }

  const snippet =
    extractedText.slice(0, 240).replace(/\s+/g, ' ').trim() +
    (extractedText.length > 240 ? '...' : '');

  return {
    text: extractedText,
    pageCount: finalPageCount,
    pages,
    sparsePages: isVisualOnly ? pages.map((p) => p.num) : sparsePages,
    snippet,
    hash,
    isVisualOnly,
    ocrAttempted,
    ocrEngine,
    needsVisionOcr,
  };
}
