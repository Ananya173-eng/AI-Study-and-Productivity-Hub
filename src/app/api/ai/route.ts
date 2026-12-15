import { NextRequest, NextResponse } from 'next/server';
import { groqCompleteText, groqCompleteJson, GroqMessage } from '@/lib/groq';
import { getAuthenticatedUser } from '@/lib/auth';
import { vectorStore, VectorSearchResult } from '@/lib/rag/vector-store';
import { QuizQuestion, Flashcard, PlannedTask, ChatSource } from '@/types';
import { formatToNormalNotes } from '@/lib/normal-format';
import { badRequest, parseJsonBody, validateAiRequest } from '@/lib/api-validation';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  try {
    const session = getAuthenticatedUser(req);
    const userId = session?.userId || 'user_default';

    const parsed = await parseJsonBody(req);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;

    const validationError = validateAiRequest(body);
    if (validationError) return badRequest(validationError);

    const { action, payload, apiKey } = body;

    // Optional user-provided Groq API key from Settings (must look like a Groq key), fallback to server GROQ_API_KEY
    const cleanOverride = apiKey?.trim() || '';
    const resolvedApiKey =
      (cleanOverride.startsWith('gsk_') ? cleanOverride : '') ||
      process.env.GROQ_API_KEY?.trim() ||
      '';

    if (!resolvedApiKey) {
      console.warn('GROQ_API_KEY not found in environment or request payload.');
      return NextResponse.json({ status: 'no_api_key_use_fallback' }, { status: 200 });
    }

/**
 * Cleans ASCII box-drawing noise while preserving [Page X] boundaries and text structure,
 * and samples across all pages/sections to stay safely within Groq's 8,000 TPM limit.
 */
function sampleStudyContent(content: string, maxChars: number = 5500): string {
  if (!content) return '';
  const cleaned = content
    .replace(/[┌┐└┘├┤┬┴┼╔╗╚╝═║]+/g, ' ')
    .replace(/[─│]{3,}/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (cleaned.length <= maxChars) return cleaned;

  // Check if content has [Page X] markers from OCR / PDF extraction
  const pageMatches = Array.from(cleaned.matchAll(/(?:^|\n)\[Page\s+(\d+)\]/g));
  if (pageMatches.length >= 3) {
    const totalPgs = pageMatches.length;
    const charsPerPage = Math.floor(maxChars / totalPgs);
    const chunks: string[] = [];

    for (let i = 0; i < totalPgs; i++) {
      const start = pageMatches[i].index!;
      const end = i + 1 < totalPgs ? pageMatches[i + 1].index! : cleaned.length;
      const pgText = cleaned.slice(start, end).trim();
      chunks.push(pgText.slice(0, Math.max(220, charsPerPage)));
    }
    return chunks.join('\n\n').slice(0, maxChars);
  }

  // Check if content has markdown headers (## or ###)
  const headerMatches = Array.from(cleaned.matchAll(/(?:^|\n)#{1,3}\s+[^\n]+/g));
  if (headerMatches.length >= 4) {
    const totalSections = headerMatches.length;
    const charsPerSection = Math.floor(maxChars / totalSections);
    const chunks: string[] = [];

    for (let i = 0; i < totalSections; i++) {
      const start = headerMatches[i].index!;
      const end = i + 1 < totalSections ? headerMatches[i + 1].index! : cleaned.length;
      const secText = cleaned.slice(start, end).trim();
      chunks.push(secText.slice(0, Math.max(220, charsPerSection)));
    }
    return chunks.join('\n\n').slice(0, maxChars);
  }

  // Fallback: balanced sampling across start, middle, and end
  const half = Math.floor(maxChars * 0.48);
  const quarter = Math.floor(maxChars * 0.24);
  const midStart = Math.floor(cleaned.length / 2) - Math.floor(quarter / 2);
  const endStart = cleaned.length - quarter;

  return [
    cleaned.slice(0, half),
    '...\n[Continued Middle Sections]\n...',
    cleaned.slice(midStart, midStart + quarter),
    '...\n[Final Conclusions & Summary]\n...',
    cleaned.slice(endStart),
  ].join('\n\n').slice(0, maxChars);
}

    /* =========================================================================
       1. AI NOTES SUMMARIZER
       ========================================================================= */
    if (action === 'summarize') {
      const { title = 'Study Topic', content = '', style = 'bullet-points', depth = 'medium' } = payload;
      const truncatedContent = sampleStudyContent(content || '', 6000);

      let systemPrompt =
        'You are an expert university professor and master academic tutor. Provide rigorous, clear, and high-yield synthesis of study materials in clean, normal, plain-text student notes format (NOT markdown, NO markdown tables, and NO markdown symbols like **, ###, or ---).';
      let userPrompt = '';

      const formattingRules = `
CRITICAL FORMATTING INSTRUCTIONS (NORMAL STUDENT NOTES FORMAT):
- Write the entire output in clean, normal, plain-text student notes format (just like a clean printed lecture handout).
- DO NOT use markdown table syntax (like | col1 | col2 | or |---|---|).
- DO NOT use markdown formatting symbols like **, ***, ###, ####, or ---.
- Use clean uppercase section headings (e.g., "CORE CONCEPT 1: [NAME]", "EXAM REVISION CHECKPOINT:").
- Use clean sequential numbering (1., 2., 3., a., b.) and bullet dashes (- ) with clear labels (e.g. "Definition:", "Mechanism:", "Significance:").
`;

      if (style === 'key-concepts') {
        userPrompt = `Analyze the study material titled "${title}".
TASK: Extract and explain 4 to 8 DISTINCT and UNIQUE Key Concepts covered in the material.
Detail Depth: ${depth}.

${formattingRules}

REQUIREMENTS:
- Each concept must have a clear heading (e.g., "CONCEPT 1: [Name]").
- Provide a clear explanation of the underlying theoretical or practical mechanism.
- Emphasize real-world significance and exam takeaways for each concept.
- DO NOT repeat explanations or rely on generic boilerplate.

DOCUMENT CONTENT:
${truncatedContent}`;
      } else if (style === 'bullet-points') {
        userPrompt = `Summarize the study material titled "${title}" into structured, high-yield bullet points with ${depth} detail.

${formattingRules}

Include:
- Core principles and definitions
- Formulas, algorithms, or operational mechanisms
- Critical exam checkpoints and revision takeaways

DOCUMENT CONTENT:
${truncatedContent}`;
      } else if (style === 'study-guide') {
        userPrompt = `Create a comprehensive, exam-ready Academic Study Guide for "${title}".
Depth: ${depth}.

${formattingRules}

Include:
1. Executive Overview & Scope
2. Foundational Principles & Theorems
3. Critical Mechanics, Formulas & Algorithmic Steps
4. Boundary Conditions & Common Exam Traps
5. Active Recall Self-Test Questions

DOCUMENT CONTENT:
${truncatedContent}`;
      } else {
        // 'executive'
        userPrompt = `Provide a professional executive academic briefing on "${title}" with ${depth} depth.

${formattingRules}

Synthesize:
- Central thesis and motivation
- Key architectural, scientific, or conceptual mechanisms
- Critical trade-offs, constraints, and implications

DOCUMENT CONTENT:
${truncatedContent}`;
      }

      const messages: GroqMessage[] = [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ];

      const { text, model } = await groqCompleteText(messages, {
        apiKey: resolvedApiKey,
        temperature: 0.25,
        maxTokens: depth === 'detailed' ? 1800 : depth === 'medium' ? 1300 : 800,
      });

      return NextResponse.json({ result: formatToNormalNotes(text), model });
    }

    /* =========================================================================
       2. AI QUIZ GENERATOR
       ========================================================================= */
    if (action === 'generateQuiz') {
      const count = Math.max(1, Math.min(15, Number(payload.count) || 5));
      const difficulty = (payload.difficulty || 'medium').toLowerCase();
      const title = payload.title || 'Study Material';
      const truncatedContent = sampleStudyContent(payload.content || '', 5500);

      const difficultySpec =
        difficulty === 'easy'
          ? `DIFFICULTY = EASY (Foundational Recall & Definitions):
- Test direct definitions, core terminology, acronyms, and basic roles of components stated in the study notes.
- Keep questions straightforward, single-step, and clear.
- Distractors should be clearly distinct concepts from the same subject.`
          : difficulty === 'hard'
            ? `DIFFICULTY = HARD (Analytical Reasoning, Edge Cases & Trade-Offs):
- NEVER ask simple "What is X?" or definition recall questions.
- Test multi-step reasoning, architectural bottlenecks, failure modes, edge-case constraints, comparisons of trade-offs, or "Why/What happens if..." scenarios grounded in the material.
- Distractors MUST be subtle, technically plausible misconceptions (not obvious nonsense or unrelated topics), with all 4 options similar in length and detail.`
            : `DIFFICULTY = MEDIUM (Application, Process & Comparison):
- Test how mechanisms operate step-by-step, how components interact, when to apply a technique, or differences between related concepts in the notes.
- Mix applied scenarios and conceptual mechanism questions.`;

      const systemPrompt = `You are an elite university exam professor creating calibrated multiple choice questions.
Return ONLY a valid JSON object matching this exact schema:
{
  "questions": [
    {
      "id": "q1",
      "question": "Clear, complete, concept-focused exam question",
      "options": ["Option A", "Option B", "Option C", "Option D"],
      "correctAnswerIndex": 0,
      "explanation": "Concise pedagogical explanation of why the correct option works and why distractors are wrong."
    }
  ]
}

STRICT EXAM CREATION RULES:
1. Every question MUST test a REAL, MEANINGFUL concept from the provided study notes.
2. NEVER create meta-questions referencing page numbers, lecture numbers, slide numbers, or line numbers (NEVER write "Page 3", "LEC-1", "Line 2", "according to page X").
3. NEVER copy broken line fragments or ASCII arrow diagrams (like "Car Bus Train -->") as options. Write complete, grammatical academic options of comparable length.
4. Every question MUST strictly match the requested difficulty level (${difficulty.toUpperCase()}) in both stem complexity and distractor subtlety.
5. CRITICAL INDEX CHECK: Verify that correctAnswerIndex is the exact 0-based index (0..3) of the factually TRUE option inside the "options" array, and NEVER refer to option letters (like "Option A") inside "explanation".
6. Return EXACTLY ${count} distinct questions (never fewer than ${count}), each with 4 distinct options.`;

      const userPrompt = `TASK: Generate EXACTLY ${count} ${difficulty.toUpperCase()}-level Multiple Choice Questions (MCQs) strictly grounded in "${title}".

${difficultySpec}

STUDY CONTENT:
${truncatedContent}`;

      const messages: GroqMessage[] = [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ];

      const { data, model } = await groqCompleteJson<{ questions: QuizQuestion[] }>(messages, {
        apiKey: resolvedApiKey,
        temperature: difficulty === 'hard' ? 0.35 : 0.25,
        maxTokens: Math.min(2600, Math.max(1800, count * 260)),
      });

      let questions: QuizQuestion[] = Array.isArray(data?.questions) ? data.questions : [];

      // Validate questions structure
      questions = questions
        .filter((q) => q && q.question && Array.isArray(q.options) && q.options.length >= 2)
        .map((q, idx) => {
          let opts = q.options.slice(0, 4);
          while (opts.length < 4) {
            opts.push(`Alternative option ${opts.length + 1}`);
          }
          const rawCorrectIdx =
            typeof q.correctAnswerIndex === 'number' && q.correctAnswerIndex >= 0 && q.correctAnswerIndex < 4
              ? Math.floor(q.correctAnswerIndex)
              : 0;

          // Deterministically rotate/shuffle options so correct answers spread evenly across A, B, C, D
          const correctText = opts[rawCorrectIdx];
          const desiredSlot = (idx * 3 + rawCorrectIdx + Math.floor(Math.random() * 4)) % 4;
          const shuffled = [...opts];
          [shuffled[rawCorrectIdx], shuffled[desiredSlot]] = [shuffled[desiredSlot], shuffled[rawCorrectIdx]];
          const correctIdx = shuffled.indexOf(correctText);

          return {
            id: q.id || `q_${Date.now()}_${idx + 1}`,
            question: q.question,
            options: shuffled,
            correctAnswerIndex: correctIdx >= 0 ? correctIdx : desiredSlot,
            explanation: q.explanation || 'Correct based on study syllabus context.',
          };
        })
        .slice(0, count);

      if (questions.length > 0) {
        return NextResponse.json({ questions, model });
      }

      throw new Error('Groq generated empty or invalid quiz questions array.');
    }

    /* =========================================================================
       3. AI FLASHCARDS GENERATOR
       ========================================================================= */
    if (action === 'generateFlashcards') {
      const count = Math.max(1, Math.min(20, Number(payload.count) || 8));
      const title = payload.title || 'Study Material';
      const truncatedContent = sampleStudyContent(payload.content || '', 5500);

      const systemPrompt = `You are an expert university professor and active-recall learning specialist.
Return ONLY a valid JSON object matching this exact schema:
{
  "cards": [
    {
      "id": "c1",
      "term": "Concise Academic Concept / Architecture / Algorithm Name (2-6 words)",
      "definition": "Clear, complete 2 to 3 sentence explanation: 1) What the concept is, 2) How its core mechanism/steps work, and 3) Why it matters or where it is applied.",
      "category": "${title.slice(0, 35)}"
    }
  ]
}

STRICT QUALITY RULES:
1. NEVER use generic headers, page numbers, lecture numbers, or line markers as terms (NEVER output "Line 2", "LEC-1", "Page 3", "Syllabus", "Introduction").
2. NEVER output broken sentence fragments, trailing punctuation fragments (like "- R graphical user interface,"), or raw ASCII diagram snippets (like "Car Bus Train --> [(Car,1)]") as terms or definitions.
3. Every "term" must be a clean, recognizable academic topic/concept from the notes.
4. Every "definition" must be a self-contained, well-written 2-3 sentence student study explanation grounded in the notes.
5. Return EXACTLY ${count} distinct, high-yield study flashcards.`;

      const userPrompt = `TASK: Create EXACTLY ${count} meaningful, high-yield active-recall flashcards strictly from "${title}".
Focus on key architectures, algorithms, tools, phases, and conceptual distinctions in the notes.

STUDY CONTENT:
${truncatedContent}`;

      const messages: GroqMessage[] = [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ];

      const { data, model } = await groqCompleteJson<{ cards: Flashcard[] }>(messages, {
        apiKey: resolvedApiKey,
        temperature: 0.25,
        maxTokens: Math.min(2600, Math.max(1800, count * 220)),
      });

      let cards: Flashcard[] = Array.isArray(data?.cards) ? data.cards : [];

      cards = cards
        .filter((c) => c && c.term && c.definition)
        .map((c, idx) => ({
          id: c.id || `card_${Date.now()}_${idx}`,
          term: c.term.trim(),
          definition: c.definition.trim(),
          category: c.category || title,
          mastered: false,
        }))
        .slice(0, count);

      if (cards.length > 0) {
        return NextResponse.json({ cards, model });
      }

      throw new Error('Groq generated empty flashcard deck.');
    }

    /* =========================================================================
       4. RAG-BASED AI STUDY ASSISTANT
       ========================================================================= */
    if (action === 'chat') {
      const query = (payload.query || '').trim();
      const documentFilter = payload.documentId || payload.filterId || 'all';
      const history = payload.history || [];
      const contextSources = payload.contextSources || [];

      // 1. Index context sources preserving exact page numbers when available
      for (const src of contextSources) {
        const docId = src.id || src.title;
        if (Array.isArray(src.pages) && src.pages.length > 0) {
          await vectorStore.indexPdfDocument(userId, docId, src.title, src.pages);
        } else if (src.content && src.content.trim().length > 0) {
          await vectorStore.indexGenericDocument(userId, docId, src.title, src.type || 'note', src.content);
        }
      }

      // 2. Perform hybrid semantic + keyword vector search strictly scoped to documentFilter
      const isSingleDoc = Boolean(documentFilter && documentFilter !== 'all');
      const retrievedChunks: VectorSearchResult[] = await vectorStore.search(userId, query, {
        topK: isSingleDoc ? 8 : 6,
        documentId: documentFilter,
        minScore: 0.1,
      });

      // 3. Build grounded context excerpts with exact page citations (capped cleanly to avoid TPM saturation)
      let groundedExcerpts = '';
      const responseSources: ChatSource[] = [];
      const MAX_RAG_CONTEXT_CHARS = 5200;

      if (retrievedChunks.length > 0) {
        const excerptParts: string[] = [];
        let totalLen = 0;
        for (let i = 0; i < retrievedChunks.length; i++) {
          const c = retrievedChunks[i];
          const block = `--- EXCERPT ${i + 1} [Document: "${c.documentTitle}"${c.pageNumber ? `, Page ${c.pageNumber}` : ''}] ---\n${c.content}`;
          if (totalLen + block.length > MAX_RAG_CONTEXT_CHARS && excerptParts.length > 0) break;
          excerptParts.push(block.slice(0, MAX_RAG_CONTEXT_CHARS - totalLen));
          totalLen += block.length;
          responseSources.push({
            title: c.documentTitle,
            type: c.documentType,
            snippet: c.snippet,
            pageNumber: c.pageNumber,
          });
        }
        groundedExcerpts = excerptParts.join('\n\n');
      } else if (contextSources.length > 0) {
        const scopedSources = isSingleDoc
          ? contextSources.filter((s: any) => (s.id || s.title) === documentFilter)
          : contextSources;
        const fallbackList = (scopedSources.length > 0 ? scopedSources : contextSources).slice(0, 3);

        groundedExcerpts = fallbackList
          .map(
            (s: any, i: number) =>
              `--- EXCERPT ${i + 1} [Document: "${s.title}"${s.pageNumber ? `, Page ${s.pageNumber}` : ''}] ---\n${(s.content || '').slice(0, 2200)}`
          )
          .join('\n\n');

        fallbackList.forEach((s: any) => {
          responseSources.push({
            title: s.title,
            type: s.type || 'note',
            snippet: (s.content || '').slice(0, 220) + ((s.content || '').length > 220 ? '...' : ''),
            pageNumber: s.pageNumber,
          });
        });
      }

      // 4. Construct grounded RAG prompt
      const systemPrompt = `You are the AI Academic Study Assistant for a university student.
You use Retrieval-Augmented Generation (RAG) strictly grounded in their uploaded PDFs and notes.

GROUNDING & CITATION RULES:
1. Base your answer STRICTLY and DIRECTLY on the provided context excerpts from the student's study materials.
2. Provide explicit document citations with exact page numbers whenever available, e.g., "[Source: DocumentName, Page X]".
3. Quote key definitions, formulas, mechanisms, and statements accurately.
4. If the retrieved excerpt only contains an unextracted placeholder notice, inform the student clearly to re-extract or re-upload.
5. Otherwise, if the requested information is NOT in the provided excerpts, clearly state what was found and what is missing.

CRITICAL FORMATTING INSTRUCTIONS (NORMAL STUDENT NOTES FORMAT):
- Write your answer in clean, normal, plain-text student notes format (just like clean textbook notes).
- NEVER output raw markdown tables with pipes (| col1 | col2 | or |---|---|).
- Instead of tables, present topics and definitions in a clear sequential list format:
  1. Topic / Concept: [Concept Name]
     • Definition / Excerpt: [What the notes say]
     • Citation: [DocumentName, Page X]
- DO NOT use markdown asterisks (no ** or *), and DO NOT use markdown headers (no ### or ####).
- Use clean uppercase headers (e.g., "MAIN DEFINITIONS AND TOPICS:", "CORE EXPLANATION:"), clear numbering (1., 2., 3., a., b.), and clean bullet points (• ).`;

      const userPrompt = `STUDENT'S QUESTION:
"${query}"

KNOWLEDGE CONTEXT RETRIEVED FROM STUDENT'S REPOSITORY:
${groundedExcerpts || '[NO MATCHING DOCUMENTS FOUND IN REPOSITORY]'}

CONVERSATION HISTORY:
${history.map((h: any) => `${h.role.toUpperCase()}: ${h.content}`).join('\n')}

INSTRUCTIONS:
Provide a clear, pedagogical, exam-ready answer grounded in the sources above in normal clean notes format without markdown tables or asterisks. Cite specific document names and exact page numbers.`;

      const messages: GroqMessage[] = [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ];

      const { text, model } = await groqCompleteText(messages, {
        apiKey: resolvedApiKey,
        temperature: 0.2,
      });

      return NextResponse.json({
        answer: formatToNormalNotes(text),
        sources: responseSources,
        model,
      });
    }

    /* =========================================================================
       5. AI TASK PLANNER
       ========================================================================= */
    if (action === 'planGoal') {
      const goal = (payload.goal || '').trim();
      const subject = payload.subject || 'General Study';
      const timeframeDays = Math.max(2, Math.min(60, Number(payload.timeframeDays) || 7));

      const systemPrompt = `You are an academic productivity coach and syllabus scheduler.
You must return a valid JSON object matching this exact schema:
{
  "overview": "Strategic summary of the pacing, study milestones, and execution roadmap",
  "tasks": [
    {
      "id": "t1",
      "title": "Actionable task title",
      "description": "Specific study activities, pages to read, exercises or problem sets to solve",
      "category": "${subject}",
      "priority": "high",
      "estimatedHours": 2.5,
      "suggestedDeadline": "2026-11-10T19:00"
    }
  ]
}
Priority must be one of: "high", "medium", "low". Generate 4 to 8 distinct study milestone phases distributed across ${timeframeDays} days.`;

      const userPrompt = `TASK: Create a realistic, structured study roadmap for a student.
Goal: "${goal}"
Subject: "${subject}"
Timeframe: ${timeframeDays} days.

Break down prerequisite knowledge, deep study, deliberate problem practice, active recall flashcard drill, and final mock evaluation into sequential milestones.`;

      const messages: GroqMessage[] = [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ];

      const { data, model } = await groqCompleteJson<{ overview: string; tasks: PlannedTask[] }>(messages, {
        apiKey: resolvedApiKey,
        temperature: 0.2,
      });

      const now = Date.now();
      const intervalMs = (timeframeDays * 86400000) / Math.max(1, (data?.tasks?.length || 5));

      const tasks: PlannedTask[] = (data?.tasks || []).map((t, idx) => {
        const targetDate = new Date(now + (idx + 1) * intervalMs);
        const isoDeadline = targetDate.toISOString().split('T')[0] + 'T19:00';

        return {
          id: t.id || `planned_task_${now}_${idx}`,
          title: t.title || `Phase ${idx + 1}: Study Milestone`,
          description: t.description || 'Review lecture notes and complete practice problems.',
          category: t.category || subject,
          priority: ['high', 'medium', 'low'].includes(t.priority) ? t.priority : 'medium',
          estimatedHours: Number(t.estimatedHours) || 2,
          suggestedDeadline: t.suggestedDeadline || isoDeadline,
          selected: true,
        };
      });

      return NextResponse.json({
        overview: data?.overview || `Strategic ${timeframeDays}-day academic roadmap for ${goal}.`,
        tasks,
        model,
      });
    }

    return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 });
  } catch (error: any) {
    console.error('Groq AI Route Handler Error:', error);
    return NextResponse.json(
      {
        status: 'use_fallback',
        error: error?.message || 'Internal Groq AI Route Error',
      },
      { status: 200 }
    );
  }
}
