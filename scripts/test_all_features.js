const fs = require('fs');
const path = require('path');
const assert = require('assert');
const Module = require('module');

const originalResolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith('@/')) {
    const relative = request.slice(2);
    request = path.join(__dirname, '..', 'src', relative);
  }
  return originalResolveFilename.call(this, request, parent, isMain, options);
};

// 1. Test formatToNormalNotes
const { formatToNormalNotes, convertMarkdownTablesToNormalText } = require('../src/lib/normal-format.ts');
const { enhanceExtractedDiagrams, isMapReduceWordCountDiagram, MAPREDUCE_NEAT_DIAGRAM } = require('../src/lib/diagram-formatter.ts');

console.log('=== TEST SUITE: Study Hub Formatting & Diagram Enhancements ===\n');

// --- Test 1: Markdown Table Conversion ---
console.log('Test 1: Markdown Table Conversion to Normal Format...');
const rawTableMarkdown = `**Main definitions and topics that appear in *DBMS_Full_Notes.pdf***

| Topic / Definition | What the notes say (excerpt) | Page |
|---|---|---|
| **DBMS Architecture – Three-Schema (Three-Level) Architecture** | "The major purpose of DBMS is to provide users with an abstract view of the data... abstraction is applied through several levels... Physical level / Internal level – the lowest level of abstraction describes how the data are stored." | [DBMS_Full_Notes.pdf, p.3] |
| **View (MySQL / General)** | "A view is a database object that has no values. Its contents are based on the base table... a virtual table created by a query... does not contain any data of its own... changes in the underlying table are reflected in the view." | [DBMS_Full_Notes.pdf, p.21] |
| **NoSQL Databases** | "NoSQL databases (aka 'not only SQL') are non-tabular... main types are document, key-value, wide-column, and graph." | [DBMS_Full_Notes.pdf, p.35] |`;

const normalTableText = formatToNormalNotes(rawTableMarkdown);
console.log('Output preview:\n', normalTableText);

assert(!normalTableText.includes('|---|'), 'Should not contain markdown table divider');
assert(!normalTableText.includes('| **'), 'Should not contain raw markdown pipes');
assert(!normalTableText.includes('**'), 'Should not contain markdown bold asterisks');
assert(normalTableText.includes('1. Topic / Definition: DBMS Architecture'), 'Should contain numbered topic list item');
assert(normalTableText.includes('• What the notes say (excerpt):'), 'Should contain bullet item for description');
assert(normalTableText.includes('• Page: [DBMS_Full_Notes.pdf, p.3]'), 'Should contain bullet item for page citation');
console.log('✔ Test 1 Passed!\n');

// --- Test 2: Summarizer Markdown Cleaning ---
console.log('Test 2: Summarizer Headers & Bullets Normalization...');
const rawSummaryMarkdown = `### 💡 Core Conceptual Framework: DBMS
*Synthesized 2 distinct fundamental principles extracted from the study material.*

#### Concept 1: Relational Schema
**Theoretical Mechanism**: A relational schema defines the structure and constraints of tables in a database.

**Practical & Exam Significance**: Vital for database normalization and query integrity.

---
#### Concept 2: ACID Transactions
**Theoretical Mechanism**: Ensures Atomicity, Consistency, Isolation, and Durability across operations.

**Practical & Exam Significance**: Prevents race conditions and financial ledger discrepancies.
`;

const normalSummaryText = formatToNormalNotes(rawSummaryMarkdown);
console.log('Output preview:\n', normalSummaryText);

assert(!normalSummaryText.includes('###'), 'Should not contain markdown hashes');
assert(!normalSummaryText.includes('**'), 'Should not contain markdown asterisks');
assert(!normalSummaryText.includes('---'), 'Should not contain horizontal rules');
assert(normalSummaryText.includes('CORE CONCEPTUAL FRAMEWORK: DBMS'), 'Should contain uppercase header');
assert(normalSummaryText.includes('Theoretical Mechanism: A relational schema'), 'Should contain plain text mechanism');
console.log('✔ Test 2 Passed!\n');

// --- Test 3: Diagram Formatter on Raw MapReduce Page 2 Text ---
console.log('Test 3: MapReduce Diagram Extraction & Formatting...');
const rawPage2Text = `and generating large datasets.
There are mainly two components :-
1) Map and
2) Reduce.

1) Map :-
→ Breaks big data into small pieces.
→ Process each piece separately and produce key-value pairs.

2) Reduce :-
→ Collects all same keys.
→ Combines their values.
→ Produces final result.

Input
Car Bus Train
Train Ship Bus
Bus Train Car

Car Bus Train
Train Ship Bus
Bus Train Car

Split /
Map

Car 1
Bus 1
Train 1

Train 1
Ship 1
Bus 1

Bus 1
Train 1
Car 1

Bus 1
Bus 1
Bus 1
3

Car 1
Car 1
2

Train 1
Train 1
Train 1
3

Ship 1
1

Bus 3
Car 2
Train 3
Ship 1
Reduce

Shuffle

Steps :-
1) Input Data :-
Large datasets (files, logs, records).
2) Map phase :-
Converts data into key-value pairs.
3) Shuffle and sort :-
Groups same keys together.
4) Reduce phase :-
Combines values to produce final output.
5) Output :-
Final processed result.`;

