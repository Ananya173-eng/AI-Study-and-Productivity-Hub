export interface DocumentPage {
  num: number;
  text: string;
}

export interface ChunkedSegment {
  chunkIndex: number;
  content: string;
  pageNumber?: number;
  snippet: string;
}

const TARGET_CHUNK_SIZE = 700;
const CHUNK_OVERLAP = 120;

/**
 * Splits arbitrary text into overlapping chunks respecting sentence and paragraph boundaries.
 */
export function chunkText(
  text: string,
  options: { pageNumber?: number; targetSize?: number; overlap?: number } = {}
): ChunkedSegment[] {
  const targetSize = options.targetSize || TARGET_CHUNK_SIZE;
  const overlap = options.overlap || CHUNK_OVERLAP;

  const clean = text
    .replace(/\r\n/g, '\n')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .trim();

  if (!clean) return [];

  // If text is small enough, return as single chunk
  if (clean.length <= targetSize) {
    return [
      {
        chunkIndex: 0,
        content: clean,
        pageNumber: options.pageNumber,
        snippet: clean.slice(0, 220).replace(/\n/g, ' ') + (clean.length > 220 ? '...' : ''),
      },
    ];
  }

  // Split into paragraphs or sentences
  const paragraphs = clean.split(/\n\n+/);
  const segments: string[] = [];

  for (const para of paragraphs) {
    if (para.length > targetSize) {
      // Split large paragraph into sentences
      const sentences = para.split(/(?<=[.!?])\s+/);
      let currentBuf = '';
      for (const s of sentences) {
        if ((currentBuf + ' ' + s).length > targetSize && currentBuf) {
          segments.push(currentBuf.trim());
          currentBuf = s;
        } else {
          currentBuf = currentBuf ? `${currentBuf} ${s}` : s;
        }
      }
      if (currentBuf) segments.push(currentBuf.trim());
    } else {
      segments.push(para.trim());
    }
  }

  // Merge segments into target size with overlap
  const chunks: ChunkedSegment[] = [];
  let currentChunk = '';
  let chunkIdx = 0;

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (!seg) continue;

    if ((currentChunk + '\n\n' + seg).length > targetSize && currentChunk) {
      chunks.push({
        chunkIndex: chunkIdx++,
        content: currentChunk.trim(),
        pageNumber: options.pageNumber,
        snippet: currentChunk.slice(0, 220).replace(/\n/g, ' ') + '...',
      });

      // Retain overlap from end of current chunk
      const words = currentChunk.split(/\s+/);
      const overlapWords = words.slice(-Math.min(25, Math.floor(overlap / 6))).join(' ');
      currentChunk = overlapWords ? `${overlapWords}\n\n${seg}` : seg;
    } else {
      currentChunk = currentChunk ? `${currentChunk}\n\n${seg}` : seg;
    }
  }

  if (currentChunk.trim()) {
    chunks.push({
      chunkIndex: chunkIdx++,
      content: currentChunk.trim(),
      pageNumber: options.pageNumber,
      snippet: currentChunk.slice(0, 220).replace(/\n/g, ' ') + (currentChunk.length > 220 ? '...' : ''),
    });
  }

  return chunks;
}

/**
 * Chunks a multi-page PDF document preserving exact page numbers for each chunk.
 */
export function chunkPdfPages(pages: DocumentPage[]): ChunkedSegment[] {
  const allChunks: ChunkedSegment[] = [];
  let globalChunkIndex = 0;

  for (const page of pages) {
    if (!page.text || page.text.trim().length === 0) continue;

    const pageChunks = chunkText(page.text, { pageNumber: page.num });
    for (const chunk of pageChunks) {
      allChunks.push({
        ...chunk,
        chunkIndex: globalChunkIndex++,
        pageNumber: page.num,
      });
    }
  }

  return allChunks;
}
