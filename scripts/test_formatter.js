function convertMarkdownTablesToNormalText(text) {
  const lines = text.split('\n');
  const resultLines = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    // Check if line looks like a table row: starts and ends with |, or has multiple |
    if (line.trim().startsWith('|') && line.trim().endsWith('|') && line.includes('|')) {
      const tableRows = [];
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
          // If first column has a main topic/definition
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

function formatToNormalNotes(text) {
  if (!text) return '';

  // 1. Convert markdown tables to clean structured notes
  let out = convertMarkdownTablesToNormalText(text);

  // 2. Convert markdown headers (### Topic -> Topic, ## Topic -> Topic)
  out = out.replace(/^#{1,6}\s*(?:💡|📌|📖|📑|🎯)?\s*(.*?)$/gm, (match, title) => {
    return `\n${title.trim().toUpperCase()}:\n`;
  });

  // 3. Remove bold / italic markdown asterisks and underscores
  out = out.replace(/\*{2,}/g, '');
  out = out.replace(/(?<!\w)\*([^\n*]+)\*(?!\w)/g, '$1');
  out = out.replace(/(?:^|\s)\*(?=\s|$)/gm, ' • '); // single lone * bullet -> •
  out = out.replace(/__+/g, '');
  out = out.replace(/(?<!\w)_([^\n_]+)_(?!\w)/g, '$1');

  // 4. Clean up blockquotes (> Quote -> "Quote")
  out = out.replace(/^>\s*"?([^"\n]+)"?/gm, '   "$1"');

  // 5. Clean up horizontal rules
  out = out.replace(/^(?:---|===|\*\*\*)\s*$/gm, '');

  // 6. Clean up stray leading/trailing asterisks or markdown remnants on lines
  out = out.replace(/^[*\s]+|[*\s]+$/gm, (m) => m.replace(/\*/g, ''));

  // 7. Normalize multiple blank lines to at most 2
  out = out.replace(/\n{3,}/g, '\n\n').trim();

  return out;
}

const sample = `**Main definitions and topics that appear in *DBMS_Full_Notes.pdf***

| Topic / Definition | What the notes say (excerpt) | Page |
|---|---|---|
| **DBMS Architecture – Three-Schema (Three-Level) Architecture** | "The major purpose of DBMS is to provide users with an abstract view of the data... abstraction is applied through several levels... Physical level / Internal level – the lowest level of abstraction describes how the data are stored." | [DBMS_Full_Notes.pdf, p.3] |
| **View (MySQL / General)** | "A view is a database object that has no values. Its contents are based on the base table... a virtual table created by a query... does not contain any data of its own... changes in the underlying table are reflected in the view." | [DBMS_Full_Notes.pdf, p.21] |
| **Sub-queries (including derived and correlated sub-queries)** | - "Derived sub-query": "SELECT ... FROM (SELECT ...) as new_table_name." - "Correlated sub-query": "executes once for each candidate row considered by the outer query." - Various syntaxes for sub-queries in FROM, SELECT, etc. | [DBMS_Full_Notes.pdf, p.21] |
| **Transaction Properties (ACID) & Transaction States** | "Durability - after a transaction completes successfully, the changes persist... Transaction states: Active, Partially committed, Committed, Failed." | [DBMS_Full_Notes.pdf, p.24] |
| **NoSQL Databases** | "NoSQL databases (aka 'not only SQL') are non-tabular... main types are document, key-value, wide-column, and graph. They are schema-free, flexible, can handle huge (big-data) workloads, and support horizontal scaling." |`;

console.log('--- BEFORE ---');
console.log(sample);
console.log('\n--- AFTER (NORMAL FORMAT) ---');
console.log(formatToNormalNotes(sample));
