import path from 'path';
import fs from 'fs';
import { runServerPdfOcr } from '../src/lib/server-pdf-ocr';
import { dbService } from '../src/lib/db-service';
import { vectorStore } from '../src/lib/rag/vector-store';

const files = [
  {
    name: 'COI_UNIT_4_ONE_SHOT_Notes_2c6b6fe6_cb45_4381_9127_35087d9be582_1 (2).pdf',
    path: path.join(process.cwd(), 'public/uploads/user_1794894828561/1794895295182-COI_UNIT_4_ONE_SHOT_Notes_2c6b6fe6_cb45_4381_9127_35087d9be582_1__2_.pdf'),
    url: '/uploads/user_1794894828561/1794895295182-COI_UNIT_4_ONE_SHOT_Notes_2c6b6fe6_cb45_4381_9127_35087d9be582_1__2_.pdf',
    maxPages: 13,
  },
  {
    name: 'Data analytics unit-5 notes by Coreconcepts-engineering.pdf',
    path: path.join(process.cwd(), 'public/uploads/user_1794894828561/1794895541045-Data_analytics_unit-5_notes_by_Coreconcepts-engineering.pdf'),
    url: '/uploads/user_1794894828561/1794895541045-Data_analytics_unit-5_notes_by_Coreconcepts-engineering.pdf',
    maxPages: 15,
  }
];

async function main() {
  const userIds = ['user_1794894828561', 'user_default'];

  for (const item of files) {
    if (!fs.existsSync(item.path)) {
      console.log('File does not exist:', item.path);
      continue;
    }

    console.log(`\n========================================`);
    console.log(`Processing: ${item.name}`);
    const buf = fs.readFileSync(item.path);

    const t0 = Date.now();
    const ocrResult = await runServerPdfOcr(buf, {
      maxPages: item.maxPages,
      dpi: 95,
      concurrency: 2,
    });

    console.log(`OCR complete in ${Date.now() - t0}ms.`);
    console.log(`Total Pages: ${ocrResult.totalPages}, Extracted Pages: ${ocrResult.pages.length}, Chars: ${ocrResult.fullText.length}`);

    const snippet = ocrResult.fullText.slice(0, 240).replace(/\s+/g, ' ').trim() + '...';

    for (const uId of userIds) {
      const existingList = await dbService.getMaterials(uId);
      const existing = existingList.find(
        (m) =>
          m.name.toLowerCase().includes(item.name.slice(0, 15).toLowerCase()) ||
          item.name.toLowerCase().includes(m.name.slice(0, 15).toLowerCase())
      );

      const matId = existing ? existing.id : `mat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const materialData = {
        id: matId,
        userId: uId,
        name: existing?.name || item.name,
        originalName: existing?.originalName || item.name,
        fileSize: buf.length,
        fileSizeFormatted: `${(buf.length / (1024 * 1024)).toFixed(1)} MB`,
        mimeType: 'application/pdf',
        uploadDate: existing?.uploadDate || new Date().toISOString(),
        tags: existing?.tags || ['Study Notes', 'Exam Preparation'],
        isAnalyzed: true,
        isVisualOnly: false,
        pageCount: ocrResult.totalPages,
        pages: ocrResult.pages,
        textSnippet: snippet,
        fullText: ocrResult.fullText,
        fileUrl: item.url,
      };

      await dbService.saveMaterial(uId, materialData as any);
      console.log(`Saved material for user: ${uId} (ID: ${matId})`);

      try {
        await vectorStore.indexPdfDocument(uId, matId, materialData.name, ocrResult.pages);
        console.log(`Indexed vector embeddings for user: ${uId}`);
      } catch (e: any) {
        console.log('Vector indexing notice:', e?.message || e);
      }
    }
  }

  console.log('\nAll user materials re-indexed with complete OCR text!');
}

main().catch(console.error);
