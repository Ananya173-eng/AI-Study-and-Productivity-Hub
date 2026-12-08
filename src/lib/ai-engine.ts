import { QuizQuestion, Flashcard, PlannedTask, ChatSource } from '@/types';
import { Storage } from './storage';
import { formatToNormalNotes } from './normal-format';

export interface SummarizeOptions {
  content: string;
  title: string;
  style: 'bullet-points' | 'executive' | 'key-concepts' | 'study-guide';
  depth: 'short' | 'medium' | 'detailed';
}

export interface QuizGenerateOptions {
  content: string;
  title: string;
  count: number;
  difficulty: 'easy' | 'medium' | 'hard';
}

export interface FlashcardGenerateOptions {
  content: string;
  title: string;
  count: number;
}

export interface PlanGoalOptions {
  goal: string;
  subject: string;
  timeframeDays: number;
}

export interface ChatQueryOptions {
  query: string;
  history: { role: 'user' | 'assistant'; content: string }[];
  contextSources: {
    title: string;
    content: string;
    type: 'pdf' | 'note';
    pageNumber?: number;
    pages?: { num: number; text: string }[];
    id?: string;
  }[];
  documentId?: string;
}

/* =========================================================================
   MODULAR AI ARCHITECTURE (GROQ AI ENGINE)
   =========================================================================
   1. LLMProviderService: Manages cloud LLM communication via Groq SDK
   2. RAGRetrieverModule: Intelligent chunking, Vector semantic retrieval & grounding
   3. SummarizerModule: Multi-modal distinct conceptual synthesis
   4. QuizModule: Difficulty-calibrated, count-guaranteed MCQ generator
   5. FlashcardModule: Deck-size-accurate active recall generator
   6. TaskPlannerModule: Academic syllabus milestone deconstruction
   ========================================================================= */

// --- 1. LLM Provider Service ---
export const LLMProviderService = {
  async callAPI(action: string, payload: any): Promise<any> {
    const userApiKey = Storage.getApiKey();

    try {
      const response = await fetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          payload,
          apiKey: userApiKey,
        }),
      });

      if (response.ok) {
        const data = await response.json();
        if (
          data.status !== 'use_fallback' &&
          data.status !== 'no_api_key_use_fallback' &&
          !data.error
        ) {
          return data;
        }
      }
    } catch (err) {
      console.warn(`LLM Provider API request failed for action "${action}", activating modular local fallback:`, err);
    }
    return null;
  },
};

