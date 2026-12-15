'use strict';

const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');

const ROOT_DIR = path.resolve(__dirname, '..');
const BACKEND_DIR = path.join(ROOT_DIR, 'backend');
const STORE_PATH = path.join(ROOT_DIR, '.local-data', 'resilient-store.json');
const DB_PATH = path.join(BACKEND_DIR, 'prisma', 'dev.db');

// Load backend .env and ensure DATABASE_URL resolves cleanly
process.env.DATABASE_URL = `file:${DB_PATH}`;

const backendRequire = createRequire(path.join(BACKEND_DIR, 'package.json'));
const { PrismaClient } = backendRequire('@prisma/client');
const bcrypt = backendRequire('bcryptjs');

const INITIAL_NOTES = [
  {
    title: 'Operating Systems: Concurrency & Semaphores',
    category: 'Computer Science',
    content: `OPERATING SYSTEMS: CONCURRENCY & SEMAPHORES

1. THE CRITICAL SECTION PROBLEM
When multiple threads run at the same time (concurrently) and share resources like memory or file handles, race conditions can happen unless mutual exclusion is enforced.

Requirements for a Valid Solution:
1. Mutual Exclusion: If process Pi is running inside its critical section, no other process can enter its critical section at the same time.
2. Progress: If no process is currently in its critical section, deciding which process enters next cannot be postponed forever.
3. Bounded Waiting: There must be a fixed limit on how many times other processes can enter their critical sections after a process has requested access.

2. COUNTING SEMAPHORES VS MUTEXES
• Mutex: A binary lock (0 or 1) with strict ownership by the thread that locks it.
• Semaphore: An integer counter initialized to the number of available resources.
  • wait() / P(): Decreases the counter by 1 and blocks the process if the count becomes negative.
  • signal() / V(): Increases the counter by 1 and unblocks a waiting process.

📌 KEY TAKEAWAY
Avoid deadlocks by making sure these four conditions do not happen at the same time:
1. Mutual Exclusion
2. Hold and Wait
3. No Preemption
4. Circular Wait`,
  },
  {
    title: 'Graph Algorithms: Dijkstra vs Bellman-Ford',
    category: 'Computer Science',
    content: `GRAPH ALGORITHMS: SHORTEST PATHS

1. DIJKSTRA'S ALGORITHM
• Type: Greedy algorithm using a Min-Heap / Priority Queue.
• Constraint: Cannot handle negative edge weights.
• Time Complexity: O((V + E) log V) using an adjacency list and binary heap.
• Use Case: Network routing (OSPF) and GPS navigation.

2. BELLMAN-FORD ALGORITHM
• Type: Dynamic programming approach that relaxes all edges (V - 1) times.
• Key Feature: Can detect negative weight cycles in a graph.
• Time Complexity: O(V × E).

3. A* SEARCH HEURISTIC
• Combines Dijkstra's actual path cost g(n) with a heuristic estimate h(n):
  f(n) = g(n) + h(n)
• Note: An admissible heuristic never overestimates the true remaining cost.`,
  },
  {
    title: 'Cellular Respiration & Krebs Cycle Breakdown',
    category: 'Biology',
    content: `CELLULAR RESPIRATION & ATP YIELD

PHASE 1: GLYCOLYSIS (CYTOPLASM)
• Glucose (6C) is split into 2 Pyruvate molecules (3C each).
• Net Yield: 2 ATP (via substrate-level phosphorylation) + 2 NADH.
• Condition: Anaerobic process (does not require O2).

PHASE 2: PYRUVATE OXIDATION & CITRIC ACID (KREBS) CYCLE (MITOCHONDRIAL MATRIX)
• Acetyl-CoA combines with Oxaloacetate (4C) to form Citrate (6C).
• Two turns of the cycle yield: 2 ATP/GTP, 6 NADH, 2 FADH2, and 4 CO2 released.

PHASE 3: OXIDATIVE PHOSPHORYLATION & ETC (INNER MITOCHONDRIAL MEMBRANE)
• Electrons donated by NADH and FADH2 power proton pumps, creating an electrochemical gradient.
• ATP Synthase uses chemiosmosis to produce approximately 26–28 ATP.
• Total Theoretical Yield: ~30–32 ATP per glucose molecule.`,
  },
  {
    title: 'Linear Algebra: Eigenvalues and SVD Matrix Decomposition',
    category: 'Mathematics',
    content: `LINEAR ALGEBRA: SPECTRAL THEORY & SVD

1. EIGENVALUES AND EIGENVECTORS
For an n × n square matrix A, a non-zero vector v satisfies:
   A · v = λ · v
Characteristic equation:
   det(A - λI) = 0

2. DIAGONALIZATION
If matrix A has n linearly independent eigenvectors:
   A = P · D · P⁻¹
where D is a diagonal matrix containing the eigenvalues.

3. SINGULAR VALUE DECOMPOSITION (SVD)
Works on ANY m × n matrix M:
   M = U · Σ · Vᵀ
• U: m × m orthogonal matrix (left singular vectors)
• Σ: m × n diagonal matrix with non-negative singular values (σᵢ)
• V: n × n orthogonal matrix (right singular vectors)

APPLICATIONS
• Principal Component Analysis (PCA)
• Image compression
• Recommender systems`,
  },
];

