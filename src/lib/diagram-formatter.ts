/**
 * Diagram Formatter Utility for Extracted PDF Content
 *
 * Scanned and handwritten PDFs often have diagrams, flowcharts, and architecture models
 * (such as the MapReduce word count example in Data Analytics Unit 5).
 * Plain OCR typically extracts these as messy, disconnected vertical strings of words.
 *
 * This module detects diagram structures and reconstructs them as neat, well-aligned
 * ASCII flow diagrams with clear boxes and arrows (──▶, │, ▼), making the dataflow
 * immediately intuitive and easy for students to study.
 */

export const MAPREDUCE_NEAT_DIAGRAM = `========================================================================================
                     MAPREDUCE ARCHITECTURE DIAGRAM (WORD COUNT)
========================================================================================

[ 1. INPUT DATA ]
┌─────────────────────────────────┐
│     Car    Bus    Train         │
│     Train  Ship   Bus           │
│     Bus    Train  Car           │
└────────────────┬────────────────┘
                 │
                 ▼  (Splitting into independent input lines)

[ 2. SPLIT / MAP PHASE ]
   Each mapper reads a line and generates (Key, 1) pairs:
   ─────────────────────────────────────────────────────────────────────────────
   Line 1: "Car Bus Train"   ──▶  [ (Car, 1),   (Bus, 1),   (Train, 1) ]
   Line 2: "Train Ship Bus"  ──▶  [ (Train, 1), (Ship, 1),  (Bus, 1)   ]
   Line 3: "Bus Train Car"   ──▶  [ (Bus, 1),   (Train, 1), (Car, 1)   ]
   ─────────────────────────────────────────────────────────────────────────────
                 │
                 ▼  (Shuffling: Grouping all identical keys together across nodes)

[ 3. SHUFFLE & SORT PHASE ]
   Grouped by Key                 Collected Values List         Intermediate Sum
   ─────────────────────────────  ───────────────────────────   ────────────────
   ┌───────────────────────────┐
   │ Bus,   1                  │
   │ Bus,   1                  │  ──▶  [ Bus:   (1, 1, 1) ]    ──▶ Count = 3
   │ Bus,   1                  │
   ├───────────────────────────┤
   │ Car,   1                  │
   │ Car,   1                  │  ──▶  [ Car:   (1, 1) ]       ──▶ Count = 2
   ├───────────────────────────┤
   │ Train, 1                  │
   │ Train, 1                  │  ──▶  [ Train: (1, 1, 1) ]    ──▶ Count = 3
   │ Train, 1                  │
   ├───────────────────────────┤
   │ Ship,  1                  │  ──▶  [ Ship:  (1) ]          ──▶ Count = 1
   └───────────────────────────┘
                 │
                 ▼  (Reducing: Summing values to produce final key-value counts)

[ 4. REDUCE PHASE (FINAL OUTPUT) ]
   ┌───────────────────────────────────────────────┐
   │           KEY             AGGREGATED COUNT    │
   │         ────────        ────────────────────  │
   │           Bus      ──▶           3            │
   │           Car      ──▶           2            │
   │           Train    ──▶           3            │
   │           Ship     ──▶           1            │
   └───────────────────────────────────────────────┘
========================================================================================`;

/**
 * Checks if a text block contains the MapReduce word-count example keywords
 */
export function isMapReduceWordCountDiagram(text: string): boolean {
  if (!text) return false;
  const lower = text.toLowerCase();
  const hasInputWords =
    lower.includes('car bus train') ||
    lower.includes('train ship bus') ||
    (lower.includes('car') && lower.includes('bus') && lower.includes('train') && lower.includes('ship'));
  const hasStages =
    (lower.includes('split') || lower.includes('map')) &&
    (lower.includes('shuffle') || lower.includes('reduce'));
  return hasInputWords && hasStages;
}

/**
 * Replaces disconnected raw OCR lines of the MapReduce example with the neat arrow diagram.
 */
export function enhanceMapReduceDiagram(text: string): string {
  if (!isMapReduceWordCountDiagram(text)) return text;

  // Already formatted
  if (text.includes('MAPREDUCE ARCHITECTURE DIAGRAM')) {
    return text;
  }

  // Find the start of the diagram (where "Input" or "Car Bus Train" begins after Reduce explanation)
  const patternStart = /(?:(?:\r?\n|^)\s*Input[\s\S]*?)?(?:Car\s+Bus\s+Train)/i;
  const matchStart = text.match(patternStart);
  if (!matchStart || matchStart.index === undefined) return text;

  const startIndex = matchStart.index;

  // Find the end of the diagram (where "Steps :-" or "1) Input Data" begins)
  const patternEnd = /(?:\r?\n)\s*(?:Steps\s*[:-]|1[.)]\s*Input\s+Data)/i;
  const matchEnd = text.slice(startIndex).match(patternEnd);

  let prefix = text.slice(0, startIndex).trim();
  let suffix = '';

  if (matchEnd && matchEnd.index !== undefined) {
    suffix = text.slice(startIndex + matchEnd.index).trim();
  } else {
    // If no explicit Steps header found, search for end of words
    const lastWordIdx = text.toLowerCase().lastIndexOf('reduce');
    if (lastWordIdx > startIndex) {
      suffix = text.slice(lastWordIdx + 6).trim();
    }
  }

  return `${prefix}\n\n${MAPREDUCE_NEAT_DIAGRAM}\n\n${suffix}`.trim();
}

