import { spawn } from 'child_process';
import path from 'path';
import fs from 'fs';
import os from 'os';
import zlib from 'zlib';
import { enhanceExtractedDiagrams } from './diagram-formatter';

export interface OcrPageResult {
  num: number;
  text: string;
}

export interface ServerOcrResult {
  totalPages: number;
  pages: OcrPageResult[];
  fullText: string;
  success: boolean;
  engine?: 'windows-native' | 'groq-vision' | 'hybrid-vision' | 'tesseract-js';
  needsVisionOcr?: boolean;
}

/**
 * Normalizes text extracted from OCR:
 * - Collapses consecutive newlines
 * - Cleans stray unreadable control characters
 */
function cleanOcrText(text: string): string {
  return (text || '')
    .replace(/\r\n/g, '\n')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Ultra-fast pure Node.js extractor for scanned/slide/handwritten PDFs (~50-100ms total!).
 * Extracts embedded JPEG streams (/DCTDecode and [/FlateDecode /DCTDecode]) in exact
 * PDF page order without spawning Python or triggering antivirus DLL scans.
 */
function extractEmbeddedPageJpegsFast(
  buffer: Buffer,
  targetDir: string,
  requestedPages?: number[],
  maxPages: number = 20
): { totalPages: number; pages: { pageNum: number; imagePath: string }[] } {
  try {
    const raw = buffer.toString('latin1');
    const objects = new Map<number, { body: string; bodyOffset: number }>();
    const objRegex = /(\d+)\s+\d+\s+obj\b([\s\S]*?)endobj/g;
    let m: RegExpExecArray | null;

    while ((m = objRegex.exec(raw)) !== null) {
      const objNum = parseInt(m[1], 10);
      const bodyOffset = m.index + m[0].indexOf(m[2]);
      objects.set(objNum, { body: m[2], bodyOffset });
    }

    // 1. Decode all large embedded JPEG XObjects (skip small watermarks/icons < 400px)
    const imageByObj = new Map<number, { objNum: number; width: number; height: number; bytes: Buffer }>();
    for (const [objNum, info] of objects.entries()) {
      const body = info.body;
      if (!/\/Subtype\s*\/Image\b/.test(body)) continue;
      if (!/\/DCTDecode\b/.test(body)) continue;

      const wMatch = body.match(/\/Width\s+(\d+)/);
      const hMatch = body.match(/\/Height\s+(\d+)/);
      const width = wMatch ? parseInt(wMatch[1], 10) : 0;
      const height = hMatch ? parseInt(hMatch[1], 10) : 0;
      if (width < 400 || height < 400) continue;

      const streamIdx = body.indexOf('stream');
      const endStreamIdx = body.lastIndexOf('endstream');
      if (streamIdx < 0 || endStreamIdx < 0 || endStreamIdx <= streamIdx) continue;

      let dataStart = info.bodyOffset + streamIdx + 6;
      if (buffer[dataStart] === 0x0d && buffer[dataStart + 1] === 0x0a) dataStart += 2;
      else if (buffer[dataStart] === 0x0a || buffer[dataStart] === 0x0d) dataStart += 1;

      let dataEnd = info.bodyOffset + endStreamIdx;
      while (dataEnd > dataStart && (buffer[dataEnd - 1] === 0x0a || buffer[dataEnd - 1] === 0x0d)) {
        dataEnd--;
      }
      if (dataEnd <= dataStart) continue;

      let imgBuf: Buffer = buffer.subarray(dataStart, dataEnd);
      if (/\/FlateDecode\b/.test(body)) {
        try {
          imgBuf = zlib.inflateSync(imgBuf);
        } catch {
          continue;
        }
      }

      if (imgBuf.length > 100 && imgBuf[0] === 0xff && imgBuf[1] === 0xd8 && imgBuf[2] === 0xff) {
        imageByObj.set(objNum, { objNum, width, height, bytes: imgBuf });
      }
    }

    if (imageByObj.size === 0) {
      return { totalPages: 0, pages: [] };
    }

    // 2. Resolve exact page sequence from PDF /Type /Pages -> /Kids tree
    const collectPageObjs = (nodeNum: number, visited = new Set<number>()): number[] => {
      if (visited.has(nodeNum)) return [];
      visited.add(nodeNum);
      const obj = objects.get(nodeNum);
      if (!obj) return [];
      if (/\/Type\s*\/Page\b(?!\s*s)/.test(obj.body)) return [nodeNum];
      const kidsMatch = obj.body.match(/\/Kids\s*\[([\s\S]*?)\]/);
      if (!kidsMatch) return [];
      const out: number[] = [];
      for (const rm of kidsMatch[1].matchAll(/(\d+)\s+\d+\s+R/g)) {
        out.push(...collectPageObjs(parseInt(rm[1], 10), visited));
      }
      return out;
    };

    let rootPages: number | null = null;
    let bestCount = -1;
    for (const [objNum, info] of objects.entries()) {
      if (/\/Type\s*\/Pages\b/.test(info.body) && !/\/Parent\b/.test(info.body)) {
        rootPages = objNum;
        break;
      }
      if (/\/Type\s*\/Pages\b/.test(info.body)) {
        const c = parseInt((info.body.match(/\/Count\s+(\d+)/) || [0, '0'])[1], 10);
        if (c > bestCount) {
          bestCount = c;
          rootPages = objNum;
        }
      }
    }

    const pageObjs = rootPages ? collectPageObjs(rootPages) : [];
    const totalPages = pageObjs.length || imageByObj.size;
    const requestedSet =
      Array.isArray(requestedPages) && requestedPages.length > 0
        ? new Set(requestedPages.slice(0, maxPages))
        : null;

    const extracted: { pageNum: number; imagePath: string }[] = [];

    for (let i = 0; i < pageObjs.length; i++) {
      const pageNum = i + 1;
      if (requestedSet && !requestedSet.has(pageNum)) continue;
      if (!requestedSet && extracted.length >= maxPages) break;

      const pObj = objects.get(pageObjs[i]);
      if (!pObj) continue;

      // Skip rotated pages so Python fallback renders them upright
      const rotMatch = pObj.body.match(/\/Rotate\s+(\d+)/);
      if (rotMatch && parseInt(rotMatch[1], 10) % 360 !== 0) continue;

      const refs = new Set<number>();
      const scanRefs = (text: string, depth = 0) => {
        if (depth > 2) return;
        for (const rm of text.matchAll(/(\d+)\s+\d+\s+R/g)) {
          const id = parseInt(rm[1], 10);
          if (imageByObj.has(id)) {
            refs.add(id);
          } else if (depth < 2 && objects.has(id)) {
            const b = objects.get(id)!.body;
            if (!/\/Type\s*\/Page\b/.test(b) && /\/XObject|\/Resources|\/Im|\/Image/.test(b)) {
              scanRefs(b, depth + 1);
            }
          }
        }
      };
      scanRefs(pObj.body, 0);

      if (refs.size > 0) {
        let bestImg: { objNum: number; width: number; height: number; bytes: Buffer } | null = null;
        for (const id of refs) {
          const candidate = imageByObj.get(id)!;
          if (!bestImg || candidate.width * candidate.height > bestImg.width * bestImg.height) {
            bestImg = candidate;
          }
        }
        if (bestImg) {
          const outPath = path.join(targetDir, `page_${pageNum}.jpg`);
          fs.writeFileSync(outPath, bestImg.bytes);
          extracted.push({ pageNum, imagePath: outPath });
        }
      }
    }

    return { totalPages, pages: extracted };
  } catch (err) {
    console.warn('[Server OCR] Fast Node JPEG extraction notice:', err);
    return { totalPages: 0, pages: [] };
  }
}

/**
 * Fallback Python PyMuPDF renderer for non-JPEG, vector-diagram, or rotated PDF pages.
 * Generous 60s timeout handles slow Windows cold DLL startup cleanly.
 */
async function renderPdfPagesPython(
  pdfFilePath: string,
  targetDir: string,
  pageNumbers?: number[],
  maxPages: number = 20,
  dpi: number = 95,
  timeoutMs: number = 60000
): Promise<{ totalPages: number; pages: { pageNum: number; imagePath: string }[] }> {
  return new Promise((resolve, reject) => {
    const scriptPath = path.join(process.cwd(), 'scripts', 'render_pdf_pages.py');
    const pageParam =
      Array.isArray(pageNumbers) && pageNumbers.length > 0
        ? pageNumbers.slice(0, maxPages).join(',')
        : String(maxPages);

    const py = spawn('python', [scriptPath, pdfFilePath, targetDir, pageParam, String(dpi)], {
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          py.kill('SIGKILL');
        } catch {}
        reject(new Error(`Python page renderer timed out after ${timeoutMs}ms`));
      }
    }, timeoutMs);

    py.stdout.on('data', (d) => (stdout += d.toString('utf8')));
    py.stderr.on('data', (d) => (stderr += d.toString('utf8')));

    py.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);

      if (code !== 0) {
        return reject(
          new Error(`Python page renderer exited with code ${code}. Stderr: ${stderr}`)
        );
      }
      try {
        const jsonMatch = stdout.match(/\{[\s\S]*\}/);
        if (!jsonMatch) {
          return reject(
            new Error(`No valid JSON output from Python page renderer: ${stdout}\nStderr: ${stderr}`)
          );
        }
        const parsed = JSON.parse(jsonMatch[0]);
        if (parsed.error) return reject(new Error(parsed.error));
        resolve({
          totalPages: parsed.totalPages || 0,
          pages: parsed.pages || [],
        });
      } catch {
        reject(
          new Error(`Failed to parse Python page renderer output: ${stdout}\nStderr: ${stderr}`)
        );
      }
    });

    py.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`Failed to spawn Python process: ${err.message}`));
    });
  });
}