function mapTaskStatus(status) {
  switch (status) {
    case 'completed':
    case 'COMPLETED':
      return 'COMPLETED';
    case 'in-progress':
    case 'IN_PROGRESS':
      return 'IN_PROGRESS';
    default:
      return 'TODO';
  }
}

function mapPriority(priority) {
  switch (priority) {
    case 'high':
    case 'HIGH':
      return 'HIGH';
    case 'low':
    case 'LOW':
      return 'LOW';
    default:
      return 'MEDIUM';
  }
}

function toDateOrNull(val) {
  if (!val) return null;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? null : d;
}

async function main() {
  if (!fs.existsSync(STORE_PATH)) {
    console.log('No resilient-store.json found, skipping migration.');
    return;
  }

  const store = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
  const prisma = new PrismaClient();

  try {
    const targetEmail = 'alex.rivera@university.edu';
    let user = await prisma.user.findUnique({ where: { email: targetEmail } });

    if (!user) {
      const legacyUser = store.users?.[targetEmail];
      const passwordHash =
        legacyUser?.passwordHash || (await bcrypt.hash('password123', 12));
      user = await prisma.user.create({
        data: {
          name: legacyUser?.name || 'Alex Rivera',
          email: targetEmail,
          passwordHash,
        },
      });
      console.log(`Created user ${targetEmail} (${user.id})`);
    } else {
      console.log(`Found user ${targetEmail} (${user.id})`);
    }

    // 1. Migrate Study Materials (7 PDFs)
    const legacyMaterials = store.materials?.user_default || [];
    const existingMaterials = await prisma.studyMaterial.findMany({
      where: { userId: user.id },
    });
    const materialByName = new Map();
    for (const m of existingMaterials) {
      materialByName.set(m.fileName.toLowerCase(), m);
      materialByName.set(m.title.toLowerCase(), m);
    }

    let createdMaterials = 0;
    for (const m of legacyMaterials) {
      const fileName = m.originalName || m.name || 'Study Material.pdf';
      const title = m.name || fileName;
      if (
        materialByName.has(fileName.toLowerCase()) ||
        materialByName.has(title.toLowerCase())
      ) {
        continue;
      }
      const created = await prisma.studyMaterial.create({
        data: {
          title,
          fileName,
          fileUrl: m.fileUrl || '',
          mimeType: m.mimeType || 'application/pdf',
          extractedText: m.fullText || m.textSnippet || '',
          createdAt: toDateOrNull(m.uploadDate) || new Date(),
          userId: user.id,
        },
      });
      materialByName.set(fileName.toLowerCase(), created);
      materialByName.set(title.toLowerCase(), created);
      createdMaterials++;
    }
    console.log(`Materials migrated: ${createdMaterials} (total now: ${existingMaterials.length + createdMaterials})`);

    // 2. Migrate Tasks & Deadlines
    const legacyTasks = store.tasks?.user_default || [];
    const existingTasks = await prisma.task.findMany({
      where: { userId: user.id },
      select: { title: true },
    });
    const existingTaskTitles = new Set(existingTasks.map((t) => t.title.toLowerCase()));

    let createdTasks = 0;
    for (const t of legacyTasks) {
      if (!t.title || existingTaskTitles.has(t.title.toLowerCase())) continue;
      await prisma.task.create({
        data: {
          title: t.title,
          description: t.description || '',
          status: mapTaskStatus(t.status),
          priority: mapPriority(t.priority),
          deadline: toDateOrNull(t.deadline),
          createdAt: toDateOrNull(t.createdAt) || new Date(),
          userId: user.id,
        },
      });
      existingTaskTitles.add(t.title.toLowerCase());
      createdTasks++;
    }
    console.log(`Tasks migrated: ${createdTasks} (total now: ${existingTasks.length + createdTasks})`);

    // 3. Migrate Notes (from resilient-store if any + INITIAL_NOTES if user has 0 notes)
    const legacyNotes = store.notes?.user_default || [];
    const existingNotes = await prisma.note.findMany({
      where: { userId: user.id },
      select: { id: true, title: true },
    });
    const noteByTitle = new Map(existingNotes.map((n) => [n.title.toLowerCase(), n]));

    const notesToSeed = legacyNotes.length > 0 ? legacyNotes : (existingNotes.length === 0 ? INITIAL_NOTES : []);
    let createdNotes = 0;
    for (const n of notesToSeed) {
      if (!n.title || noteByTitle.has(n.title.toLowerCase())) continue;
      const created = await prisma.note.create({
        data: {
          title: n.title,
          content: n.content || '',
          category: n.category || 'General',
          createdAt: toDateOrNull(n.createdAt) || new Date(),
          userId: user.id,
        },
      });
      noteByTitle.set(n.title.toLowerCase(), created);
      createdNotes++;
    }
    console.log(`Notes migrated: ${createdNotes} (total now: ${existingNotes.length + createdNotes})`);

    // 4. Migrate Quizzes
    const legacyQuizzes = store.quizzes?.user_default || [];
    const existingQuizzes = await prisma.quiz.findMany({
      where: { userId: user.id },
      select: { title: true },
    });
    const existingQuizTitles = new Set(existingQuizzes.map((q) => q.title.toLowerCase()));

    let createdQuizzes = 0;
    for (const q of legacyQuizzes) {
      if (!q.title || existingQuizTitles.has(q.title.toLowerCase())) continue;
      const matchedMat = q.sourceTitle
        ? materialByName.get(String(q.sourceTitle).toLowerCase())
        : null;
      const questions = (q.questions || []).map((item) => {
        const opts = Array.isArray(item.options) ? item.options : [];
        const idx = typeof item.correctAnswerIndex === 'number' ? item.correctAnswerIndex : 0;
        return {
          id: item.id,
          question: item.question,
          options: opts,
          correctAnswerIndex: idx,
          correctAnswer: opts[idx] ?? opts[0] ?? '',
          explanation: item.explanation || '',
        };
      });
      await prisma.quiz.create({
        data: {
          title: q.title,
          questions,
          createdAt: toDateOrNull(q.createdAt) || new Date(),
          userId: user.id,
          ...(matchedMat ? { materialId: matchedMat.id } : {}),
        },
      });
      existingQuizTitles.add(q.title.toLowerCase());
      createdQuizzes++;
    }
    console.log(`Quizzes migrated: ${createdQuizzes} (total now: ${existingQuizzes.length + createdQuizzes})`);

    // 5. Migrate Flashcards
    const legacyDecks = store.flashcards?.user_default || [];
    const existingCards = await prisma.flashcard.findMany({
      where: { userId: user.id },
      select: { front: true },
    });
    const existingCardFronts = new Set(existingCards.map((c) => c.front.toLowerCase()));

    let createdCards = 0;
    for (const deck of legacyDecks) {
      const matchedMat = deck.sourceTitle
        ? materialByName.get(String(deck.sourceTitle).toLowerCase())
        : null;
      const matchedNote = deck.sourceTitle
        ? noteByTitle.get(String(deck.sourceTitle).toLowerCase())
        : null;

      for (const card of deck.cards || []) {
        if (!card.term || existingCardFronts.has(card.term.toLowerCase())) continue;
        await prisma.flashcard.create({
          data: {
            front: card.term,
            back: card.definition || '',
            createdAt: toDateOrNull(deck.createdAt) || new Date(),
            userId: user.id,
            ...(matchedMat ? { materialId: matchedMat.id } : {}),
            ...(matchedNote ? { noteId: matchedNote.id } : {}),
          },
        });
        existingCardFronts.add(card.term.toLowerCase());
        createdCards++;
      }
    }
    console.log(`Flashcards migrated: ${createdCards} (total now: ${existingCards.length + createdCards})`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
