/**
 * Utility functions to convert Markdown formatting, Markdown tables,
 * and raw formatting symbols into clean, natural, human-readable student study notes.
 *
 * This ensures that AI Summaries and RAG answers are displayed in the exact
 * clean, readable, normal format seen in the Extracted Text preview modal (Image 3),
 * without confusing students with raw markdown table pipes (|---|), asterisks (**), or hashes (###).
 */

export function convertMarkdownTablesToNormalText(text: string): string {
  if (!text) return '';
  const lines = text.split('\n');
  const resultLines: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    // Check if line looks like a table row: starts and ends with |
    if (line.trim().startsWith('|') && line.trim().endsWith('|') && line.includes('|')) {
      const tableRows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|') && lines[i].trim().endsWith('|')) {
        const rawRow = lines[i].trim();
        // Check if this is a separator row like |---|---|
        const isSeparator = /^\|(?:\s*:?-+:?\s*\|)+$/.test(rawRow);
        if (!isSeparator) {
          const cells = rawRow
            .slice(1, -1)
            .split('|')
            .map((c) => c.trim());
          tableRows.push(cells);
        }
        i++;
      }

      if (tableRows.length > 0) {
        const headers = tableRows[0];
        const dataRows = tableRows.slice(1);

        resultLines.push('');
        dataRows.forEach((row, rowIdx) => {
          const primaryLabel = headers[0] || 'Topic';
          const primaryVal = row[0] || '';
          resultLines.push(`${rowIdx + 1}. ${primaryLabel}: ${primaryVal}`);

          for (let c = 1; c < headers.length; c++) {
            const h = headers[c];
            const v = row[c] !== undefined ? row[c] : '';
            if (v) {
              resultLines.push(`   • ${h}: ${v}`);
            }
          }
          resultLines.push('');
        });
        continue;
      }
    } else {
      resultLines.push(line);
      i++;
    }
  }

  return resultLines.join('\n');
}

export function formatToNormalNotes(text: string): string {
  if (!text) return '';

  // 1. Convert markdown tables to clean structured notes
  let out = convertMarkdownTablesToNormalText(text);

  // 2. Convert markdown headers (### Concept -> CONCEPT:, ## Section -> SECTION:)
  out = out.replace(/^#{1,6}\s*(?:💡|📌|📖|📑|🎯)?\s*(.*?)$/gm, (_match, title) => {
    const cleanTitle = title.replace(/[*_#`]/g, '').trim();
    return cleanTitle ? `\n${cleanTitle.toUpperCase()}:\n` : '';
  });

  // 3. Convert bullet points starting with * or + to clean • bullet
  out = out.replace(/^(\s*)[*+]\s+/gm, '$1• ');

  // 4. Strip all markdown bold/italic asterisks (e.g. **text**, *text*, ***text***)
  out = out.replace(/\*{1,}/g, '');

  // 5. Strip markdown bold/italic underscores (__bold__, _italic_) without touching filenames or identifiers
  out = out.replace(/__([^_]+)__/g, '$1');
  out = out.replace(/(?<=^|[\s(])_([^_]+)_(?=[\s).,;:]|$)/g, '$1');

  // 6. Clean up markdown blockquotes (> Quote -> "Quote")
  out = out.replace(/^>\s*"?([^"\n]+)"?/gm, '   "$1"');

  // 7. Clean up markdown horizontal dividers (---, ===)
  out = out.replace(/^(?:---|===)\s*$/gm, '');

  // 8. Convert markdown links [Text](url) -> Text (url)
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)');

  // 9. Remove stray backticks used for inline code while keeping the text
  out = out.replace(/`([^`\n]+)`/g, '$1');

  // 10. Clean up multiple blank lines
  out = out.replace(/\n{3,}/g, '\n\n').trim();

  return out;
}