/**
 * Runs Windows built-in hardware-accelerated WinRT OCR (Windows.Media.Ocr)
 * in a single clean PowerShell process (avoids duplicate .NET startup overhead).
 */
async function runWindowsNativeOcrBatch(
  imageDir: string,
  timeoutMs: number = 90000,
  pageNums?: number[]
): Promise<OcrPageResult[] | null> {
  if (process.platform !== 'win32') return null;

  const psScript = path.join(process.cwd(), 'scripts', 'win_ocr_batch.ps1');
  if (!fs.existsSync(psScript)) return null;

  const args = [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    psScript,
    '-InputDir',
    imageDir,
  ];
  if (Array.isArray(pageNums) && pageNums.length > 0) {
    args.push('-PageNumsCsv', pageNums.join(','));
  }

  return new Promise((resolve) => {
    const ps = spawn('powershell', args, { windowsHide: true });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          ps.kill('SIGKILL');
        } catch {}
        console.warn(`[Server OCR] Windows native OCR timed out after ${timeoutMs}ms`);
        resolve(null);
      }
    }, timeoutMs);

    ps.stdout.on('data', (d) => (stdout += d.toString('utf8')));
    ps.stderr.on('data', (d) => (stderr += d.toString('utf8')));

    ps.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);

      if (code !== 0) {
        console.warn(`[Server OCR] Windows native OCR exited with code ${code}: ${stderr}`);
        return resolve(null);
      }

      try {
        const jsonMatch = stdout.match(/\{[\s\S]*\}/);
        if (!jsonMatch) return resolve(null);
        const parsed = JSON.parse(jsonMatch[0]);
        if (!parsed.success || !Array.isArray(parsed.pages)) return resolve(null);

        const pages: OcrPageResult[] = parsed.pages.map((p: any) => ({
          num: Number(p.num) || 1,
          text: cleanOcrText(String(p.text || '')),
        }));
        pages.sort((a, b) => a.num - b.num);
        resolve(pages);
      } catch (err) {
        console.warn('[Server OCR] Failed to parse Windows native OCR JSON:', err);
        resolve(null);
      }
    });

    ps.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      console.warn('[Server OCR] Windows native OCR spawn error:', err.message);
      resolve(null);
    });
  });
}

/**
 * Fallback OCR engine using Tesseract.js (for non-Windows or if native OCR is unavailable).
 * Protected by a strict overall timeout so worker threads can never hang a request.
 */
async function runTesseractFallbackOcr(
  renderedPages: { pageNum: number; imagePath: string }[],
  concurrency: number = 2,
  timeoutMs: number = 45000
): Promise<OcrPageResult[]> {
  const { createWorker } = await import('tesseract.js');
  const workers: any[] = [];
  const pages: OcrPageResult[] = [];
  let aborted = false;

  const timeoutPromise = new Promise<void>((resolve) => {
    setTimeout(() => {
      aborted = true;
      console.warn(`[Server OCR] Tesseract fallback reached ${timeoutMs}ms cap, returning partial results.`);
      resolve();
    }, timeoutMs);
  });

  const runWork = async () => {
    const workerCount = Math.min(concurrency, renderedPages.length);
    const cacheDir = process.cwd();

    for (let i = 0; i < workerCount; i++) {
      if (aborted) break;
      const w = await createWorker('eng', 1, {
        cachePath: cacheDir,
      });
      workers.push(w);
    }

    const queue = [...renderedPages];
    const workerTask = async (worker: any) => {
      while (queue.length > 0 && !aborted) {
        const item = queue.shift();
        if (!item) break;
        try {
          const ocrRes = await worker.recognize(item.imagePath);
          const text = cleanOcrText(ocrRes?.data?.text || '');
          pages.push({ num: item.pageNum, text });
        } catch (ocrErr) {
          console.warn(`Tesseract OCR error on page ${item.pageNum}:`, ocrErr);
          pages.push({ num: item.pageNum, text: '' });
        }
      }
    };

    await Promise.all(workers.map((w) => workerTask(w)));
  };

  try {
    await Promise.race([runWork(), timeoutPromise]);
  } finally {
    await Promise.all(
      workers.map(async (w) => {
        try {
          await w.terminate();
        } catch {}
      })
    );
  }

  pages.sort((a, b) => a.num - b.num);
  return pages;
}

