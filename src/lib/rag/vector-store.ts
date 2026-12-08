import crypto from 'crypto';
import { prisma } from '@/lib/prisma';
import { dbService } from '@/lib/db-service';
import { chunkPdfPages, chunkText, DocumentPage, ChunkedSegment } from './chunker';
import { generateEmbedding, computeHybridScore } from './embeddings';

export interface VectorSearchResult {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  documentType: 'pdf' | 'note';
  pageNumber?: number;
  content: string;
  snippet: string;
  score: number;
}

export interface StoredChunk {
  id: string;
  userId: string;
  documentId: string;
  documentTitle: string;
  documentType: 'pdf' | 'note';
  pageNumber?: number;
  chunkIndex: number;
  content: string;
  embedding: number[];
}

function isPlaceholderChunk(content: string): boolean {
  const c = (content || '').trim();
  return (
    c.includes('[Note: This PDF is an image-scanned document') ||
    c.includes('This PDF document has been parsed and indexed into your AI study workspace') ||
    c.includes('[Visual/Scanned PDF: No embedded text layer') ||
    c.includes('[Visual/Diagram Document:') ||
    c.includes('AI Vision OCR transcribing') ||
    c.includes('Handwritten / scanned page — AI Vision OCR')
  );
}

/**
 * Extracts [Page N] blocks from combined PDF text when explicit pages array isn't passed.
 */
export function parsePageMarkersFromText(content: string): DocumentPage[] | null {
  if (!content) return null;
  const regex = /(?:^|\n)\[Page\s+(\d+)\]\s*\n/g;
  const matches = Array.from(content.matchAll(regex));
  if (matches.length === 0) return null;

  const pages: DocumentPage[] = [];
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const num = parseInt(m[1], 10);
    const start = (m.index ?? 0) + m[0].length;
    const end = i + 1 < matches.length ? (matches[i + 1].index ?? content.length) : content.length;
    const text = content.slice(start, end).trim();
    if (text && text !== '(Visual / Diagram page)') {
      pages.push({ num, text });
    }
  }
  return pages.length > 0 ? pages : null;
}

class ResilientChunkStore {
  private chunksByUser: Map<string, StoredChunk[]> = new Map();
  private signatures: Map<string, { sig: string; hasPages: boolean }> = new Map();

  getUserChunks(userId: string): StoredChunk[] {
    return this.chunksByUser.get(userId) || [];
  }

  getSignature(userId: string, documentId: string) {
    return this.signatures.get(`${userId}:${documentId}`);
  }

  saveChunks(userId: string, documentId: string, chunks: StoredChunk[], sig: string, hasPages: boolean): void {
    const existing = this.getUserChunks(userId);
    const filtered = existing.filter((c) => c.documentId !== documentId);
    this.chunksByUser.set(userId, [...filtered, ...chunks]);
    this.signatures.set(`${userId}:${documentId}`, { sig, hasPages });
  }

  deleteDocumentChunks(userId: string, documentId: string): void {
    const existing = this.getUserChunks(userId);
    this.chunksByUser.set(
      userId,
      existing.filter((c) => c.documentId !== documentId)
    );
    this.signatures.delete(`${userId}:${documentId}`);
  }
}

const globalForVector = globalThis as unknown as {
  __resilientChunkStore?: ResilientChunkStore;
};
const resilientChunkStore = globalForVector.__resilientChunkStore || new ResilientChunkStore();
globalForVector.__resilientChunkStore = resilientChunkStore;

