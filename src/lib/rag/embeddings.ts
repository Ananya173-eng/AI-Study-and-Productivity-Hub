/**
 * Semantic Vector Embeddings & Hybrid Relevance Engine
 * Combines 256-dimensional normalized embeddings with exact keyword & phrase matching
 * so RAG retrieval works accurately for both conceptual and keyword queries.
 */

export const EMBEDDING_DIM = 256;

const STOPWORDS = new Set([
  'a', 'about', 'above', 'after', 'again', 'against', 'all', 'am', 'an', 'and', 'any',
  'are', 'as', 'at', 'be', 'because', 'been', 'before', 'being', 'below', 'between',
  'both', 'but', 'by', 'can', 'could', 'define', 'describe', 'did', 'do', 'does', 'doing',
  'down', 'during', 'each', 'explain', 'few', 'for', 'from', 'further', 'give', 'had',
  'has', 'have', 'having', 'he', 'her', 'here', 'hers', 'herself', 'him', 'himself',
  'his', 'how', 'i', 'if', 'in', 'into', 'is', 'it', 'its', 'itself', 'just', 'list',
  'me', 'more', 'most', 'my', 'myself', 'no', 'nor', 'not', 'of', 'off', 'on', 'once',
  'only', 'or', 'other', 'ought', 'our', 'ours', 'ourselves', 'out', 'over', 'own',
  'please', 'same', 'she', 'should', 'show', 'so', 'some', 'such', 'tell', 'than',
  'that', 'the', 'their', 'theirs', 'them', 'themselves', 'then', 'there', 'these',
  'they', 'this', 'those', 'through', 'to', 'too', 'under', 'until', 'up', 'very',
  'was', 'we', 'were', 'what', 'whats', 'when', 'where', 'which', 'while', 'who',
  'whom', 'why', 'with', 'would', 'you', 'your', 'yours', 'yourself', 'yourselves',
]);

function fnv1a(str: string, seed: number = 0x811c9dc5): number {
  let hval = seed;
  for (let i = 0; i < str.length; i++) {
    hval ^= str.charCodeAt(i);
    hval += (hval << 1) + (hval << 4) + (hval << 7) + (hval << 8) + (hval << 24);
  }
  return hval >>> 0;
}

export function extractMeaningfulTerms(text: string): string[] {
  const clean = (text || '')
    .toLowerCase()
    .replace(/[^a-z0-9_\-\s]/g, ' ');
  return Array.from(
    new Set(
      clean
        .split(/\s+/)
        .filter((t) => t.length > 1 && !STOPWORDS.has(t))
    )
  );
}

function extractFeatures(text: string): Map<string, number> {
  const features = new Map<string, number>();
  const clean = (text || '').toLowerCase().replace(/[^a-z0-9_\-\s]/g, ' ');
  const tokens = clean.split(/\s+/).filter((t) => t.length > 1);

  for (const token of tokens) {
    if (STOPWORDS.has(token)) continue;

    features.set(token, (features.get(token) || 0) + 2.5);

    if (token.length >= 4) {
      for (let i = 0; i <= token.length - 3; i++) {
        const tri = token.slice(i, i + 3);
        features.set(`_tri_${tri}`, (features.get(`_tri_${tri}`) || 0) + 0.5);
      }
    }
  }

  return features;
}

/**
 * Generates a 256-dimensional unit-normalized dense embedding vector.
 */
export function generateEmbedding(text: string): number[] {
  const vector = new Float32Array(EMBEDDING_DIM);
  const features = extractFeatures(text);

  if (features.size === 0) {
    return Array.from(vector);
  }

  for (const [feature, weight] of features.entries()) {
    const h1 = fnv1a(feature, 0x811c9dc5);
    const h2 = fnv1a(feature, 0x9e3779b9);

    const dim1 = h1 % EMBEDDING_DIM;
    const dim2 = (h1 + h2) % EMBEDDING_DIM;

    const sign1 = h1 & 0x1000 ? 1 : -1;
    const sign2 = h2 & 0x1000 ? 1 : -1;

    vector[dim1] += weight * sign1;
    vector[dim2] += weight * sign2 * 0.7;
  }

  let sumSq = 0;
  for (let i = 0; i < EMBEDDING_DIM; i++) {
    sumSq += vector[i] * vector[i];
  }

  const norm = Math.sqrt(sumSq);
  if (norm > 0) {
    for (let i = 0; i < EMBEDDING_DIM; i++) {
      vector[i] /= norm;
    }
  }

  return Array.from(vector);
}

/**
 * Computes raw non-negative cosine similarity in [0, 1] between two normalized vectors.
 */
export function cosineSimilarity(vecA: number[], vecB: number[]): number {
  if (!vecA || !vecB || vecA.length !== vecB.length) return 0;

  let dotProduct = 0;
  for (let i = 0; i < vecA.length; i++) {
    dotProduct += vecA[i] * vecB[i];
  }

  return Math.max(0, Math.min(1, dotProduct));
}

/**
 * Computes hybrid relevance score combining dense vector similarity with lexical/phrase matching.
 */
export function computeHybridScore(
  query: string,
  queryEmbedding: number[],
  chunkContent: string,
  documentTitle: string,
  chunkEmbedding: number[]
): number {
  const vectorSim = cosineSimilarity(queryEmbedding, chunkEmbedding);
  const terms = extractMeaningfulTerms(query);
  const contentLower = chunkContent.toLowerCase();
  const titleLower = (documentTitle || '').toLowerCase();

  if (terms.length === 0) {
    return vectorSim;
  }

  let matchedTerms = 0;
  let exactWordHits = 0;
  let titleHits = 0;

  for (const term of terms) {
    if (contentLower.includes(term)) {
      matchedTerms += 1;
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`\\b${escaped}\\b`, 'i').test(contentLower)) {
        exactWordHits += 1;
      }
    }
    if (titleLower.includes(term)) {
      titleHits += 1;
    }
  }

  const termRecall = matchedTerms / terms.length;
  const exactRecall = exactWordHits / terms.length;
  const titleBonus = (titleHits / terms.length) * 0.12;

  // Phrase match bonus for multi-word concepts (e.g., "protocols and addressing")
  const normalizedPhrase = terms.join(' ');
  const phraseBonus =
    terms.length >= 2 && contentLower.includes(normalizedPhrase) ? 0.22 : 0;

  const lexicalScore = Math.min(1, termRecall * 0.6 + exactRecall * 0.4);
  const combined = vectorSim * 0.35 + lexicalScore * 0.65 + phraseBonus + titleBonus;

  return Math.max(0, Math.min(1, combined));
}