const COMMON_ENGLISH_WORDS = new Set([
  'the', 'be', 'to', 'of', 'and', 'a', 'in', 'that', 'have', 'it', 'for', 'not', 'on', 'with',
  'as', 'you', 'do', 'at', 'this', 'but', 'by', 'from', 'they', 'we', 'or', 'an', 'will', 'one',
  'all', 'would', 'there', 'their', 'what', 'so', 'up', 'out', 'if', 'about', 'who', 'get',
  'which', 'when', 'make', 'can', 'like', 'time', 'no', 'just', 'know', 'take', 'into', 'year',
  'some', 'could', 'them', 'see', 'other', 'than', 'then', 'now', 'only', 'come', 'its', 'over',
  'also', 'after', 'use', 'two', 'how', 'our', 'work', 'first', 'well', 'way', 'even', 'new',
  'because', 'any', 'these', 'most', 'is', 'are', 'was', 'were', 'been', 'has', 'had', 'does',
  'did', 'may', 'might', 'must', 'should', 'between', 'each', 'such', 'where', 'while', 'both',
  'under', 'through', 'during', 'before', 'without', 'within', 'used', 'using', 'based', 'given',
  'system', 'data', 'function', 'process', 'method', 'model', 'learning', 'algorithm', 'example',
  'definition', 'types', 'properties', 'advantages', 'disadvantages', 'unit', 'chapter', 'module',
  'notes', 'syllabus', 'constitution', 'india', 'power', 'powers', 'election', 'law', 'state',
  'act', 'section', 'theorem', 'proof', 'formula', 'graph', 'tree', 'node', 'matrix', 'vector',
  'network', 'layer', 'input', 'output', 'value', 'error', 'cost', 'rate', 'set', 'class',
  'object', 'table', 'diagram', 'problem', 'solution', 'step', 'steps', 'linear', 'regression',
  'classification', 'decision', 'entropy', 'information', 'gain', 'bias', 'training', 'testing',
  'feature', 'features', 'probability', 'distribution', 'analysis', 'engineering', 'computer',
  'science', 'revision', 'question', 'answer', 'important', 'concept', 'concepts', 'theory',
]);

/**
 * Evaluates whether traditional printed-font OCR output (Windows WinRT OCR / Tesseract)
 * looks garbled, corrupted, or too sparse—typically indicating handwritten notes,
 * low-contrast scans, or complex diagrams that require Vision AI OCR.
 */