export const vectorStore = {
  /**
   * Indexes a multi-page PDF document into semantic vector chunks with exact page tracking.
   */
  async indexPdfDocument(
    userId: string,
    documentId: string,
    documentTitle: string,
    pages: DocumentPage[]
  ): Promise<number> {
    const validPages = (pages || []).filter((p) => p && p.text && p.text.trim().length > 0);
    if (validPages.length === 0) return 0;

    const sig = crypto
      .createHash('md5')
      .update(JSON.stringify(validPages.map((p) => [p.num, p.text])))
      .digest('hex');

    const existingSig = resilientChunkStore.getSignature(userId, documentId);
    if (existingSig && existingSig.sig === sig && existingSig.hasPages) {
      return resilientChunkStore.getUserChunks(userId).filter((c) => c.documentId === documentId).length;
    }

    const segments = chunkPdfPages(validPages);
    return this.persistSegments(userId, documentId, documentTitle, 'pdf', segments, sig, true);
  },

  /**
   * Indexes a study note into semantic vector chunks.
   */
  async indexNoteDocument(
    userId: string,
    documentId: string,
    documentTitle: string,
    content: string
  ): Promise<number> {
    return this.indexGenericDocument(userId, documentId, documentTitle, 'note', content);
  },

  /**
   * Indexes text content, automatically preserving [Page N] boundaries when present.
   */
  async indexGenericDocument(
    userId: string,
    documentId: string,
    documentTitle: string,
    documentType: 'pdf' | 'note',
    content: string
  ): Promise<number> {
    if (!content || !content.trim()) return 0;

    // Automatically preserve [Page N] structure if present in fullText
    if (documentType === 'pdf') {
      const parsedPages = parsePageMarkersFromText(content);
      if (parsedPages && parsedPages.length > 0) {
        return this.indexPdfDocument(userId, documentId, documentTitle, parsedPages);
      }
    }

    const existingSig = resilientChunkStore.getSignature(userId, documentId);
    // Do NOT overwrite page-tracked chunks with page-less chunks
    if (existingSig && existingSig.hasPages) {
      return resilientChunkStore.getUserChunks(userId).filter((c) => c.documentId === documentId).length;
    }

    const sig = crypto.createHash('md5').update(content).digest('hex');
    if (existingSig && existingSig.sig === sig) {
      return resilientChunkStore.getUserChunks(userId).filter((c) => c.documentId === documentId).length;
    }

    const segments = chunkText(content, documentType === 'pdf' ? { pageNumber: 1 } : {});
    return this.persistSegments(userId, documentId, documentTitle, documentType, segments, sig, false);
  },

  /**
   * Persists chunked segments with computed embeddings to database or resilient store.
   */
  async persistSegments(
    userId: string,
    documentId: string,
    documentTitle: string,
    documentType: 'pdf' | 'note',
    segments: ChunkedSegment[],
    sig: string = '',
    hasPages: boolean = false
  ): Promise<number> {
    if (!segments || segments.length === 0) return 0;

    const storedChunks: StoredChunk[] = segments.map((seg) => {
      const embedding = generateEmbedding(seg.content);
      return {
        id: `chk_${Date.now()}_${seg.chunkIndex}_${Math.random().toString(36).substring(2, 6)}`,
        userId,
        documentId,
        documentTitle,
        documentType,
        pageNumber: seg.pageNumber,
        chunkIndex: seg.chunkIndex,
        content: seg.content,
        embedding,
      };
    });

    const hasDb = await dbService.isPostgresConnected().catch(() => false);
    if (hasDb) {
      try {
        await prisma.documentChunk.deleteMany({
          where: { userId, documentId },
        });

        await prisma.documentChunk.createMany({
          data: storedChunks.map((c) => ({
            id: c.id,
            userId: c.userId,
            documentId: c.documentId,
            documentTitle: c.documentTitle,
            documentType: c.documentType,
            pageNumber: c.pageNumber || null,
            chunkIndex: c.chunkIndex,
            content: c.content,
            embedding: JSON.stringify(c.embedding),
          })),
        });
      } catch (err) {
        console.warn('Prisma vector chunk persistence notice, using memory vector store:', err);
      }
    }

    resilientChunkStore.saveChunks(userId, documentId, storedChunks, sig, hasPages);
    return storedChunks.length;
  },

  /**
   * Hybrid semantic + keyword search across user chunks with strict document scoping.
   */
  async search(
    userId: string,
    query: string,
    options: {
      topK?: number;
      documentId?: string;
      minScore?: number;
    } = {}
  ): Promise<VectorSearchResult[]> {
    const topK = options.topK || 6;
    const minScore = options.minScore ?? 0.12;
    const queryEmbedding = generateEmbedding(query);
    let candidates: StoredChunk[] = [];

    const hasDb = await dbService.isPostgresConnected().catch(() => false);
    if (hasDb) {
      try {
        const whereClause: any = { userId };
        if (options.documentId && options.documentId !== 'all') {
          whereClause.documentId = options.documentId;
        }

        const records = await prisma.documentChunk.findMany({
          where: whereClause,
        });

        if (records && records.length > 0) {
          candidates = records.map((r) => ({
            id: r.id,
            userId: r.userId,
            documentId: r.documentId,
            documentTitle: r.documentTitle,
            documentType: r.documentType as any,
            pageNumber: r.pageNumber || undefined,
            chunkIndex: r.chunkIndex,
            content: r.content,
            embedding: typeof r.embedding === 'string' ? JSON.parse(r.embedding) : r.embedding,
          }));
        }
      } catch {
        // Fallback handled below
      }
    }

    if (candidates.length === 0) {
      candidates = resilientChunkStore.getUserChunks(userId);
      if (options.documentId && options.documentId !== 'all') {
        candidates = candidates.filter((c) => c.documentId === options.documentId);
      }
    }

    if (candidates.length === 0) return [];

    // Prefer real extracted chunks over old placeholder chunks
    const realCandidates = candidates.filter((c) => !isPlaceholderChunk(c.content));
    const pool = realCandidates.length > 0 ? realCandidates : candidates;

    // Detect explicit page reference in query (e.g., "page 2", "p. 3")
    const pageRefMatch = query.match(/\b(?:page|pg|p\.?)\s*(\d+)\b/i);
    const requestedPage = pageRefMatch ? parseInt(pageRefMatch[1], 10) : null;

    const allScored: VectorSearchResult[] = pool.map((chunk) => {
      let score = computeHybridScore(
        query,
        queryEmbedding,
        chunk.content,
        chunk.documentTitle,
        chunk.embedding
      );
      if (requestedPage && chunk.pageNumber === requestedPage) {
        score = Math.min(1, score + 0.35);
      }
      return {
        chunkId: chunk.id,
        documentId: chunk.documentId,
        documentTitle: chunk.documentTitle,
        documentType: chunk.documentType,
        pageNumber: chunk.pageNumber,
        content: chunk.content,
        snippet:
          chunk.content.slice(0, 220).replace(/\n/g, ' ') +
          (chunk.content.length > 220 ? '...' : ''),
        score,
      };
    });

    const filtered = allScored
      .filter((item) => item.score >= minScore)
      .sort((a, b) => b.score - a.score);

    if (filtered.length > 0) {
      return filtered.slice(0, topK);
    }

    // For single-document scoped queries or broad overview questions, return top chunks in page order
    if (options.documentId && options.documentId !== 'all') {
      return [...allScored]
        .sort((a, b) => (a.pageNumber || 1) - (b.pageNumber || 1))
        .slice(0, topK);
    }

    return [...allScored].sort((a, b) => b.score - a.score).slice(0, topK);
  },

  /**
   * Deletes chunks associated with a document.
   */
  async deleteDocument(userId: string, documentId: string): Promise<void> {
    try {
      const hasDb = await dbService.isPostgresConnected().catch(() => false);
      if (hasDb) {
        await prisma.documentChunk.deleteMany({
          where: { userId, documentId },
        });
      }
    } catch {}
    resilientChunkStore.deleteDocumentChunks(userId, documentId);
  },
};