assert(isMapReduceWordCountDiagram(rawPage2Text), 'Should detect MapReduce word count pattern');

const enhancedPage2 = enhanceExtractedDiagrams(rawPage2Text);
console.log('Enhanced Page 2 Preview (Middle Diagram Section):');
console.log(enhancedPage2.slice(enhancedPage2.indexOf('MAPREDUCE ARCHITECTURE DIAGRAM'), enhancedPage2.indexOf('Steps :-')));

assert(enhancedPage2.includes('MAPREDUCE ARCHITECTURE DIAGRAM'), 'Should include neat diagram title');
assert(enhancedPage2.includes('──▶'), 'Should include neat arrows');
assert(enhancedPage2.includes('[ 1. INPUT DATA ]'), 'Should include Input section');
assert(enhancedPage2.includes('[ 2. SPLIT / MAP PHASE ]'), 'Should include Split/Map section');
assert(enhancedPage2.includes('[ 3. SHUFFLE & SORT PHASE ]'), 'Should include Shuffle section');
assert(enhancedPage2.includes('[ 4. REDUCE PHASE (FINAL OUTPUT) ]'), 'Should include Reduce section');
assert(enhancedPage2.includes('Bus      ──▶           3'), 'Should include final Bus count of 3');
assert(enhancedPage2.includes('Car      ──▶           2'), 'Should include final Car count of 2');
assert(enhancedPage2.includes('Train    ──▶           3'), 'Should include final Train count of 3');
assert(enhancedPage2.includes('Ship     ──▶           1'), 'Should include final Ship count of 1');
console.log('✔ Test 3 Passed!\n');

// --- Test 4: Verify Resilient Store Data ---
console.log('Test 4: Verify resilient-store.json for user_1794894828561...');
const storeData = JSON.parse(fs.readFileSync('.local-data/resilient-store.json', 'utf8'));
const materials = storeData.materials['user_1794894828561'] || [];
const dataAnalyticsDoc = materials.find((m) => m.name.includes('Data analytics'));

assert(dataAnalyticsDoc, 'Data analytics document must exist in store');
assert(Array.isArray(dataAnalyticsDoc.pages), 'Pages array must exist');
const page2 = dataAnalyticsDoc.pages[1];
assert(page2, 'Page 2 must exist');
assert(page2.text.includes('MAPREDUCE ARCHITECTURE DIAGRAM'), 'Page 2 in store must contain neat diagram');
assert(page2.text.includes('──▶'), 'Page 2 in store must have arrows');
console.log('✔ Test 4 Passed!\n');

// --- Test 5: Verify AI Engine Local Summarizer and RAG Output ---
console.log('Test 5: Verify AIEngine Local Summarizer output format...');
const { SummarizerModule, RAGRetrieverModule } = require('../src/lib/ai-engine.ts');

const summaryResult = SummarizerModule.localSummarize({
  title: 'Database Management Systems',
  content: 'Relational databases use SQL to query data. ACID transactions ensure reliability. Normalization reduces redundancy.',
  style: 'key-concepts',
  depth: 'short',
});

console.log('Local Summarizer Output:\n', summaryResult);
assert(!summaryResult.includes('###'), 'Summarizer output should not contain ###');
assert(!summaryResult.includes('**'), 'Summarizer output should not contain **');

const ragResult = RAGRetrieverModule.localQueryAssistant({
  query: 'What is MapReduce?',
  history: [],
  contextSources: [
    {
      title: dataAnalyticsDoc.name,
      content: dataAnalyticsDoc.fullText,
      pages: dataAnalyticsDoc.pages,
      type: 'pdf',
    },
  ],
  documentId: dataAnalyticsDoc.id,
});

console.log('Local RAG Query Assistant Output:\n', ragResult.answer);
assert(!ragResult.answer.includes('**'), 'RAG answer should not contain **');
assert(!ragResult.answer.includes('###'), 'RAG answer should not contain ###');
console.log('✔ Test 5 Passed!\n');

console.log('🎉 ALL 5 INTEGRATION TESTS PASSED SUCCESSFULLY! 🎉');