export function isOcrPageLowQuality(text: string): boolean {
  const cleaned = (text || '').trim();
  const alnumCount = cleaned.replace(/[^a-zA-Z0-9]/g, '').length;
  if (alnumCount < 45) return true;

  const rawTokens = cleaned.split(/\s+/).filter(Boolean);
  if (rawTokens.length < 6) return true;

  let totalSubTokens = 0;
  let cleanWords = 0;
  let corruptedTokens = 0;
  let singleCharTokens = 0;
  let alphaWords = 0;
  let commonWordHits = 0;

  for (const rawTok of rawTokens) {
    // Strip standard surrounding punctuation
    const stripped = rawTok.replace(/^[("'[\]{•◦▪*<>]+|[.,;:!?)}\]'">]+$/g, '');
    if (!stripped) {
      singleCharTokens++;
      totalSubTokens++;
      continue;
    }

    // Split hyphenated/slashed compounds like "COI-Constitution", "Unit-4", "BNC501/BNC601"
    const parts = stripped.split(/[-/]+/).filter(Boolean);
    if (parts.length === 0) {
      singleCharTokens++;
      totalSubTokens++;
      continue;
    }

    for (const part of parts) {
      totalSubTokens++;

      // Pure numbers or short ordinal/code tokens like "4", "5th", "BNC501", "ID3", "2D"
      if (/^\d+(?:\.\d+)?%?$/.test(part) || /^\d+(?:st|nd|rd|th)$/i.test(part)) {
        cleanWords++;
        continue;
      }
      if (/^[A-Z]{2,5}\d{1,4}$/.test(part) || /^[A-Z]\.[A-Za-z]+$/.test(part)) {
        cleanWords++;
        continue;
      }

      if (part.length === 1) {
        if (!/^[aAiI0-9]$/.test(part)) {
          singleCharTokens++;
        }
        continue;
      }

      // Check for weird OCR artifacts embedded inside a token (e.g. d?ncLIUtiua, LecæLQå, Roo±, decest%, dm+ce)
      const hasWeirdInternalChars = /[?&#@%±æåøðþßµ£¥§¿¡~^|\\+=]|[^\x20-\x7E]/.test(part);
      // Bizarre internal lowercase->UPPERCASE jump like "crncC", "ncLIU", "cO", "cccLCecL"
      const hasWeirdCaseJump = /[a-z][A-Z]/.test(part) && !/^(?:Mc|Mac|Py|iO|iP|eG|LaTeX|JavaScript|TypeScript|GitHub|YouTube|LinkedIn|OpenAI|PyTorch|TensorFlow|PowerPoint|OneDrive|WinRT)/.test(part);
      // 3+ identical consecutive letters like "ccc", "uuu", "eee" (almost never valid English, classic OCR garbage)
      const hasTripleRepeat = /([a-zA-Z])\1\1/.test(part);
      // Mixes digits and lowercase letters weirdly like "18cO", "8Qh", "4a9"
      const hasWeirdDigitLetterMix = /\d[a-zA-Z]/.test(part) && /[a-z]/.test(part) && !/^\d+(?:st|nd|rd|th|px|ms|mb|kb|gb|hz|cm|mm|kg)$/i.test(part);

      if (hasWeirdInternalChars || hasWeirdCaseJump || hasTripleRepeat || hasWeirdDigitLetterMix) {
        corruptedTokens++;
        continue;
      }

      // Pure alphabetic token
      if (/^[A-Za-z]+(?:'[a-z]{1,2})?$/.test(part)) {
        const baseWord = part.replace(/'[a-z]{1,2}$/, '');
        const lower = baseWord.toLowerCase();
        alphaWords++;

        const hasVowel = /[aeiouy]/i.test(baseWord);
        const isAllCapsAcronym = /^[A-Z]{2,6}$/.test(baseWord);
        const hasLongConsonantCluster = /[bcdfghjklmnpqrstvwxz]{5,}/i.test(baseWord);

        if ((!hasVowel && !isAllCapsAcronym && baseWord.length >= 3) || hasLongConsonantCluster) {
          corruptedTokens++;
        } else {
          cleanWords++;
          if (COMMON_ENGLISH_WORDS.has(lower)) {
            commonWordHits++;
          }
        }
      } else {
        // Contains stray internal punctuation like "uu:spoen", "scefJ.t"
        corruptedTokens++;
      }
    }
  }

  if (totalSubTokens === 0) return true;

  const corruptedRatio = corruptedTokens / totalSubTokens;
  const cleanRatio = cleanWords / totalSubTokens;
  const singleCharRatio = singleCharTokens / totalSubTokens;

  // Strong garbled handwriting OCR signatures
  if (corruptedRatio >= 0.16) return true;
  if (cleanRatio < 0.48) return true;
  if (singleCharRatio > 0.30) return true;
  if (alphaWords >= 12 && commonWordHits === 0 && cleanRatio < 0.75) return true;

  return false;
}

/**
 * Evaluates whether an embedded PDF digital text layer looks like a corrupted OCR layer
 * (e.g. scanner apps embedding "(hit -J Dacfs Tote e...") while ignoring normal digital PDF
 * typography such as bullets, arrows, dashes, smart quotes, and math operators.
 */
export function isDigitalTextGarbled(text: string): boolean {
  const cleaned = (text || '').trim();
  const alnumCount = cleaned.replace(/[^a-zA-Z0-9]/g, '').length;
  if (alnumCount < 50) return false;

  // Strip common digital typography/math symbols before running OCR garbage heuristics
  const normalized = cleaned
    .replace(/[\u2010-\u206F\u2190-\u21FF\u2200-\u22FF\u25A0-\u25FF\u2600-\u26FF\u00B0\u00B1\u00D7\u00F7\u00AB\u00BB]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const rawTokens = normalized.split(/\s+/).filter(Boolean);
  if (rawTokens.length < 10) return false;

  let totalSubTokens = 0;
  let corruptedTokens = 0;
  let cleanWords = 0;
  let alphaWords = 0;
  let commonWordHits = 0;

  for (const rawTok of rawTokens) {
    const stripped = rawTok.replace(/^[("'[\]{*<>~&?]+|[.,;:!?)}\]'">~&?]+$/g, '');
    if (!stripped) continue;
    for (const part of stripped.split(/[-/]+/).filter(Boolean)) {
      totalSubTokens++;
      if (/^[~><=]?\d+(?:\.\d+)?%?$/.test(part) || /^[A-Z]{2,6}\d{0,4}$/.test(part)) {
        cleanWords++;
        continue;
      }
      if (part.length === 1) continue;

      const hasWeirdInternalChars = /[#@%±æåøðþßµ£¥§¿¡^|\\]|[^\x20-\x7E]/.test(part);
      const hasWeirdCaseJump =
        /[a-z][A-Z]{2,}/.test(part) &&
        !/^(?:LaTeX|JavaScript|TypeScript|GitHub|YouTube|PyTorch|TensorFlow|PowerPoint|OneDrive|PostgreSQL|MySQL|NoSQL|GraphQL|MapReduce)/.test(part);
      const hasTripleRepeat = /([a-zA-Z])\1\1/.test(part);

      if (hasWeirdInternalChars || hasWeirdCaseJump || hasTripleRepeat) {
        corruptedTokens++;
        continue;
      }

      if (/^[A-Za-z]+(?:'[a-z]{1,2})?$/.test(part)) {
        const base = part.replace(/'[a-z]{1,2}$/, '');
        alphaWords++;
        const hasVowel = /[aeiouy]/i.test(base);
        const hasLongConsonantCluster = /[bcdfghjklmnpqrstvwxz]{5,}/i.test(base);
        if ((!hasVowel && !/^[A-Z]{2,6}$/.test(base) && base.length >= 3) || hasLongConsonantCluster) {
          corruptedTokens++;
        } else {
          cleanWords++;
          if (COMMON_ENGLISH_WORDS.has(base.toLowerCase())) commonWordHits++;
        }
      }
    }
  }

  if (totalSubTokens < 10) return false;
  const corruptedRatio = corruptedTokens / totalSubTokens;
  const cleanRatio = cleanWords / totalSubTokens;

  if (corruptedRatio >= 0.30) return true;
  if (alphaWords >= 15 && commonWordHits === 0 && cleanRatio < 0.50) return true;
  return false;
}

function parseRateLimitDurationMs(raw: string | null): number {
  if (!raw) return 0;
  let totalMs = 0;
  const withoutMs = raw.replace(/(\d+(?:\.\d+)?)ms/gi, (_, n) => {
    totalMs += parseFloat(n);
    return '';
  });
  const minMatch = withoutMs.match(/(\d+(?:\.\d+)?)m/i);
  const secMatch = withoutMs.match(/(\d+(?:\.\d+)?)s/i);
  if (minMatch) totalMs += parseFloat(minMatch[1]) * 60000;
  if (secMatch) totalMs += parseFloat(secMatch[1]) * 1000;
  if (totalMs === 0 && /^\d+(?:\.\d+)?$/.test(raw.trim())) {
    totalMs = parseFloat(raw.trim()) * 1000;
  }
  return Math.ceil(totalMs);
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function cleanVisionModelOutput(raw: string): string {
  let out = (raw || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();

  // Strip wrapping markdown fences if model emitted ```text ... ```
  out = out
    .replace(/^```[a-zA-Z0-9_-]*\s*\r?\n/, '')
    .replace(/\r?\n```\s*$/, '')
    .replace(/([─═\-])\1{59,}/g, (_, ch) => ch.repeat(40))
    .trim();

  // Collapse 1-line and 2-line consecutive repetition loops (including box-drawing loops)
  const lines = out.split(/\r?\n/);
  const deduped: string[] = [];
  let prevKey = '';
  let repeatCount = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const key = line.trim();
    if (key.length >= 2 && key === prevKey) {
      repeatCount++;
      if (repeatCount >= 2) continue;
    } else if (
      deduped.length >= 2 &&
      i + 1 < lines.length &&
      key === deduped[deduped.length - 2].trim() &&
      lines[i + 1].trim() === deduped[deduped.length - 1].trim() &&
      key.length + lines[i + 1].trim().length >= 4
    ) {
      // Skip 2-line alternating repetition loop (e.g. "│" + "└─────┘" repeated)
      i++;
      continue;
    } else {
      prevKey = key;
      repeatCount = 0;
    }
    deduped.push(line);
  }

  return cleanOcrText(deduped.join('\n'));
}

function hasRepetitionLoop(text: string): boolean {
  if (!text || text.length < 180) return false;
  // Detect same word/short phrase repeated 8+ consecutive times
  if (/\b([a-zA-Z]{3,20})(?:[,\s]+\1){7,}\b/i.test(text)) return true;
  // Detect any non-trivial line repeated 4+ times (model repetition loop)
  const lineCounts = new Map<string, number>();
  for (const rawLine of text.split(/\r?\n/)) {
    const k = rawLine.trim().toLowerCase();
    if (k.length < 15 || /^[┌┐└┘│─\-\s]+$/.test(k)) continue;
    const next = (lineCounts.get(k) || 0) + 1;
    if (next >= 4) return true;
    lineCounts.set(k, next);
  }
  const words = text.toLowerCase().split(/\s+/).filter((w) => w.length >= 3);
  if (words.length >= 40) {
    const tail = words.slice(-30);
    const uniqueTail = new Set(tail).size;
    if (uniqueTail <= 3) return true;
  }
  return false;
}

interface VisionBatchSpec {
  batchId: string;
  imagePath: string;
  pageNums: number[];
}

/**
 * Stitches pairs of pages side-by-side into crisp 2-up JPEGs via scripts/build_ocr_composites.py.
 * Cuts Groq Vision token usage & latency in half while keeping pages strictly separated.
 */
async function buildVisionComposites(
  targetPages: { pageNum: number; imagePath: string }[],
  tempDir: string
): Promise<VisionBatchSpec[] | null> {
  const scriptPath = path.join(process.cwd(), 'scripts', 'build_ocr_composites.py');
  if (!fs.existsSync(scriptPath)) return null;

  const batches: { batchId: string; outputPath: string; pages: { pageNum: number; imagePath: string }[] }[] = [];
  for (let i = 0; i < targetPages.length; i += 2) {
    const slice = targetPages.slice(i, i + 2);
    const ids = slice.map((p) => p.pageNum).join('_');
    batches.push({
      batchId: `batch_${ids}`,
      outputPath: path.join(tempDir, `vision_batch_${ids}.jpg`),
      pages: slice,
    });
  }

  const manifestPath = path.join(tempDir, 'vision_manifest.json');
  fs.writeFileSync(
    manifestPath,
    JSON.stringify({ cellWidth: 520, batches }, null, 2),
    'utf8'
  );

  return new Promise((resolve) => {
    const py = spawn('python', [scriptPath, manifestPath], { windowsHide: true });
    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          py.kill('SIGKILL');
        } catch {}
        resolve(null);
      }
    }, 30000);

    py.stdout.on('data', (d) => (stdout += d.toString('utf8')));
    py.stderr.on('data', (d) => (stderr += d.toString('utf8')));

    py.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code !== 0) {
        console.warn('[Server OCR] Composite builder notice:', stderr);
        return resolve(null);
      }
      try {
        const jsonMatch = stdout.match(/\{[\s\S]*\}/);
        if (!jsonMatch) return resolve(null);
        const parsed = JSON.parse(jsonMatch[0]);
        if (!parsed.success || !Array.isArray(parsed.batches)) return resolve(null);
        resolve(
          parsed.batches.map((b: any) => ({
            batchId: String(b.batchId || ''),
            imagePath: String(b.outputPath || ''),
            pageNums: Array.isArray(b.pageNums) ? b.pageNums.map(Number) : [],
          }))
        );
      } catch {
        resolve(null);
      }
    });

    py.on('error', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(null);
    });
  });
}

function parseCompositePageTexts(rawText: string, expectedPages: number[]): Map<number, string> {
  const result = new Map<number, string>();
  if (expectedPages.length === 1) {
    result.set(expectedPages[0], rawText.trim());
    return result;
  }

  const markerRegex =
    /(?:^|\n)\s*(?:#{1,4}\s*)?(?:\*{0,2})\s*(?:===\s*PAGE\s+(\d+)\s*===|---\s*PAGE\s+(\d+)\s*---|\[PAGE\s+(\d+)\]|PAGE\s+(\d+)\s*:|\*\*PAGE\s+(\d+)\*\*)\s*(?:\*{0,2})\s*(?:\n|$)/gi;
  const matches = Array.from(rawText.matchAll(markerRegex));

  if (matches.length === 0) return result;

  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const pNum = parseInt(m[1] || m[2] || m[3] || m[4] || m[5], 10);
    if (!expectedPages.includes(pNum)) continue;
    const start = (m.index ?? 0) + m[0].length;
    const end = i + 1 < matches.length ? (matches[i + 1].index ?? rawText.length) : rawText.length;
    const body = cleanOcrText(rawText.slice(start, end));
    if (body) {
      result.set(pNum, body);
    }
  }

  return result;
}

/**
 * Vision AI OCR powered by Groq multimodal model (default: qwen/qwen3.8-27b).
 * Accurately transcribes handwritten notes, mathematical equations, tables, and diagrams.
 * Uses 3-up side-by-side Pillow compositing + minimal TPM refill pacing to stay fast (~25-50s for 15 pages).
 */
async function runGroqVisionOcr(
  targetPages: { pageNum: number; imagePath: string }[],
  tempDir: string,
  options: { timeoutMs?: number } = {}
): Promise<OcrPageResult[] | null> {
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey || targetPages.length === 0) return null;

  const model = process.env.GROQ_VISION_MODEL?.trim() || 'qwen/qwen3.8-27b';
  const deadline = Date.now() + (options.timeoutMs || 285000);
  const pageByNum = new Map(targetPages.map((p) => [p.pageNum, p.imagePath]));
  const extractedMap = new Map<number, string>();

  // Build 3-up composites for ~3x token & speed efficiency (falls back to single pages cleanly)
  const compositeBatches = await buildVisionComposites(targetPages, tempDir);
  const batches: VisionBatchSpec[] =
    compositeBatches && compositeBatches.length > 0
      ? compositeBatches
      : targetPages.map((p) => ({
          batchId: `single_${p.pageNum}`,
          imagePath: p.imagePath,
          pageNums: [p.pageNum],
        }));

  let lastRemainingTokens: number | null = null;
  let lastLimitTokens = 8000;
  let lastResetTokensMs = 0;
  let lastResponseAt = 0;

  const waitForTokenBudget = async (estimatedNeeded: number): Promise<void> => {
    if (lastRemainingTokens !== null && lastRemainingTokens < estimatedNeeded && lastResetTokensMs > 0) {
      const elapsed = Date.now() - lastResponseAt;
      const refillRatePerMs = Math.max(1, lastLimitTokens) / 60000;
      const tokensShort = Math.max(0, estimatedNeeded - lastRemainingTokens);
      const partialWait = Math.ceil(tokensShort / refillRatePerMs) + 600;
      const fullResetRemaining = Math.max(0, lastResetTokensMs - elapsed + 300);
      const waitNeeded = Math.min(fullResetRemaining, partialWait, 22000);
      if (waitNeeded > 300 && Date.now() + waitNeeded < deadline - 5000) {
        console.log(
          `[Server OCR] Groq Vision TPM pacing: waiting ${(waitNeeded / 1000).toFixed(1)}s for ~${tokensShort} tokens...`
        );
        await sleepMs(waitNeeded);
      }
      lastRemainingTokens = null;
    }
  };

  const callGroqVision = async (imagePath: string, pageNums: number[]): Promise<string | null> => {
    if (!fs.existsSync(imagePath)) return null;
    const ext = path.extname(imagePath).toLowerCase();
    const mime = ext === '.png' ? 'image/png' : 'image/jpeg';
    const b64 = fs.readFileSync(imagePath).toString('base64');

    const prompt =
      pageNums.length > 1
        ? `This image has ${pageNums.length} handwritten/printed study pages left-to-right (${pageNums.map((n) => `=== PAGE ${n} ===`).join(', ')}).
Transcribe ONLY the EXACT words, headings, lists, formulas, and diagrams visibly written on each page verbatim.
Rules:
- Start each page strictly with === PAGE N === on its own line.
- NEVER invent, guess, or generate generic textbook definitions/examples not literally written on the page.
- For any flowchart, precedence graph, MapReduce diagram, or cycle, draw a clear 2D Unicode box-and-arrow diagram (┌─┐ │ └─┘ ──▶ ▼) preserving exact labels and arrows.
- Ignore faint diagonal background watermarks. Output ONLY the transcribed text, no <think> tags.`
        : `Transcribe ONLY the EXACT words, headings, lists, formulas, and diagrams visibly written on this page verbatim. NEVER invent, guess, or generate generic textbook definitions not literally written on the page. For any flowchart or diagram, draw a clear 2D Unicode box-and-arrow diagram (┌─┐ │ └─┘ ──▶ ▼) preserving exact labels and arrows. Ignore faint diagonal background watermarks. Output ONLY the transcribed text, no <think> tags.`;

    const maxTokensForBatch = pageNums.length > 1 ? 950 : 750;
    const estimatedTokens = (pageNums.length > 1 ? 1850 : 1200) + maxTokensForBatch;

    for (let attempt = 0; attempt < 6; attempt++) {
      if (Date.now() > deadline - 5000) return null;

      await waitForTokenBudget(estimatedTokens);

      try {
        const controller = new AbortController();
        const reqTimer = setTimeout(() => controller.abort(), 45000);
        const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model,
            messages: [
              {
                role: 'system',
                content:
                  'You are a strict verbatim academic OCR engine. Transcribe ONLY the exact handwritten and printed words visible in the image. NEVER hallucinate, paraphrase, or write generic textbook content that is not literally written in the image. Draw clear 2D Unicode box-and-arrow diagrams (┌─┐ │ └─┘ ──▶ ▼) for diagrams. No <think> tags or commentary.',
              },
              {
                role: 'user',
                content: [
                  { type: 'text', text: prompt },
                  { type: 'image_url', image_url: { url: `data:${mime};base64,${b64}` } },
                ],
              },
            ],
            temperature: 0.0,
            frequency_penalty: 0.3,
            max_tokens: maxTokensForBatch,
          }),
          signal: controller.signal,
        });
        clearTimeout(reqTimer);

        lastResponseAt = Date.now();
        const limitTokHeader = res.headers.get('x-ratelimit-limit-tokens');
        const remTokHeader = res.headers.get('x-ratelimit-remaining-tokens');
        const resetTokHeader = res.headers.get('x-ratelimit-reset-tokens');
        if (limitTokHeader !== null) {
          const parsedLim = parseInt(limitTokHeader, 10);
          if (Number.isFinite(parsedLim) && parsedLim > 0) lastLimitTokens = parsedLim;
        }
        if (remTokHeader !== null) {
          const parsedRem = parseInt(remTokHeader, 10);
          if (Number.isFinite(parsedRem)) lastRemainingTokens = parsedRem;
        }
        if (resetTokHeader) {
          lastResetTokensMs = parseRateLimitDurationMs(resetTokHeader);
        }

        if (res.status === 429) {
          const errBody = await res.text().catch(() => '');
          let waitMs = parseRateLimitDurationMs(res.headers.get('retry-after')) || lastResetTokensMs;
          const msgMatch = errBody.match(/try again in\s+([0-9.]+)\s*(ms|s|m)/i);
          if (msgMatch) {
            waitMs = parseRateLimitDurationMs(`${msgMatch[1]}${msgMatch[2]}`);
          }
          waitMs = Math.min(Math.max(waitMs + 500, 2500), 62000);
          if (Date.now() + waitMs > deadline - 5000) {
            console.warn('[Server OCR] Groq Vision hit deadline during 429 backoff.');
            return null;
          }
          console.log(
            `[Server OCR] Groq Vision 429 on pages [${pageNums.join(', ')}], retrying in ${(waitMs / 1000).toFixed(1)}s...`
          );
          await sleepMs(waitMs);
          lastRemainingTokens = null;
          continue;
        }

        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          console.warn(`[Server OCR] Groq Vision HTTP ${res.status} on pages [${pageNums.join(', ')}]: ${errText.slice(0, 240)}`);
          if (res.status === 401 || res.status === 404) return null;
          await sleepMs(1500);
          continue;
        }

        const data = await res.json();
        const content = cleanVisionModelOutput(data?.choices?.[0]?.message?.content || '');
        if (!content) continue;
        return content;
      } catch (err: any) {
        console.warn(`[Server OCR] Groq Vision request error on pages [${pageNums.join(', ')}]:`, err?.message || err);
        await sleepMs(1500);
      }
    }

    return null;
  };

  const retrySinglePages: number[] = [];

  // Process batches sequentially with exact TPM header pacing to prevent concurrent 429 collisions
  for (const batch of batches) {
    if (Date.now() > deadline - 5000) break;

    const rawOut = await callGroqVision(batch.imagePath, batch.pageNums);
    if (!rawOut) {
      if (batch.pageNums.length > 1) {
        retrySinglePages.push(...batch.pageNums);
      }
      continue;
    }

    const parsedMap = parseCompositePageTexts(rawOut, batch.pageNums);
    for (const pNum of batch.pageNums) {
      const pageText = parsedMap.get(pNum);
      if (pageText && pageText.length >= 15 && !hasRepetitionLoop(pageText)) {
        extractedMap.set(pNum, pageText);
      } else if (batch.pageNums.length > 1) {
        retrySinglePages.push(pNum);
      } else if (pageText) {
        extractedMap.set(pNum, pageText);
      }
    }
  }

  // Fallback individual retry for any page that didn't parse cleanly out of a 2-up composite
  for (const pNum of retrySinglePages) {
    if (extractedMap.has(pNum)) continue;
    if (Date.now() > deadline - 5000) break;
    const singlePath = pageByNum.get(pNum);
    if (!singlePath) continue;
    console.log(`[Server OCR] Retrying page ${pNum} individually with Groq Vision...`);
    const singleOut = await callGroqVision(singlePath, [pNum]);
    if (singleOut && !hasRepetitionLoop(singleOut)) {
      extractedMap.set(pNum, singleOut);
    }
  }

  if (extractedMap.size === 0) return null;

  const pages: OcrPageResult[] = Array.from(extractedMap.entries())
    .map(([num, text]) => ({ num, text }))
    .sort((a, b) => a.num - b.num);

  return pages;
}

