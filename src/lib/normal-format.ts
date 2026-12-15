/**
 * Utility functions to convert Markdown formatting, Markdown tables, LaTeX math,
 * and raw formatting symbols into clean, natural, human-readable student study notes.
 *
 * This ensures that Study Notes, AI Summaries, and RAG answers are displayed in a
 * clean, readable, normal format (matching the Extracted Text preview style),
 * without confusing students with raw markdown syntax (###, **, |---|, $$).
 */

export function convertLatexToReadableText(text: string): string {
  if (!text) return '';

  const replaceMathExpr = (expr: string): string => {
    let s = expr.trim();
    s = s
      .replace(/\\frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, '($1 / $2)')
      .replace(/\\sqrt\s*\{([^{}]+)\}/g, '√($1)')
      .replace(/\\det(?![a-zA-Z])/g, 'det')
      .replace(/\\log(?![a-zA-Z])/g, 'log')
      .replace(/\\ln(?![a-zA-Z])/g, 'ln')
      .replace(/\\sin(?![a-zA-Z])/g, 'sin')
      .replace(/\\cos(?![a-zA-Z])/g, 'cos')
      .replace(/\\tan(?![a-zA-Z])/g, 'tan')
      .replace(/\\times(?![a-zA-Z])/g, '×')
      .replace(/\\cdot(?![a-zA-Z])/g, '·')
      .replace(/\\div(?![a-zA-Z])/g, '÷')
      .replace(/\\pm(?![a-zA-Z])/g, '±')
      .replace(/\\leq(?![a-zA-Z])/g, '≤')
      .replace(/\\geq(?![a-zA-Z])/g, '≥')
      .replace(/\\neq(?![a-zA-Z])/g, '≠')
      .replace(/\\approx(?![a-zA-Z])/g, '≈')
      .replace(/\\equiv(?![a-zA-Z])/g, '≡')
      .replace(/\\rightarrow(?![a-zA-Z])|\\to(?![a-zA-Z])/g, '→')
      .replace(/\\Rightarrow(?![a-zA-Z])/g, '⇒')
      .replace(/\\leftarrow(?![a-zA-Z])/g, '←')
      .replace(/\\infty(?![a-zA-Z])/g, '∞')
      .replace(/\\lambda(?![a-zA-Z])/g, 'λ')
      .replace(/\\Sigma(?![a-zA-Z])/g, 'Σ')
      .replace(/\\sigma(?![a-zA-Z])/g, 'σ')
      .replace(/\\Delta(?![a-zA-Z])/g, 'Δ')
      .replace(/\\delta(?![a-zA-Z])/g, 'δ')
      .replace(/\\alpha(?![a-zA-Z])/g, 'α')
      .replace(/\\beta(?![a-zA-Z])/g, 'β')
      .replace(/\\gamma(?![a-zA-Z])/g, 'γ')
      .replace(/\\theta(?![a-zA-Z])/g, 'θ')
      .replace(/\\pi(?![a-zA-Z])/g, 'π')
      .replace(/\\mu(?![a-zA-Z])/g, 'μ')
      .replace(/\\omega(?![a-zA-Z])/g, 'ω')
      .replace(/\\Omega(?![a-zA-Z])/g, 'Ω')
      .replace(/\^\{-1\}|\^-1/g, '⁻¹')
      .replace(/\^\{T\}|\^T/g, 'ᵀ')
      .replace(/\^\{2\}|\^2/g, '²')
      .replace(/\^\{3\}|\^3/g, '³')
      .replace(/_\{i\}|_i(?![a-zA-Z])/g, 'ᵢ')
      .replace(/_\{1\}|_1(?![a-zA-Z0-9])/g, '₁')
      .replace(/_\{2\}|_2(?![a-zA-Z0-9])/g, '₂')
      .replace(/_\{n\}|_n(?![a-zA-Z])/g, 'ₙ')
      .replace(/[{}]/g, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
    return s;
  };

  // Convert display math blocks $$...$$
  let out = text.replace(/\$\$([\s\S]*?)\$\$/g, (_m, inner) => {
    const converted = replaceMathExpr(inner);
    return converted ? `   ${converted}` : '';
  });

  // Convert inline math $...$ (avoid matching plain currency like $100)
  out = out.replace(/(?<!\\)\$(?!\d+(?:[.,]\d+)?(?:\s|$))([^$\n]+?)\$/g, (_m, inner) => {
    return replaceMathExpr(inner);
  });

  return out;
}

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

  // 1. Convert LaTeX math blocks & symbols to readable Unicode math
  let out = convertLatexToReadableText(text);

  // 2. Strip fenced code block markers (```lang / ```) while keeping code content
  out = out.replace(/^```[^\n]*\r?\n?/gm, '');

  // 3. Convert markdown tables to clean structured notes
  out = convertMarkdownTablesToNormalText(out);

  // 4. Convert markdown headers (### Concept -> CONCEPT:, ## Section -> SECTION:)
  out = out.replace(/^#{1,6}\s*(?:💡|📌|📖|📑|🎯)?\s*(.*?)$/gm, (_match, title) => {
    const cleanTitle = title.replace(/[*_#`]/g, '').replace(/:+\s*$/, '').trim();
    return cleanTitle ? `\n${cleanTitle.toUpperCase()}:\n` : '';
  });

  // 5. Clean up markdown horizontal dividers (---, ===)
  out = out.replace(/^(?:---|===)\s*$/gm, '');

  // 6. Convert bullet points starting with -, *, or + to clean • bullet
  out = out.replace(/^(\s*)[-*+]\s+/gm, '$1• ');

  // 7. Strip markdown bold/italic asterisks without breaking spaced multiplication (e.g. V * E)
  out = out.replace(/\*\*\*([^\n*]+?)\*\*\*/g, '$1');
  out = out.replace(/\*\*([^\n]+?)\*\*/g, '$1');
  out = out.replace(/(?<!\w)\*(?!\s)([^\n*]+?)(?<!\s)\*(?!\w)/g, '$1');
  out = out.replace(/\*{2,}/g, '');

  // 8. Strip markdown bold/italic underscores (__bold__, _italic_) without touching filenames or identifiers
  out = out.replace(/__([^_]+)__/g, '$1');
  out = out.replace(/(?<=^|[\s(])_([^_]+)_(?=[\s).,;:]|$)/g, '$1');

  // 9. Clean up markdown blockquotes (> Quote -> "Quote")
  out = out.replace(/^>\s*"?([^"\n]+)"?/gm, '   "$1"');

  // 10. Convert markdown links [Text](url) -> Text (url)
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)');

  // 11. Remove stray backticks used for inline code while keeping the text
  out = out.replace(/`([^`\n]+)`/g, '$1');

  // 12. Clean up multiple blank lines
  out = out.replace(/\n{3,}/g, '\n\n').trim();

  return out;
}