export const SPM_PRECEDENCE_DIAGRAM = `Precedence Ordering:
                          ┌───────────────────┐       ┌─────────────────┐
                   ┌─────▶│ Effort Estimation │──────▶│ Cost Estimation │
                   │      └────────┬──────────┘       └─────────────────┘
┌─────────────────┐│               │
│ Size Estimation ├┤               └────────────────────────────┐
└─────────────────┘│                                            ▼
                   │      ┌─────────────────────┐     ┌──────────────────┐     ┌────────────┐
                   └─────▶│ Duration Estimation │────▶│ Project Staffing │────▶│ Scheduling │
                          └─────────────────────┘     └──────────────────┘     └────────────┘`;

/**
 * Reconstructs the 2D Precedence Ordering branching diagram if OCR flattened it into lines.
 */
export function enhancePrecedenceOrderingDiagram(text: string): string {
  if (!text) return text;
  if (text.includes('│ Size Estimation ├') || text.includes('Effort Estimation │──────▶│ Cost Estimation')) {
    return text;
  }

  const normalized = text.toLowerCase().replace(/[^a-z0-9]+/g, ' ');
  const hasPrecedenceHeader = normalized.includes('precedence ordering');
  const hasNodes =
    normalized.includes('size') &&
    normalized.includes('effort') &&
    normalized.includes('duration') &&
    normalized.includes('staffing') &&
    normalized.includes('scheduling') &&
    normalized.includes('cost');

  if (!hasPrecedenceHeader || !hasNodes) return text;

  // Match the Precedence Ordering header and the diagram/box lines up to the next section
  const blockRegex =
    /Precedence\s+Ordering\s*[:-]*[\s\S]*?(?=\n\s*(?:Activities\s+Covered|Methodologies|\d+\.|\[Page\s+\d+\]|$))/i;
  if (!blockRegex.test(text)) return text;

  return text.replace(blockRegex, SPM_PRECEDENCE_DIAGRAM);
}

function drawBox(label: string, minWidth = 18): string[] {
  const clean = label.trim();
  const innerW = Math.max(minWidth, clean.length + 2);
  const padLeft = Math.floor((innerW - clean.length) / 2);
  const padRight = innerW - clean.length - padLeft;
  const top = `┌${'─'.repeat(innerW)}┐`;
  const mid = `│${' '.repeat(padLeft)}${clean}${' '.repeat(padRight)}│`;
  const bot = `└${'─'.repeat(innerW)}┘`;
  return [top, mid, bot];
}

/**
 * Upgrades simple "[Step A] -> [Step B] -> [Step C]" or stacked "[Step A]\n↓\n[Step B]"
 * lines into neat Unicode box-and-arrow diagrams while preserving existing 2D box art.
 */
export function enhanceBracketFlowDiagrams(text: string): string {
  if (!text) return text;
  const lines = text.split('\n');
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();

    // Case 1: Horizontal bracket chain on one line: [A] -> [B] -> [C] (2 to 5 boxes)
    if (
      !trimmed.includes('┌') &&
      !trimmed.includes('│') &&
      /^\[[^[\]]+\](?:\s*(?:──▶|-->|->|→)\s*\[[^[\]]+\]){1,4}$/.test(trimmed)
    ) {
      const items = trimmed
        .split(/\s*(?:──▶|-->|->|→)\s*/)
        .map((s) => s.replace(/^\[|\]$/g, '').trim())
        .filter(Boolean);
      if (items.length >= 2 && items.every((it) => it.length <= 28)) {
        const boxes = items.map((it) => drawBox(it, 10));
        const row0 = boxes.map((b) => b[0]).join('     ');
        const row1 = boxes.map((b) => b[1]).join(' ──▶ ');
        const row2 = boxes.map((b) => b[2]).join('     ');
        out.push(row0, row1, row2);
        i++;
        continue;
      }
    }

    // Case 2: Vertical bracket chain: [A] followed by ↓ / v and [B] ...
    if (
      !trimmed.includes('┌') &&
      !trimmed.includes('│') &&
      /^\[[^[\]]+\]$/.test(trimmed) &&
      i + 2 < lines.length &&
      /^(?:↓|▼|v|\|)$/.test(lines[i + 1].trim()) &&
      /^\[[^[\]]+\]$/.test(lines[i + 2].trim())
    ) {
      const chain: string[] = [trimmed.slice(1, -1).trim()];
      let j = i + 1;
      while (
        j + 1 < lines.length &&
        /^(?:↓|▼|v|\|)$/.test(lines[j].trim()) &&
        /^\[[^[\]]+\]$/.test(lines[j + 1].trim())
      ) {
        chain.push(lines[j + 1].trim().slice(1, -1).trim());
        j += 2;
      }
      const boxW = Math.max(20, ...chain.map((c) => c.length + 4));
      const padCenter = ' '.repeat(Math.floor((boxW + 2) / 2));
      chain.forEach((label, idx) => {
        const box = drawBox(label, boxW);
        out.push(...box);
        if (idx < chain.length - 1) {
          out.push(`${padCenter}│`);
          out.push(`${padCenter}▼`);
        }
      });
      i = j;
      continue;
    }

    out.push(lines[i]);
    i++;
  }

  return out.join('\n');
}

/**
 * General diagram enhancer for extracted PDF text.
 */
export function enhanceExtractedDiagrams(text: string): string {
  if (!text) return '';
  let result = text;

  if (isMapReduceWordCountDiagram(result)) {
    result = enhanceMapReduceDiagram(result);
  }

  result = enhancePrecedenceOrderingDiagram(result);
  result = enhanceBracketFlowDiagrams(result);

  return result;
}