/**
 * High-speed Server-side OCR engine that converts scanned, slide, diagram,
 * and handwritten PDF pages into indexed text using:
 * 1. Ultra-fast pure Node.js embedded JPEG extractor (~70ms for 15 pages, zero Python startup!)
 * 2. Automatic PyMuPDF fallback ONLY for non-JPEG / vector-diagram / rotated pages
 * 3. Native Windows WinRT OCR for crisp printed scans (~3-8s, zero API tokens)
 * 4. Automatic Groq Vision AI OCR escalation (with 2-up compositing & smart TPM pacing)
 *    for handwritten notes, garbled OCR pages, or complex diagrams!
 * 5. Tesseract.js offline fallback if both Windows Native OCR and Groq Vision are unavailable
 */
export async function runServerPdfOcr(
  source: Buffer | string,
  options: {
    sparsePages?: number[];
    maxPages?: number;
    dpi?: number;
    concurrency?: number;
    skipVisionOcr?: boolean;
    preferVisionOcr?: boolean;
  } = {}
): Promise<ServerOcrResult> {
  const maxPages = options.maxPages || 25;
  const dpi = options.dpi || 120;
  const concurrency = Math.min(2, Math.max(1, options.concurrency || 2));
  const tempDir = path.join(
    os.tmpdir(),
    `ocr_pdf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
  );

  try {
    fs.mkdirSync(tempDir, { recursive: true });

    const pdfBuffer = typeof source === 'string' ? fs.readFileSync(source) : source;
    const t0 = Date.now();

    // 1. Try zero-Python pure Node.js page-ordered JPEG extraction first (~70ms!)
    const fastRes = extractEmbeddedPageJpegsFast(pdfBuffer, tempDir, options.sparsePages, maxPages);
    let renderedPages = [...fastRes.pages];
    let totalPages = fastRes.totalPages;

    const targetList =
      Array.isArray(options.sparsePages) && options.sparsePages.length > 0
        ? options.sparsePages.slice(0, maxPages)
        : [];
    const extractedNums = new Set(renderedPages.map((p) => p.pageNum));
    const missingPages = targetList.filter((p) => !extractedNums.has(p));

    // 2. Fall back to Python PyMuPDF ONLY for missing / non-JPEG / vector-diagram pages
    if (renderedPages.length === 0 || missingPages.length > 0) {
      const targetPdfPath =
        typeof source === 'string'
          ? source
          : (() => {
              const p = path.join(tempDir, 'source_doc.pdf');
              fs.writeFileSync(p, pdfBuffer);
              return p;
            })();

      try {
        const pyRes = await renderPdfPagesPython(
          targetPdfPath,
          tempDir,
          missingPages.length > 0 ? missingPages : options.sparsePages,
          maxPages,
          dpi,
          60000
        );
        if (pyRes.totalPages > totalPages) totalPages = pyRes.totalPages;
        for (const p of pyRes.pages) {
          if (!extractedNums.has(p.pageNum)) {
            renderedPages.push(p);
            extractedNums.add(p.pageNum);
          }
        }
      } catch (pyErr: any) {
        console.warn('[Server OCR] Python fallback notice:', pyErr?.message || pyErr);
      }
    }

    renderedPages.sort((a, b) => a.pageNum - b.pageNum);

    if (renderedPages.length === 0) {
      return {
        totalPages,
        pages: [],
        fullText: '',
        success: false,
      };
    }

    console.log(
      `[Server OCR] Extracted ${renderedPages.length}/${totalPages || renderedPages.length} page image(s) in ${Date.now() - t0}ms`
    );

    const hasGroqKey = Boolean(process.env.GROQ_API_KEY?.trim());
    let pages: OcrPageResult[] = [];
    let engine: 'windows-native' | 'groq-vision' | 'hybrid-vision' | 'tesseract-js' = 'windows-native';
    const pageTextMap = new Map<number, string>();
    let needsVisionOcr = false;

    // Fast-track directly to Groq Vision OCR when caller already knows this document is handwritten/visual
    if (options.preferVisionOcr && hasGroqKey && !options.skipVisionOcr) {
      console.log(
        `[Server OCR] Direct Vision AI OCR mode for ${renderedPages.length} page(s) (skipping redundant WinRT pass)...`
      );
      const tVision = Date.now();
      const visionPages = await runGroqVisionOcr(renderedPages, tempDir, { timeoutMs: 285000 });
      if (visionPages && visionPages.length > 0) {
        console.log(
          `[Server OCR] Direct Groq Vision AI OCR transcribed ${visionPages.length}/${renderedPages.length} page(s) in ${Date.now() - tVision}ms`
        );
        for (const vp of visionPages) {
          if (vp.text.trim().length > 0) {
            pageTextMap.set(vp.num, vp.text.trim());
          }
        }
        const missedCount = renderedPages.filter((rp) => !(pageTextMap.get(rp.pageNum) || '').trim()).length;
        needsVisionOcr = missedCount > 0;
        pages = renderedPages.map((rp) => ({
          num: rp.pageNum,
          text:
            pageTextMap.get(rp.pageNum) ||
            '(Handwritten / scanned page — AI Vision OCR pending. Click Re-extract PDF to retry.)',
        }));
        engine = 'groq-vision';
      }
    }

    if (pages.length === 0) {
      // 3. In fast upload mode on large scanned PDFs (> 6 pages), probe only the first 3 pages
      // so handwritten documents are detected in ~3-4s instead of wasting 30s on WinRT OCR!
      const t1 = Date.now();
      let fastProbeHandwritten = false;

      if (options.skipVisionOcr && renderedPages.length > 6 && hasGroqKey) {
        const probeNums = renderedPages.slice(0, 3).map((p) => p.pageNum);
        const probePages = await runWindowsNativeOcrBatch(tempDir, 30000, probeNums);
        const probeMap = new Map((probePages || []).map((p) => [p.num, p.text]));
        const probeLowCount = probeNums.filter((n) => isOcrPageLowQuality(probeMap.get(n) || '')).length;

        if (!probePages || probeLowCount >= 2) {
          fastProbeHandwritten = true;
          needsVisionOcr = true;
          console.log(
            `[Server OCR] Fast probe (${Date.now() - t1}ms): ${probeLowCount}/${probeNums.length} probe page(s) are handwritten/visual. Deferring ${renderedPages.length} pages to background Vision AI OCR.`
          );
          pages = renderedPages.map((rp) => ({
            num: rp.pageNum,
            text: '(Handwritten / scanned page — AI Vision OCR transcribing in background...)',
          }));
        } else {
          // Printed scan! Run WinRT on the remaining pages only
          const remainingNums = renderedPages.slice(3).map((p) => p.pageNum);
          const restPages =
            remainingNums.length > 0 ? await runWindowsNativeOcrBatch(tempDir, 90000, remainingNums) : [];
          pages = [...(probePages || []), ...(restPages || [])];
        }
      } else {
        const nativePages = await runWindowsNativeOcrBatch(tempDir, 90000);
        pages = nativePages ? [...nativePages] : [];
      }

      if (pages.length > 0 && !fastProbeHandwritten) {
        console.log(
          `[Server OCR] Windows Native OCR completed ${pages.length} page(s) in ${Date.now() - t1}ms`
        );
      }

      // 4. Audit OCR quality to detect handwritten notes / garbled text / diagrams
      if (!fastProbeHandwritten) {
        for (const p of pages) {
          pageTextMap.set(p.num, p.text);
        }
        const lowQualityPages = renderedPages.filter((rp) => {
          const txt = pageTextMap.get(rp.pageNum) || '';
          return isOcrPageLowQuality(txt);
        });

        if (lowQualityPages.length > 0 && hasGroqKey) {
          const isHandwrittenDoc =
            pages.length === 0 || lowQualityPages.length >= Math.ceil(renderedPages.length * 0.4);
          const visionTargets = isHandwrittenDoc ? renderedPages : lowQualityPages;

          // Small handwritten/visual PDFs (<= 6 pages) finish Vision OCR inline in ~3-7s.
          // Larger ones defer to background transcription WITHOUT returning garbled WinRT text!
          if (options.skipVisionOcr && visionTargets.length > 6) {
            needsVisionOcr = true;
            console.log(
              `[Server OCR] Fast upload mode: detected ${lowQualityPages.length} handwritten/sparse page(s). Replacing garbled WinRT preview with clean pending markers while background Vision OCR runs.`
            );
            for (const lqp of lowQualityPages) {
              pageTextMap.set(
                lqp.pageNum,
                '(Handwritten / scanned page — AI Vision OCR transcribing in background...)'
              );
            }
            pages = renderedPages.map((rp) => ({
              num: rp.pageNum,
              text: pageTextMap.get(rp.pageNum) || '',
            }));
          } else {
          needsVisionOcr = true;
          console.log(
            `[Server OCR] Detected ${lowQualityPages.length}/${renderedPages.length} handwritten or low-quality OCR page(s). Escalating ${visionTargets.length} page(s) to Groq Vision AI OCR...`
          );

          const t2 = Date.now();
          const visionPages = await runGroqVisionOcr(visionTargets, tempDir, { timeoutMs: 285000 });

          if (visionPages && visionPages.length > 0) {
            console.log(
              `[Server OCR] Groq Vision AI OCR transcribed ${visionPages.length}/${visionTargets.length} page(s) in ${Date.now() - t2}ms`
            );
            for (const vp of visionPages) {
              if (vp.text.trim().length > 0) {
                pageTextMap.set(vp.num, vp.text.trim());
              }
            }
            // Do not keep garbled WinRT output on any remaining un-transcribed low-quality page
            let missedCount = 0;
            for (const lqp of lowQualityPages) {
              if (!visionPages.some((vp) => vp.num === lqp.pageNum && vp.text.trim().length > 0)) {
                missedCount++;
                pageTextMap.set(lqp.pageNum, '(Visual / Diagram page — click Re-extract PDF to retry)');
              }
            }
            pages = renderedPages.map((rp) => ({
              num: rp.pageNum,
              text: pageTextMap.get(rp.pageNum) || '',
            }));
            engine = isHandwrittenDoc ? 'groq-vision' : 'hybrid-vision';
            needsVisionOcr = missedCount > 0;
          } else {
            // Vision OCR failed (e.g. rate limit or transient error) -> do not pollute with WinRT gibberish
            for (const lqp of lowQualityPages) {
              pageTextMap.set(
                lqp.pageNum,
                '(Handwritten / scanned page — AI Vision OCR pending. Click Re-extract PDF if not updated shortly.)'
              );
            }
            pages = renderedPages.map((rp) => ({
              num: rp.pageNum,
              text: pageTextMap.get(rp.pageNum) || '',
            }));
          }
        }
      }
      }
    }

    // 5. Fallback to Tesseract.js ONLY if both Windows Native OCR and Groq Vision produced no pages
    if (pages.length === 0) {
      console.log('[Server OCR] Falling back to Tesseract.js OCR...');
      engine = 'tesseract-js';
      pages = await runTesseractFallbackOcr(renderedPages, concurrency, 45000);
    }

    pages.sort((a, b) => a.num - b.num);

    // Enhance diagrams (e.g. MapReduce word count) with neat ASCII/arrow visual flow
    pages = pages.map((p) => ({
      num: p.num,
      text: enhanceExtractedDiagrams(p.text),
    }));

    const fullText = pages
      .map((p) => {
        const t = p.text.trim();
        return t ? `[Page ${p.num}]\n${t}` : `[Page ${p.num}]\n(Visual / Diagram page)`;
      })
      .join('\n\n');

    return {
      totalPages: totalPages || pages.length,
      pages,
      fullText,
      success: pages.length > 0,
      engine,
      needsVisionOcr,
    };
  } catch (err: any) {
    console.warn('Server-side PDF OCR pipeline encountered error:', err?.message || err);
    return {
      totalPages: 0,
      pages: [],
      fullText: '',
      success: false,
    };
  } finally {
    // Cleanup temporary files
    try {
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    } catch {}
  }
}