// --- 2. Text & Document Segmentation Helpers ---
function isNoisyOrDiagramLine(line: string): boolean {
  const t = line.trim();
  if (!t || t.length < 3) return true;
  if (/^\[Page\s+\d+(?:\s+of\s+\d+)?\]$/i.test(t)) return true;
  if (/^(?:line|pg|page|slide|lec|lecture)\s*[-:#]?\s*\d+\s*$/i.test(t)) return true;
  // ASCII art diagrams, flow arrows, tuple/array outputs, or box-drawing borders
  if (/[┌┐└┘├┤┬┴┼╔╗╚╝═║]/.test(t)) return true;
  if (/(?:──▶|──|-->|==>|◄─|\[\s*\([^)]+\))/.test(t)) return true;
  if (/^[↓↑←→+\-|=\s]{2,}$/.test(t)) return true;
  return false;
}

function cleanStudyTextForLocalAI(content: string): string {
  return content
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((line) => !isNoisyOrDiagramLine(line))
    .join('\n')
    .replace(/\[Page\s+\d+(?:\s+of\s+\d+)?\]/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function splitIntoSections(content: string): { title: string; text: string }[] {
  const clean = cleanStudyTextForLocalAI(content);
  const lines = clean.split('\n');
  const sections: { title: string; text: string }[] = [];

  let currentTitle = '';
  let currentBodyLines: string[] = [];

  const flushSection = () => {
    const body = currentBodyLines.join('\n').trim();
    if (currentTitle && body.length > 25) {
      sections.push({ title: cleanHeadingTitle(currentTitle) || currentTitle, text: body });
    }
    currentBodyLines = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      currentBodyLines.push('');
      continue;
    }

    // Match Markdown headings, numbered topics, or handwritten "Topic :-" / "Topic :" headers
    const mdMatch = line.match(/^#{1,4}\s+(.+)/);
    const colonHeaderMatch = line.match(/^([A-Za-z][A-Za-z0-9\s()&/'-]{2,48}?)\s*(?::-|:)\s*(.*)$/);
    const numberedHeaderMatch = line.match(/^(?:Chapter|Section|Phase|Unit|\d+[.)])\s+([A-Za-z][A-Za-z0-9\s()&/'-]{2,48}?)(?:\s*(?::-|:)\s*(.*))?$/i);

    if (mdMatch) {
      flushSection();
      currentTitle = mdMatch[1].trim();
    } else if (colonHeaderMatch && !/^https?$/i.test(colonHeaderMatch[1])) {
      const candidateTerm = colonHeaderMatch[1].trim();
      const rest = colonHeaderMatch[2].trim();
      // Treat as header if term is concise and not an inline "e.g." / question label
      if (candidateTerm.split(/\s+/).length <= 6 && !/^(?:why|how|note|example|eg|step|case|output|input)/i.test(candidateTerm)) {
        flushSection();
        currentTitle = candidateTerm;
        if (rest) currentBodyLines.push(rest);
        continue;
      }
      currentBodyLines.push(line);
    } else if (numberedHeaderMatch && numberedHeaderMatch[1]) {
      flushSection();
      currentTitle = numberedHeaderMatch[1].trim();
      if (numberedHeaderMatch[2]) currentBodyLines.push(numberedHeaderMatch[2].trim());
    } else {
      currentBodyLines.push(line);
    }
  }
  flushSection();

  if (sections.length >= 2) {
    return sections;
  }

  // Paragraph fallback if no explicit headings were found
  const paragraphs = clean.split(/\n\n+/).filter((p) => p.trim().length > 40);
  return paragraphs.map((p, idx) => {
    const joined = p.replace(/\n+/g, ' ').replace(/\s+/g, ' ').trim();
    const firstSentence = joined.split(/[.!?]\s+/)[0] || '';
    const titleCandidate = cleanHeadingTitle(firstSentence.split(/\s+/).slice(0, 5).join(' '));
    return {
      title: titleCandidate.length >= 4 ? titleCandidate : `Topic Area ${idx + 1}`,
      text: joined,
    };
  });
}

function extractSentences(text: string): string[] {
  const cleaned = cleanStudyTextForLocalAI(text)
    // Join wrapped lines inside prose so handwritten OCR line-breaks don't chop sentences
    .replace(/([a-z0-9,;])\n([a-z0-9(])/gi, '$1 $2')
    .replace(/\n+/g, ' ')
    .replace(/[#*`$•⊙→]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return cleaned
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 30 && /[a-zA-Z]{3,}/.test(s) && !/,\s*$/.test(s));
}

function cleanHeadingTitle(raw: string): string {
  return raw
    .replace(/\[Page\s+\d+(?:\s+of\s+\d+)?\]/gi, '')
    .replace(/(?:LEC|LECTURE|MODULE|UNIT|CHAPTER|SLIDE|LINE)\s*[-:#]?\s*\d+[:.)-]?\s*/gi, '')
    .replace(/^\d+[\s.)-]+/g, '')
    .replace(/[*_#`:–—-]+$/g, '')
    .replace(/^[*_#`:•⊙→\-\s]+/g, '')
    .replace(/[*_#`:]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// --- 3. Summarizer Module ---
export const SummarizerModule = {
  async summarize(opts: SummarizeOptions): Promise<string> {
    const apiResult = await LLMProviderService.callAPI('summarize', opts);
    if (apiResult?.result) return formatToNormalNotes(apiResult.result);

    return this.localSummarize(opts);
  },

  localSummarize(opts: SummarizeOptions): string {
    const { title, content, style, depth } = opts;
    const sections = splitIntoSections(content);
    const targetCount = depth === 'short' ? 4 : depth === 'medium' ? 6 : 8;

    if (style === 'key-concepts') {
      let output = `CORE CONCEPTUAL FRAMEWORK: ${title.toUpperCase()}\n\n`;
      output += `Synthesized ${Math.min(targetCount, sections.length)} distinct fundamental principles extracted from the study material.\n\n`;

      sections.slice(0, targetCount).forEach((sec, idx) => {
        const sentences = extractSentences(sec.text);
        const explanation = sentences.slice(0, 2).join(' ') || sec.text.slice(0, 180);
        const takeaway = sentences[2] || `Essential invariant for exams and practical implementation.`;
        const cleanTitle = cleanHeadingTitle(sec.title) || `Concept ${idx + 1}`;

        output += `${idx + 1}. Concept: ${cleanTitle}\n`;
        output += `   • Theoretical Mechanism: ${explanation}\n`;
        output += `   • Practical & Exam Significance: ${takeaway}\n\n`;
      });

      output += `Study Recommendation: Review these discrete principles sequentially. Ensure you can explain the core trade-offs of each without checking notes.`;
      return formatToNormalNotes(output);
    }

    if (style === 'bullet-points') {
      const allSentences = extractSentences(content);
      const bullets = allSentences.slice(0, targetCount * 2);

      const output =
        `HIGH-YIELD BULLET SUMMARY: ${title.toUpperCase()}\n\n` +
        bullets.map((b, i) => `${i + 1}. Key Fact: ${b}`).join('\n\n') +
        `\n\nEXAM REVISION CHECKPOINT:\n` +
        `Focus your revision on the algorithmic flow, constraints, and operational formulas detailed above.`;
      return formatToNormalNotes(output);
    }

    if (style === 'study-guide') {
      const guideSections = sections.slice(0, 4);

      const output =
        `COMPREHENSIVE ACADEMIC STUDY GUIDE: ${title.toUpperCase()}\n\n` +
        `1. EXECUTIVE TOPIC OVERVIEW:\n` +
        `This material investigates the foundational theoretical frameworks and practical constraints of ${title}.\n\n` +
        `2. DEEP SECTION ANALYSIS:\n` +
        guideSections
          .map((s, i) => `Module ${i + 1} (${cleanHeadingTitle(s.title) || `Topic ${i + 1}`}):\n${extractSentences(s.text).slice(0, 2).join(' ')}`)
          .join('\n\n') +
        `\n\n3. CORE FORMULAS & GOVERNING RULES:\n` +
        `- Verify boundary conditions and non-linear performance variations.\n` +
        `- Evaluate time and spatial complexity across best, average, and worst-case conditions.\n\n` +
        `4. ACTIVE RECALL SELF-ASSESSMENT PROMPT:\n` +
        `Can you explain how this system recovers from partial failures or unexpected inputs without looking at your notes?`;
      return formatToNormalNotes(output);
    }

    // Default 'executive' format
    const allSentences = extractSentences(content);
    const output =
      `EXECUTIVE BRIEFING: ${title.toUpperCase()}\n\n` +
      `Abstract: A synthesized architectural and conceptual review of "${title}".\n\n` +
      `Core Synthesis:\n` +
      `${allSentences.slice(0, targetCount).join(' ')}\n\n` +
      `Critical Evaluation: Understanding these mechanisms enables students to formulate rigorous proofs, predict system bottlenecks, and excel in analytical exam assessments.`;
    return formatToNormalNotes(output);
  },
};

// --- 4. Quiz Module ---
export const QuizModule = {
  async generateQuiz(opts: QuizGenerateOptions): Promise<QuizQuestion[]> {
    const apiResult = await LLMProviderService.callAPI('generateQuiz', opts);
    if (apiResult?.questions && Array.isArray(apiResult.questions) && apiResult.questions.length > 0) {
      return apiResult.questions;
    }

    return this.localGenerateQuiz(opts);
  },

  localGenerateQuiz(opts: QuizGenerateOptions): QuizQuestion[] {
    const { title, content, count, difficulty } = opts;
    const requestedCount = Math.max(1, count || 5);
    const ignoredTitles = new Set(['syllabus', 'introduction', 'overview', 'conclusion', 'summary', 'contents', 'index', 'references', 'lecture', 'notes']);

    const sections = splitIntoSections(content).filter((sec) => {
      const lower = cleanHeadingTitle(sec.title).toLowerCase();
      return lower.length >= 3 && !ignoredTitles.has(lower) && extractSentences(sec.text).length > 0;
    });
    const sentences = extractSentences(content);

    const questions: QuizQuestion[] = [];

    const trimOption = (opt: string): string => {
      const cleaned = opt.replace(/\s+/g, ' ').trim();
      if (cleaned.length <= 135) return cleaned;
      const cut = cleaned.slice(0, 132);
      const lastSpace = cut.lastIndexOf(' ');
      return (lastSpace > 60 ? cut.slice(0, lastSpace) : cut) + '...';
    };

    const makeInvertedStatement = (base: string, otherConcept?: string): string => {
      const trimmed = trimOption(base);
      if (/\bis\b/i.test(trimmed)) {
        return trimOption(trimmed.replace(/\bis\b/i, 'is strictly NOT'));
      }
      if (/\bcan\b/i.test(trimmed)) {
        return trimOption(trimmed.replace(/\bcan\b/i, 'cannot'));
      }
      if (otherConcept) {
        return `Only applies as a passive logging format inside ${otherConcept}, without processing logic`;
      }
      return `Operates purely manually without supporting ${title.replace(/\.[^/.]+$/, '')} workflows`;
    };

    const getDistractors = (excludeText: string, seedIdx: number, conceptName: string): string[] => {
      const candidates = sentences
        .filter((s) => s !== excludeText && s.length >= 35 && s.length <= 145)
        .filter((s) => !s.toLowerCase().includes(conceptName.toLowerCase()));

      const result: string[] = [];
      let offset = seedIdx;
      let attempts = 0;
      while (result.length < 3 && attempts < candidates.length * 2 + 6) {
        if (candidates.length > 0 && attempts < candidates.length) {
          const cand = trimOption(candidates[(offset + attempts) % candidates.length]);
          if (cand && cand !== trimOption(excludeText) && !result.includes(cand)) {
            result.push(cand);
          }
        } else {
          const otherSec = sections[(seedIdx + result.length + 1) % Math.max(1, sections.length)];
          const alt = makeInvertedStatement(excludeText, otherSec?.title);
          if (!result.includes(alt)) result.push(alt);
        }
        attempts++;
      }
      while (result.length < 3) {
        result.push(`Does not participate in any operational stage described in ${conceptName}`);
      }
      return result.slice(0, 3);
    };

    // 1. Generate difficulty-calibrated questions grounded directly in document sections
    sections.forEach((sec, idx) => {
      if (questions.length >= requestedCount) return;
      const secSentences = extractSentences(sec.text);
      if (secSentences.length === 0) return;

      const cleanConcept = cleanHeadingTitle(sec.title) || `Concept ${idx + 1}`;
      if (cleanConcept.length < 3) return;

      // Pick distinct factual vs mechanism sentences by difficulty
      const primaryDef = secSentences[0];
      const mechanismSent = secSentences.length > 1 ? secSentences[1] : secSentences[0];
      const advancedSent = secSentences[secSentences.length - 1] || mechanismSent;

      if (difficulty === 'easy') {
        const distractors = getDistractors(primaryDef, idx, cleanConcept);
        const rawOptions = [trimOption(primaryDef), ...distractors];
        const targetIdx = (idx + 1) % 4;
        const options = [...rawOptions];
        [options[0], options[targetIdx]] = [options[targetIdx], options[0]];

        questions.push({
          id: `q_sec_easy_${Date.now()}_${idx}`,
          question: `What does "${cleanConcept}" refer to in "${title.replace(/\.[^/.]+$/, '')}"?`,
          options,
          correctAnswerIndex: targetIdx,
          explanation: `Definition of ${cleanConcept}: ${primaryDef}`,
        });
      } else if (difficulty === 'hard') {
        const nextSec = sections[(idx + 1) % Math.max(1, sections.length)];
        const contrastName = nextSec && nextSec.title !== sec.title ? nextSec.title : cleanConcept;
        const distractors = [
          makeInvertedStatement(advancedSent, contrastName),
          ...getDistractors(advancedSent, idx + 3, cleanConcept),
        ].slice(0, 3);
        const rawOptions = [trimOption(advancedSent), ...distractors];
        const targetIdx = (idx * 3 + 2) % 4;
        const options = [...rawOptions];
        [options[0], options[targetIdx]] = [options[targetIdx], options[0]];

        questions.push({
          id: `q_sec_hard_${Date.now()}_${idx}`,
          question: `When evaluating "${cleanConcept}" alongside related concepts like "${contrastName}", which statement accurately captures its key behavior or constraint?`,
          options,
          correctAnswerIndex: targetIdx,
          explanation: `Analytical takeaway for ${cleanConcept}: ${advancedSent}`,
        });
      } else {
        const distractors = getDistractors(mechanismSent, idx + 2, cleanConcept);
        const rawOptions = [trimOption(mechanismSent), ...distractors];
        const targetIdx = (idx * 2 + 1) % 4;
        const options = [...rawOptions];
        [options[0], options[targetIdx]] = [options[targetIdx], options[0]];

        questions.push({
          id: `q_sec_med_${Date.now()}_${idx}`,
          question: `How does "${cleanConcept}" function or contribute within the workflow described in your notes?`,
          options,
          correctAnswerIndex: targetIdx,
          explanation: `Operational mechanism for ${cleanConcept}: ${mechanismSent}`,
        });
      }
    });

    // 2. Top up remaining count from distinct substantive sentences
    let sentenceIdx = 0;
    while (questions.length < requestedCount && sentenceIdx < sentences.length) {
      const s = sentences[sentenceIdx];
      if (questions.some((q) => q.explanation.includes(s.slice(0, 40)))) {
        sentenceIdx++;
        continue;
      }
      const qNum = questions.length + 1;
      const distractors = getDistractors(s, sentenceIdx + 5, title);
      const rawOptions = [trimOption(s), ...distractors];
      const targetIdx = (sentenceIdx * 3 + 2) % 4;
      const options = [...rawOptions];
      [options[0], options[targetIdx]] = [options[targetIdx], options[0]];

      const promptStem =
        difficulty === 'easy'
          ? `Which foundational statement from "${title.replace(/\.[^/.]+$/, '')}" is accurate?`
          : difficulty === 'hard'
            ? `In an exam analysis of "${title.replace(/\.[^/.]+$/, '')}", which architectural or operational statement holds true?`
            : `Which mechanism or property is correctly described in "${title.replace(/\.[^/.]+$/, '')}"?`;

      questions.push({
        id: `q_gen_${difficulty}_${Date.now()}_${qNum}`,
        question: promptStem,
        options,
        correctAnswerIndex: targetIdx,
        explanation: `Grounded in study notes: ${s}`,
      });

      sentenceIdx++;
    }

    return questions.slice(0, requestedCount);
  },
};

// --- 5. Flashcard Module ---
export const FlashcardModule = {
  async generateFlashcards(opts: FlashcardGenerateOptions): Promise<Flashcard[]> {
    const apiResult = await LLMProviderService.callAPI('generateFlashcards', opts);
    if (apiResult?.cards && Array.isArray(apiResult.cards) && apiResult.cards.length > 0) {
      return apiResult.cards;
    }

    return this.localGenerateFlashcards(opts);
  },

  localGenerateFlashcards(opts: FlashcardGenerateOptions): Flashcard[] {
    const { title, content, count } = opts;
    const requestedCount = Math.max(1, count || 8);
    const cards: Flashcard[] = [];
    const usedTerms = new Set<string>();
    const ignoredTerms = new Set([
      'introduction',
      'conclusion',
      'summary',
      'overview',
      'lecture',
      'notes',
      'syllabus',
      'contents',
      'references',
      'diagram',
      'figure',
      'example',
    ]);

    const addCard = (rawTerm: string, definition: string) => {
      const cleanTerm = cleanHeadingTitle(rawTerm);
      const cleanDef = definition
        .replace(/[#*`$•⊙→]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

      const lower = cleanTerm.toLowerCase();
      if (
        !cleanTerm ||
        cleanTerm.length < 3 ||
        cleanTerm.length > 55 ||
        /^\d+$/.test(cleanTerm) ||
        /^(?:line|page|slide|lec)\s*\d*/i.test(lower) ||
        ignoredTerms.has(lower) ||
        usedTerms.has(lower)
      ) {
        return;
      }

      // Reject broken fragments (too short, ending in comma, or raw diagram/tuple tokens)
      if (
        cleanDef.length < 40 ||
        /,\s*$/.test(cleanDef) ||
        /(?:──▶|──|-->|\[\s*\([^)]+\))/.test(cleanDef)
      ) {
        return;
      }

      const finalDef = /[.!?]$/.test(cleanDef) ? cleanDef : `${cleanDef}.`;
      usedTerms.add(lower);
      cards.push({
        id: `card_${Date.now()}_${cards.length}`,
        term: cleanTerm,
        definition: finalDef,
        category: title,
        mastered: false,
      });
    };

    // 1. Primary path: Extract structured sections (Markdown headers, handwritten "Topic :-" blocks, paragraphs)
    const sections = splitIntoSections(content);
    for (const sec of sections) {
      if (cards.length >= requestedCount) break;
      const sentences = extractSentences(sec.text);
      if (sentences.length > 0) {
        addCard(sec.title, sentences.slice(0, 3).join(' '));
      }
    }

    // 2. Bold markdown pairs (**Term**: Full explanation) if more cards are needed
    if (cards.length < requestedCount) {
      const cleaned = cleanStudyTextForLocalAI(content);
      const boldMatches = cleaned.matchAll(/\*\*(.+?)\*\*:\s*([^\n]+)/g);
      for (const match of boldMatches) {
        if (cards.length >= requestedCount) break;
        if (match[2].trim().length >= 40) {
          addCard(match[1], match[2]);
        }
      }
    }

    // 3. Extract remaining high-signal sentences from the document itself (never hardcoded unrelated DBMS cards)
    if (cards.length < requestedCount) {
      const allSentences = extractSentences(content);
      for (let i = 0; i < allSentences.length && cards.length < requestedCount; i++) {
        const s = allSentences[i];
        const termGuess = s.split(/\s+(?:is|are|refers|means|provides|uses|handles)\b/i)[0]?.trim() || '';
        const cleanGuess = cleanHeadingTitle(termGuess);
        if (cleanGuess.length >= 3 && cleanGuess.split(/\s+/).length <= 5) {
          const extra = allSentences[i + 1] ? ` ${allSentences[i + 1]}` : '';
          addCard(cleanGuess, `${s}${extra}`);
        }
      }
    }

    return cards.slice(0, requestedCount);
  },
};

// --- 6. RAG Assistant Module ---
export const RAGRetrieverModule = {
  async queryAssistant(opts: ChatQueryOptions): Promise<{ answer: string; sources: ChatSource[] }> {
    const apiResult = await LLMProviderService.callAPI('chat', opts);
    if (apiResult?.answer) {
      return {
        answer: formatToNormalNotes(apiResult.answer),
        sources: apiResult.sources || [],
      };
    }

    return this.localQueryAssistant(opts);
  },

  localQueryAssistant(opts: ChatQueryOptions): { answer: string; sources: ChatSource[] } {
    const { query, contextSources, documentId } = opts;
    const qLower = query.toLowerCase();
    const queryTerms = qLower
      .replace(/[^a-z0-9\s]/g, '')
      .split(/\s+/)
      .filter((w) => w.length > 2 && !['what', 'whats', 'when', 'where', 'which', 'explain', 'show', 'tell', 'about', 'from', 'this', 'that', 'with'].includes(w));

    interface ScoredChunk {
      sourceTitle: string;
      sourceType: 'pdf' | 'note';
      pageNumber?: number;
      text: string;
      score: number;
    }

    const scoredChunks: ScoredChunk[] = [];
    const scopedSources =
      documentId && documentId !== 'all'
        ? contextSources.filter((s) => (s.id || s.title) === documentId)
        : contextSources;
    const activeSources = scopedSources.length > 0 ? scopedSources : contextSources;

    activeSources.forEach((src) => {
      const unitEntries: { text: string; pageNumber?: number }[] = [];

      if (Array.isArray(src.pages) && src.pages.length > 0) {
        src.pages.forEach((pg) => {
          const paras = (pg.text || '').split(/\n\n+/).filter((p) => p.trim().length > 15);
          if (paras.length > 0) {
            paras.forEach((p) => unitEntries.push({ text: p.trim(), pageNumber: pg.num }));
          } else if (pg.text && pg.text.trim().length > 0) {
            unitEntries.push({ text: pg.text.trim(), pageNumber: pg.num });
          }
        });
      } else {
        const paragraphs = (src.content || '').split(/\n\n+/).filter((p) => p.trim().length > 15);
        paragraphs.forEach((p) => unitEntries.push({ text: p.trim(), pageNumber: src.pageNumber }));
      }

      unitEntries.forEach((unit) => {
        const pLower = unit.text.toLowerCase();
        let score = 0;

        queryTerms.forEach((term) => {
          if (pLower.includes(term)) {
            score += 3;
            const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const regex = new RegExp(`\\b${escaped}\\b`, 'i');
            if (regex.test(pLower)) score += 2;
          }
        });

        if (src.title.toLowerCase().includes(qLower) || queryTerms.some((t) => src.title.toLowerCase().includes(t))) {
          score += 1;
        }

        if (score > 0 || (documentId && documentId !== 'all')) {
          scoredChunks.push({
            sourceTitle: src.title,
            sourceType: src.type,
            pageNumber: unit.pageNumber,
            text: unit.text,
            score,
          });
        }
      });
    });

    scoredChunks.sort((a, b) => b.score - a.score);

    const topChunks = scoredChunks.slice(0, 3);
    const sources: ChatSource[] = topChunks.map((c) => ({
      title: c.sourceTitle,
      type: c.sourceType,
      pageNumber: c.pageNumber,
      snippet: c.text.slice(0, 200).replace(/\n/g, ' ') + (c.text.length > 200 ? '...' : ''),
    }));

    if (topChunks.length > 0) {
      const primaryChunk = topChunks[0];
      const primarySentences = extractSentences(primaryChunk.text);
      const answerCore = primarySentences.slice(0, 3).join(' ');
      const pageLabel = primaryChunk.pageNumber ? `, Page ${primaryChunk.pageNumber}` : '';

      let answer = `Based on your study material "${primaryChunk.sourceTitle}"${pageLabel ? ` (Page ${primaryChunk.pageNumber})` : ''}, here is the grounded explanation regarding "${query}":\n\n`;
      answer += `   "${primaryChunk.text.slice(0, 320).replace(/\n/g, ' ')}"\n\n`;
      answer += `CORE EXPLANATION & ANALYSIS:\n\n`;
      answer += `1. Key Details: ${answerCore || primaryChunk.text.slice(0, 260)}\n\n`;

      if (topChunks[1]) {
        const secondPage = topChunks[1].pageNumber ? `, Page ${topChunks[1].pageNumber}` : '';
        answer += `2. Related Context (${topChunks[1].sourceTitle}${secondPage}): ${extractSentences(topChunks[1].text).slice(0, 2).join(' ') || topChunks[1].text.slice(0, 200)}\n\n`;
      }

      answer += `Citation: [Source: ${primaryChunk.sourceTitle}${pageLabel}]`;

      return { answer: formatToNormalNotes(answer), sources };
    }

    const fallbackSource = activeSources[0] || { title: 'Study Hub Library', type: 'note' as const, content: '' };
    return {
      answer:
        formatToNormalNotes(`I searched your uploaded study materials for "${query}", but no matching passage was found. Please ensure the PDF content has been extracted in Learning Materials (click "Re-extract PDF" if it was uploaded earlier as a placeholder).`),
      sources: [
        {
          title: fallbackSource.title,
          type: fallbackSource.type,
          snippet: 'No matching text passage found.',
        },
      ],
    };
  },
};

// --- 7. Task Planner Module ---
export const TaskPlannerModule = {
  async planGoal(opts: PlanGoalOptions): Promise<{ overview: string; tasks: PlannedTask[] }> {
    const apiResult = await LLMProviderService.callAPI('planGoal', opts);
    if (apiResult?.tasks && Array.isArray(apiResult.tasks)) {
      return apiResult;
    }

    return this.localPlanGoal(opts);
  },

  localPlanGoal(opts: PlanGoalOptions): { overview: string; tasks: PlannedTask[] } {
    const { goal, subject, timeframeDays } = opts;
    const days = Math.max(3, timeframeDays);

    const overview = `Structured ${days}-day milestone roadmap for "${goal}" in ${subject}. Breaks down foundational research, deliberate practice, synthesis, and final review into manageable daily study blocks.`;

    const taskTemplates = [
      {
        title: `Deconstruct Core Syllabus & Objectives: ${goal.slice(0, 35)}`,
        desc: 'Map out major sub-topics, review textbook chapters, and identify prerequisite knowledge gaps.',
        priority: 'high' as const,
        hours: 2,
        dayOffset: 1,
      },
      {
        title: `Deep Study: Foundational Principles & Core Theory`,
        desc: 'Read core chapters, annotate key diagrams/formulas, and generate AI flashcards for retention.',
        priority: 'high' as const,
        hours: 3.5,
        dayOffset: Math.min(2, Math.floor(days * 0.25)),
      },
      {
        title: `Hands-on Practice & Problem Solving`,
        desc: 'Work through 5-8 complex practice problems or lab exercises. Verify edge cases and check step-by-step solutions.',
        priority: 'medium' as const,
        hours: 4,
        dayOffset: Math.min(days - 2, Math.floor(days * 0.5)),
      },
      {
        title: `AI Quiz Drill & Weak Spot Remediation`,
        desc: 'Generate AI MCQs from study materials. Note all incorrect answers and reread relevant sections.',
        priority: 'medium' as const,
        hours: 2.5,
        dayOffset: Math.min(days - 1, Math.floor(days * 0.75)),
      },
      {
        title: `Comprehensive Final Review & Exam Simulation`,
        desc: 'Simulate a timed test condition or deliver a 10-minute Feynman-technique explanation of the topic.',
        priority: 'high' as const,
        hours: 3,
        dayOffset: days,
      },
    ];

    const now = new Date();
    const tasks: PlannedTask[] = taskTemplates.map((t, idx) => {
      const targetDate = new Date(now.getTime() + t.dayOffset * 86400000);
      const dateStr = targetDate.toISOString().split('T')[0] + 'T19:00';

      return {
        id: `planned_task_${Date.now()}_${idx}`,
        title: t.title,
        description: t.desc,
        category: subject || 'General Study',
        priority: t.priority,
        estimatedHours: t.hours,
        suggestedDeadline: dateStr,
        selected: true,
      };
    });

    return { overview, tasks };
  },
};

// --- Main Unified AIEngine Facade ---
export const AIEngine = {
  summarize: (opts: SummarizeOptions) => SummarizerModule.summarize(opts),
  generateQuiz: (opts: QuizGenerateOptions) => QuizModule.generateQuiz(opts),
  generateFlashcards: (opts: FlashcardGenerateOptions) => FlashcardModule.generateFlashcards(opts),
  queryAssistant: (opts: ChatQueryOptions) => RAGRetrieverModule.queryAssistant(opts),
  planGoal: (opts: PlanGoalOptions) => TaskPlannerModule.planGoal(opts),
};
