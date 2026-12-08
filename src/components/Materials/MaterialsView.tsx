'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { StudyMaterial, ViewType } from '@/types';
import { DeleteModal } from '@/components/Common/DeleteModal';
import { apiClient, authStorage } from '@/lib/api-client';
import {
  extractAndOcrPdfClientSide,
  isPlaceholderExtractionText,
  parsePagesFromFullText,
} from '@/lib/client-pdf-ocr';
import { enhanceExtractedDiagrams } from '@/lib/diagram-formatter';
import {
  Upload,
  FileSpreadsheet,
  FileText,
  Trash2,
  Eye,
  Sparkles,
  HelpCircle,
  Layers,
  Search,
  BookOpen,
  X,
  FileCheck,
  Tag,
  MessageSquare,
  Edit3,
  Check,
  Copy,
  RefreshCw,
  AlertTriangle,
  ExternalLink,
} from 'lucide-react';

const MAX_PDF_SIZE_MB = 70; // Acceptance criteria: 50-70 MB
const MAX_PDF_SIZE_BYTES = MAX_PDF_SIZE_MB * 1024 * 1024;

interface MaterialsViewProps {
  materials: StudyMaterial[];
  onAddMaterial: (mat: StudyMaterial) => Promise<void> | void;
  onDeleteMaterial: (id: string) => Promise<void> | void;
  onUpdateMaterial?: (mat: StudyMaterial) => Promise<void> | void;
  onSelectView: (view: ViewType) => void;
  onSetAIContent?: (title: string, content: string) => void;
  onNotify: (type: 'success' | 'error' | 'warning' | 'info', title: string, message: string) => void;
}

export const MaterialsView: React.FC<MaterialsViewProps> = ({
  materials,
  onAddMaterial,
  onDeleteMaterial,
  onUpdateMaterial,
  onSelectView,
  onSetAIContent,
  onNotify,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedMaterial, setSelectedMaterial] = useState<StudyMaterial | null>(null);
  const [previewMode, setPreviewMode] = useState<'text' | 'pdf'>('text');
  const [copiedPreview, setCopiedPreview] = useState(false);
  const [materialToDelete, setMaterialToDelete] = useState<StudyMaterial | null>(null);
  const [materialToEdit, setMaterialToEdit] = useState<StudyMaterial | null>(null);
  const [editDocName, setEditDocName] = useState('');
  const [editDocTags, setEditDocTags] = useState('');
  const [editDocText, setEditDocText] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingStatus, setProcessingStatus] = useState('Processing PDF...');
  const [backgroundOcrIds, setBackgroundOcrIds] = useState<Set<string>>(new Set());

  const fileInputRef = useRef<HTMLInputElement>(null);
  const reextractInputRef = useRef<HTMLInputElement>(null);
  const onAddMaterialRef = useRef(onAddMaterial);
  const onUpdateMaterialRef = useRef(onUpdateMaterial);
  const onNotifyRef = useRef(onNotify);
  const startedOcrIdsRef = useRef<Set<string>>(new Set());

  onAddMaterialRef.current = onAddMaterial;
  onUpdateMaterialRef.current = onUpdateMaterial;
  onNotifyRef.current = onNotify;

  const startBackgroundVisionOcr = useCallback((mat: StudyMaterial) => {
    const matId = mat.id;
    startedOcrIdsRef.current.add(matId);
    setBackgroundOcrIds((prev) => new Set(prev).add(matId));

    apiClient
      .reextractMaterial(matId, {
        name: mat.name,
        originalName: mat.originalName,
        fileUrl: mat.fileUrl,
        preferVisionOcr: true,
      })
      .then((updated) => {
        if (onUpdateMaterialRef.current) onUpdateMaterialRef.current(updated);
        else onAddMaterialRef.current(updated);
        setSelectedMaterial((curr) => (curr && curr.id === updated.id ? updated : curr));
        setBackgroundOcrIds((prev) => {
          const next = new Set(prev);
          next.delete(matId);
          return next;
        });
        onNotifyRef.current(
          'success',
          'AI Vision Transcription Ready',
          `"${updated.name}": All ${updated.pageCount} pages and ${updated.fullText.length} characters transcribed!`
        );
      })
      .catch((err) => {
        console.warn('Background Vision OCR notice:', err);
        setBackgroundOcrIds((prev) => {
          const next = new Set(prev);
          next.delete(matId);
          return next;
        });
        onNotifyRef.current(
          'warning',
          'Background OCR Paused',
          `Could not finish background transcription for "${mat.name}". Open the document and click "Re-extract PDF" to retry.`
        );
      });
  }, []);

  // Auto-resume pending Vision OCR if the user refreshed the page mid-transcription
  useEffect(() => {
    for (const mat of materials) {
      const isPendingVision =
        Boolean(mat.needsVisionOcr) ||
        (mat.fullText || '').includes('AI Vision OCR transcribing');
      if (isPendingVision && mat.fileUrl && !startedOcrIdsRef.current.has(mat.id)) {
        startBackgroundVisionOcr(mat);
      }
    }
  }, [materials, startBackgroundVisionOcr]);

  // Filter materials
  const filteredMaterials = materials.filter(
    (m) =>
      m.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      m.tags.some((t) => t.toLowerCase().includes(searchQuery.toLowerCase()))
  );

  // Format bytes to human readable string
  const formatBytes = (bytes: number): string => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
  };

  const openMaterialPreview = (mat: StudyMaterial) => {
    setSelectedMaterial(mat);
    setPreviewMode(backgroundOcrIds.has(mat.id) && mat.fileUrl ? 'pdf' : 'text');
    setCopiedPreview(false);
  };

  // One-click server-side AI OCR re-extraction for existing library documents
  const handleReextractCurrentMaterial = async (mat: StudyMaterial) => {
    setIsProcessing(true);
    setProcessingStatus('Running fast native AI OCR on document pages...');
    const startMs = Date.now();
    const timer = setInterval(() => {
      const secs = Math.floor((Date.now() - startMs) / 1000);
      if (secs >= 2) {
        setProcessingStatus(`Running fast native AI OCR... (${secs}s)`);
      }
    }, 1000);

    try {
      const updated = await apiClient.reextractMaterial(mat.id, {
        name: mat.name,
        originalName: mat.originalName,
        fileUrl: mat.fileUrl,
        preferVisionOcr: Boolean(mat.needsVisionOcr) || isPlaceholderExtractionText(mat.fullText),
      });
      if (onUpdateMaterial) {
        await onUpdateMaterial(updated);
      } else {
        await onAddMaterial(updated);
      }
      setSelectedMaterial(updated);
      onNotify(
        'success',
        'Document Re-indexed with AI OCR',
        `"${updated.name}" successfully extracted ${updated.pageCount} page(s) and ${updated.fullText.length} characters.`
      );
    } catch (err: any) {
      console.warn('Server re-extract notice, opening file picker:', err);
      reextractInputRef.current?.click();
    } finally {
      clearInterval(timer);
      setIsProcessing(false);
      setProcessingStatus('Processing PDF...');
    }
  };

  // Local PDF validation and upload processing with server + client PDF.js + OCR extraction
  const processUploadedFile = async (file: File, targetMaterialToReplace?: StudyMaterial) => {
    setIsProcessing(true);
    setProcessingStatus('Extracting PDF text & page structure...');

    try {
      // 1. Acceptance Criteria: Unsupported file type or invalid PDF/TXT check
      const isPdfMime = file.type === 'application/pdf';
      const isPdfExtension = file.name.toLowerCase().endsWith('.pdf');
      const isTxtFile = file.type === 'text/plain' || file.name.toLowerCase().endsWith('.txt');

      if (!isPdfMime && !isPdfExtension && !isTxtFile) {
        onNotify(
          'error',
          'PDF Format Invalid',
          `"${file.name}" is not a valid PDF or TXT file. Only PDF (.pdf) and TXT (.txt) documents can be uploaded.`
        );
        setIsProcessing(false);
        return;
      }

      // 2. Acceptance Criteria: Permitted file size limit (50 - 70 MB)
      if (file.size > MAX_PDF_SIZE_BYTES) {
        const actualMb = (file.size / (1024 * 1024)).toFixed(1);
        onNotify(
          'error',
          'PDF Size Exceeded',
          `The selected file is ${actualMb} MB, which exceeds the permitted limit of ${MAX_PDF_SIZE_MB} MB. Please upload a PDF under ${MAX_PDF_SIZE_MB} MB.`
        );
        setIsProcessing(false);
        return;
      }

      let extractedText = '';
      let pageCount = 0;
      let pages: { num: number; text: string }[] = [];
      let sparsePages: number[] = [];
      let snippet = '';
      let contentHash = '';
      let isVisualOnly = false;
      let serverSucceeded = false;
      let serverOcrAttempted = false;
      let needsVisionOcr = false;

      if (isTxtFile) {
        extractedText = await file.text();
        pageCount = 1;
        pages = [{ num: 1, text: extractedText }];
        snippet = extractedText.slice(0, 220) + (extractedText.length > 220 ? '...' : '');
        serverSucceeded = true;
      } else {
        // 3. Server-side extraction via /api/pdf-extract with fastMode
        const extractForm = new FormData();
        extractForm.append('file', file);
        extractForm.append('fastMode', 'true');

        const extractStartMs = Date.now();
        const progressTimer = setInterval(() => {
          const secs = Math.floor((Date.now() - extractStartMs) / 1000);
          if (secs >= 2) {
            setProcessingStatus(`Uploading & reading pages... (${secs}s)`);
          }
        }, 1000);

        const abortController = new AbortController();
        const fetchTimeout = setTimeout(() => abortController.abort(), 60000);

        try {
          const extractRes = await fetch('/api/pdf-extract', {
            method: 'POST',
            body: extractForm,
            signal: abortController.signal,
          });

          if (extractRes.ok) {
            const extractData = await extractRes.json();
            serverSucceeded = true;
            serverOcrAttempted = Boolean(extractData.ocrAttempted);
            needsVisionOcr = Boolean(extractData.needsVisionOcr);
            if (extractData.text) extractedText = extractData.text;
            if (typeof extractData.pageCount === 'number' && extractData.pageCount > 0) {
              pageCount = extractData.pageCount;
            }
            if (Array.isArray(extractData.pages)) pages = extractData.pages;
            if (Array.isArray(extractData.sparsePages)) sparsePages = extractData.sparsePages;
            if (extractData.snippet) snippet = extractData.snippet;
            if (extractData.hash) contentHash = extractData.hash;
            isVisualOnly = Boolean(extractData.isVisualOnly);
          }
        } catch (extractErr) {
          console.warn('Server PDF extraction notice, engaging fast browser PDF.js fallback:', extractErr);
        } finally {
          clearTimeout(fetchTimeout);
          clearInterval(progressTimer);
        }

        // 4. Fast browser PDF.js digital-layer fallback ONLY if server request itself failed or missed pages
        const hasMeaningfulServerText =
          serverSucceeded &&
          extractedText.replace(/[^a-zA-Z0-9]/g, '').length >= 30 &&
          !isPlaceholderExtractionText(extractedText);

        const needsClientFallback =
          !hasMeaningfulServerText &&
          !serverOcrAttempted &&
          (!serverSucceeded ||
            pageCount === 0 ||
            pages.length === 0 ||
            isPlaceholderExtractionText(extractedText));

        if (needsClientFallback) {
          setProcessingStatus('Verifying pages with browser PDF engine...');
          const clientResult = await extractAndOcrPdfClientSide(file, {
            existingPages: pages,
            sparsePages,
            runOcrOnSparse: false,
            onProgress: (status) => setProcessingStatus(status),
          });

          if (clientResult) {
            if (clientResult.pageCount > pageCount) {
              pageCount = clientResult.pageCount;
            }
            const clientChars = clientResult.text.replace(/[^a-zA-Z0-9]/g, '').length;
            const serverChars = isPlaceholderExtractionText(extractedText)
              ? 0
              : extractedText.replace(/[^a-zA-Z0-9]/g, '').length;

            if (clientChars > serverChars || pages.length === 0) {
              extractedText = clientResult.text;
              pages = clientResult.pages;
              snippet = clientResult.snippet;
              isVisualOnly = clientResult.isVisualOnly;
            }
          }
        }
      }

      if (pageCount < 1) {
        pageCount = Math.max(1, pages.length);
      }

      // Client hash fallback if needed
      if (!contentHash && typeof window !== 'undefined' && window.crypto?.subtle) {
        try {
          const buf = await file.arrayBuffer();
          const hashBuf = await window.crypto.subtle.digest('SHA-256', buf);
          const hashArray = Array.from(new Uint8Array(hashBuf));
          contentHash = hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
        } catch {}
      }

      if (!extractedText || extractedText.trim().length < 20) {
        extractedText = `Document: ${file.name}\nPage Count: ${pageCount} ${pageCount === 1 ? 'page' : 'pages'}\n\n[Visual Document: ${pageCount} page(s) indexed. Use Original PDF View tab to inspect diagrams/images.]`;
        isVisualOnly = true;
      }

      const formattedSize = formatBytes(file.size);
      const nameParts = file.name.replace(/\.pdf$/i, '').split(/[-_ ]+/);
      const generatedTags = nameParts.filter((p) => p.length > 2).slice(0, 3);
      if (generatedTags.length === 0) generatedTags.push('Study Material');

      const nameDuplicate =
        targetMaterialToReplace ||
        materials.find(
          (m) =>
            m.name.toLowerCase() === file.name.toLowerCase() ||
            m.originalName.toLowerCase() === file.name.toLowerCase()
        );

      // Block duplicate content under a different filename (unless explicitly replacing target)
      if (!nameDuplicate) {
        const contentDuplicate = materials.find((m) => {
          if (contentHash && m.contentHash && m.contentHash === contentHash) return true;
          if (
            m.fullText &&
            extractedText &&
            !isPlaceholderExtractionText(m.fullText) &&
            m.fullText.trim().length > 100 &&
            m.fullText.trim() === extractedText.trim()
          ) {
            return true;
          }
          return false;
        });

        if (contentDuplicate) {
          onNotify(
            'error',
            'Duplicate Document Detected!',
            `Upload blocked: Although this file is named "${file.name}", its content is completely identical to "${contentDuplicate.name}" already in your library.`
          );
          setIsProcessing(false);
          return;
        }
      }

      // 5. Upload to Express Backend API (POST /api/materials) when authenticated & <= 10 MB,
      // and persist raw file locally for in-app Original PDF viewing
      setProcessingStatus('Syncing document with Express backend...');
      let backendMaterialId: string | undefined;
      let fileUrl: string | undefined;
      let s3Key: string | undefined;

      if (authStorage.getToken() && file.size <= 10 * 1024 * 1024) {
        try {
          const uploaded = await apiClient.uploadMaterial(
            file,
            generatedTags,
            file.name.replace(/\.(pdf|txt)$/i, '')
          );
          backendMaterialId = uploaded.id;
          if (
            uploaded.fullText &&
            uploaded.fullText.trim().length > extractedText.trim().length
          ) {
            extractedText = uploaded.fullText;
            snippet = uploaded.textSnippet;
          }
        } catch (backendUploadErr) {
          console.warn('Backend material upload notice:', backendUploadErr);
        }
      }

      try {
        const storeForm = new FormData();
        storeForm.append('file', file);
        storeForm.append('saveFileOnly', 'true');
        const storeRes = await fetch('/api/materials', {
          method: 'POST',
          body: storeForm,
        });
        if (storeRes.ok) {
          const storeData = await storeRes.json();
          fileUrl = storeData.fileUrl;
          s3Key = storeData.s3Key;
        }
      } catch (storeErr) {
        console.warn('File storage notice:', storeErr);
      }

      const shouldRunBackgroundVision = needsVisionOcr || (isVisualOnly && pageCount > 0);

      if (nameDuplicate) {
        const updatedMaterial: StudyMaterial = {
          ...nameDuplicate,
          fileSize: file.size,
          fileSizeFormatted: formattedSize,
          pageCount,
          pages: pages.length > 0 ? pages : nameDuplicate.pages,
          textSnippet:
            snippet || extractedText.slice(0, 220) + (extractedText.length > 220 ? '...' : ''),
          fullText: extractedText,
          contentHash: contentHash || nameDuplicate.contentHash,
          isAnalyzed: true,
          isVisualOnly,
          needsVisionOcr: shouldRunBackgroundVision,
          fileUrl: fileUrl || nameDuplicate.fileUrl,
          s3Key: s3Key || nameDuplicate.s3Key,
          uploadDate: new Date().toISOString(),
        };

        if (shouldRunBackgroundVision) {
          startedOcrIdsRef.current.add(updatedMaterial.id);
        }

        if (onUpdateMaterial) {
          await onUpdateMaterial(updatedMaterial);
        } else {
          await onAddMaterial(updatedMaterial);
        }

        if (selectedMaterial?.id === updatedMaterial.id) {
          setSelectedMaterial(updatedMaterial);
        }

        onNotify(
          'success',
          'Document Added Successfully',
          `"${file.name}" (${formattedSize}) is ready with ${pageCount} ${pageCount === 1 ? 'page' : 'pages'}.`
        );
        setIsProcessing(false);

        // Background AI Vision OCR for handwritten / scanned pages (non-blocking)
        if (shouldRunBackgroundVision) {
          startBackgroundVisionOcr(updatedMaterial);
        }
        return;
      }

      const newMaterial: StudyMaterial = {
        id: backendMaterialId || `mat_${Date.now()}`,
        userId: 'user_default',
        name: file.name,
        originalName: file.name,
        fileSize: file.size,
        fileSizeFormatted: formattedSize,
        mimeType: file.type || (isTxtFile ? 'text/plain' : 'application/pdf'),
        uploadDate: new Date().toISOString(),
        tags: generatedTags,
        isAnalyzed: true,
        isVisualOnly,
        needsVisionOcr: shouldRunBackgroundVision,
        pageCount,
        pages,
        textSnippet:
          snippet || extractedText.slice(0, 220) + (extractedText.length > 220 ? '...' : ''),
        fullText: extractedText,
        contentHash,
        fileUrl,
        s3Key,
      };

      if (shouldRunBackgroundVision) {
        startedOcrIdsRef.current.add(newMaterial.id);
      }

      await onAddMaterial(newMaterial);

      onNotify(
        'success',
        'PDF Added to Library',
        `"${file.name}" (${formattedSize}) is ready with ${pageCount} ${pageCount === 1 ? 'page' : 'pages'}!`
      );
      setIsProcessing(false);

      // Background AI Vision OCR for handwritten / scanned pages (non-blocking)
      if (shouldRunBackgroundVision) {
        startBackgroundVisionOcr(newMaterial);
      }
    } catch {
      onNotify(
        'error',
        'PDF Upload Failed',
        'An unexpected error occurred while reading the PDF file. Please try again.'
      );
    } finally {
      setIsProcessing(false);
      setProcessingStatus('Processing PDF...');
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      if (reextractInputRef.current) {
        reextractInputRef.current.value = '';
      }
    }
  };

  // Open Edit Material Modal
  const handleOpenEdit = (mat: StudyMaterial, e: React.MouseEvent) => {
    e.stopPropagation();
    setMaterialToEdit(mat);
    setEditDocName(mat.name);
    setEditDocTags(mat.tags.join(', '));
    setEditDocText(mat.fullText);
  };

  // Save Modified Material
  const handleSaveEditMaterial = (e: React.FormEvent) => {
    e.preventDefault();
    if (!materialToEdit) return;

    if (!editDocName.trim()) {
      onNotify('warning', 'Name Required', 'Document name cannot be blank.');
      return;
    }

    const updatedTags = editDocTags
      .split(',')
      .map((t) => t.trim())
      .filter((t) => t.length > 0);

    const updatedMaterial: StudyMaterial = {
      ...materialToEdit,
      name: editDocName.trim(),
      tags: updatedTags.length > 0 ? updatedTags : materialToEdit.tags,
      fullText: editDocText,
      textSnippet: editDocText.slice(0, 220) + (editDocText.length > 220 ? '...' : ''),
    };

    if (onUpdateMaterial) {
      onUpdateMaterial(updatedMaterial);
    }
    setMaterialToEdit(null);
    onNotify('success', 'Document Updated', `"${updatedMaterial.name}" details have been updated successfully.`);
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      processUploadedFile(files[0]);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const files = e.dataTransfer.files;
    if (files && files.length > 0) {
      processUploadedFile(files[0]);
    }
  };

  // Delete Action Handlers
  const handleRequestDelete = (mat: StudyMaterial, e: React.MouseEvent) => {
    e.stopPropagation();
    setMaterialToDelete(mat);
  };

  const handleConfirmDelete = () => {
    if (materialToDelete) {
      const deletedName = materialToDelete.name;
      onDeleteMaterial(materialToDelete.id);
      if (selectedMaterial?.id === materialToDelete.id) {
        setSelectedMaterial(null);
      }
      setMaterialToDelete(null);
      onNotify('success', 'Document Deleted', `"${deletedName}" removed from your library.`);
    }
  };

  const handleCancelDelete = () => {
    setMaterialToDelete(null);
  };

  // AI Triggers from PDF
  const handleLaunchAI = (mat: StudyMaterial, targetView: ViewType, e: React.MouseEvent) => {
    e.stopPropagation();
    if (onSetAIContent) {
      onSetAIContent(mat.name, mat.fullText);
    }
    onSelectView(targetView);
  };

  return (
    <div className="p-4 md:p-8 max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-extrabold text-white tracking-tight">
              Learning Materials & PDF Library
            </h1>
            <span className="text-xs px-2.5 py-0.5 rounded-full bg-purple-500/20 text-purple-300 font-semibold border border-purple-500/30">
              {materials.length} documents
            </span>
          </div>
          <p className="text-xs text-gray-400 mt-1">
            Upload local PDF textbooks and lecture slides (up to 70 MB) for AI summarization, quiz generation, and RAG chat.
          </p>
        </div>

        <button
          onClick={() => fileInputRef.current?.click()}
          disabled={isProcessing}
          className="px-4 py-2.5 bg-gradient-to-r from-indigo-500 via-purple-500 to-fuchsia-500 hover:from-indigo-400 hover:via-purple-400 hover:to-fuchsia-400 text-white rounded-xl text-xs font-semibold shadow-lg shadow-indigo-500/25 hover:shadow-indigo-500/40 active:scale-[0.98] flex items-center gap-2 transition-all w-fit disabled:opacity-50"
        >
          <Upload className="w-4 h-4" />
          {isProcessing ? processingStatus : 'Upload PDF File'}
        </button>
      </div>

      {/* Hidden File Inputs */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,application/pdf"
        onChange={handleFileInputChange}
        className="hidden"
      />
      <input
        ref={reextractInputRef}
        type="file"
        accept=".pdf,application/pdf"
        onChange={(e) => {
          const files = e.target.files;
          if (files && files.length > 0 && selectedMaterial) {
            processUploadedFile(files[0], selectedMaterial);
          }
        }}
        className="hidden"
      />

      {/* Drag & Drop Upload Zone */}
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onClick={() => fileInputRef.current?.click()}
        className={`p-6 sm:p-8 rounded-2xl border-2 border-dashed transition-all cursor-pointer flex flex-col items-center justify-center text-center group backdrop-blur-xl ${
          isDragging
            ? 'border-indigo-400 bg-indigo-950/30 scale-[1.01]'
            : 'border-slate-800 hover:border-indigo-500/60 bg-slate-900/60 hover:bg-slate-900/90 shadow-xl'
        }`}
      >
        <div className="p-3.5 rounded-full bg-indigo-600/10 text-indigo-400 border border-indigo-500/20 group-hover:bg-gradient-to-r group-hover:from-indigo-500 group-hover:to-fuchsia-500 group-hover:text-white transition-all mb-3 shadow-md shadow-indigo-500/10">
          <Upload className="w-6 h-6" />
        </div>
        <h3 className="text-sm font-bold text-white">
          Drop your PDF study material here, or <span className="text-indigo-400 underline">browse computer</span>
        </h3>
        <p className="text-xs text-gray-400 mt-1 max-w-md">
          Permitted file formats: <strong className="text-gray-300">.pdf</strong> • Maximum size limit:{' '}
          <strong className="text-indigo-300">70 MB</strong>
        </p>

        <div className="flex items-center gap-3 mt-4 text-[11px] text-gray-500">
          <span className="flex items-center gap-1">
            <FileCheck className="w-3.5 h-3.5 text-emerald-400" /> Duplicate checking
          </span>
          <span>•</span>
          <span className="flex items-center gap-1">
            <Sparkles className="w-3.5 h-3.5 text-amber-400" /> AI OCR & Text indexing
          </span>
        </div>
      </div>

      {/* Search & Library Bar */}
      <div className="bg-slate-900/60 backdrop-blur-xl rounded-xl border border-slate-800 p-3.5 flex items-center justify-between gap-3 shadow-md">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-2.5 w-4 h-4 text-gray-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search uploaded materials by title or topic..."
            className="w-full pl-9 pr-3 py-1.5 bg-slate-950/60 border border-slate-800 rounded-lg text-xs text-white placeholder-gray-500 focus:outline-none focus:border-indigo-500"
          />
        </div>

        <span className="text-xs text-gray-400">
          Showing {filteredMaterials.length} of {materials.length} files
        </span>
      </div>

      {/* Documents Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {filteredMaterials.map((mat) => {
          const isStalePlaceholder = isPlaceholderExtractionText(mat.fullText);
          return (
            <div
              key={mat.id}
              onClick={() => openMaterialPreview(mat)}
              className="p-5 rounded-xl bg-slate-900/60 backdrop-blur-xl border border-slate-800 hover:border-indigo-500/40 hover:bg-slate-900/90 cursor-pointer transition-all flex flex-col justify-between group shadow-xl"
            >
              <div>
                {/* Card Top */}
                <div className="flex items-start justify-between gap-2 mb-3">
                  <div className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 shrink-0">
                    <FileSpreadsheet className="w-5 h-5" />
                  </div>
                  <div className="flex flex-col items-end">
                    <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-gray-800 text-gray-300">
                      {mat.fileSizeFormatted}
                    </span>
                    <span className="text-[9px] text-indigo-400 font-semibold mt-0.5">
                      {mat.pageCount ? `${mat.pageCount} ${mat.pageCount === 1 ? 'page' : 'pages'}` : '1 page'}
                    </span>
                    {isStalePlaceholder && (
                      <span className="text-[9px] text-amber-300 bg-amber-500/15 border border-amber-500/30 px-1.5 py-0.5 rounded mt-1">
                        Needs Re-extract
                      </span>
                    )}
                  </div>
                </div>

                {/* Title */}
                <h3 className="text-sm font-bold text-white group-hover:text-purple-300 transition-colors line-clamp-2">
                  {mat.name}
                </h3>

                {backgroundOcrIds.has(mat.id) && (
                  <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-purple-500/15 border border-purple-500/30 text-purple-300 text-[10px] font-semibold animate-pulse my-2">
                    <RefreshCw className="w-3 h-3 animate-spin text-purple-400 shrink-0" />
                    <span>AI Vision transcribing notes in background...</span>
                  </div>
                )}

                {/* Snippet */}
                <p className="text-xs text-gray-400 mt-2 line-clamp-3 leading-relaxed">
                  {mat.textSnippet}
                </p>

                {/* Tags */}
                <div className="flex flex-wrap gap-1.5 mt-3">
                  {mat.tags.map((tag) => (
                    <span
                      key={tag}
                      className="text-[10px] text-purple-300 bg-purple-500/10 px-2 py-0.5 rounded border border-purple-500/20 flex items-center gap-1"
                    >
                      <Tag className="w-2.5 h-2.5" />
                      {tag}
                    </span>
                  ))}
                </div>
              </div>

              {/* Bottom Actions */}
              <div className="mt-4 pt-3 border-t border-white/5 flex items-center justify-between text-xs text-gray-400">
                <span className="text-[10px] text-gray-500">
                  Uploaded {new Date(mat.uploadDate).toLocaleDateString()}
                </span>

                <div className="flex items-center gap-1">
                  {/* AI Summarize */}
                  <button
                    onClick={(e) => handleLaunchAI(mat, 'ai-summarizer', e)}
                    title="Summarize with AI"
                    className="p-1.5 rounded hover:bg-amber-500/20 text-gray-400 hover:text-amber-300 transition-colors"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                  </button>

                  {/* AI Quiz */}
                  <button
                    onClick={(e) => handleLaunchAI(mat, 'ai-quiz', e)}
                    title="Generate Quiz from PDF"
                    className="p-1.5 rounded hover:bg-emerald-500/20 text-gray-400 hover:text-emerald-300 transition-colors"
                  >
                    <HelpCircle className="w-3.5 h-3.5" />
                  </button>

                  {/* AI Flashcards */}
                  <button
                    onClick={(e) => handleLaunchAI(mat, 'ai-flashcards', e)}
                    title="Generate Flashcards from PDF"
                    className="p-1.5 rounded hover:bg-cyan-500/20 text-gray-400 hover:text-cyan-300 transition-colors"
                  >
                    <Layers className="w-3.5 h-3.5" />
                  </button>

                  {/* AI Chat (RAG) */}
                  <button
                    onClick={(e) => handleLaunchAI(mat, 'ai-assistant', e)}
                    title="Ask Questions with RAG"
                    className="p-1.5 rounded hover:bg-purple-500/20 text-gray-400 hover:text-purple-300 transition-colors"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                  </button>

                  {/* View Document details */}
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      openMaterialPreview(mat);
                    }}
                    title="Inspect Document"
                    className="p-1.5 rounded hover:bg-white/10 text-gray-400 hover:text-white transition-colors"
                  >
                    <Eye className="w-3.5 h-3.5" />
                  </button>

                  {/* Edit / Modify Material */}
                  <button
                    onClick={(e) => handleOpenEdit(mat, e)}
                    title="Edit / Modify Document"
                    className="p-1.5 rounded hover:bg-blue-500/20 text-gray-400 hover:text-blue-300 transition-colors"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>

                  {/* Delete with Confirmation Modal */}
                  <button
                    onClick={(e) => handleRequestDelete(mat, e)}
                    title="Delete PDF"
                    className="p-1.5 rounded hover:bg-red-500/20 text-gray-400 hover:text-red-400 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {filteredMaterials.length === 0 && (
        <div className="p-12 text-center bg-slate-900/60 backdrop-blur-xl rounded-xl border border-slate-800 space-y-3">
          <BookOpen className="w-8 h-8 text-gray-500 mx-auto" />
          <h3 className="text-sm font-semibold text-white">No materials found</h3>
          <p className="text-xs text-gray-400 max-w-sm mx-auto">
            Upload your lecture slides, notes, or research papers from your computer (up to 70 MB) to get started.
          </p>
        </div>
      )}

      {/* PDF Text Inspector & Viewer Modal */}
      {selectedMaterial && (() => {
        const activeMaterial =
          materials.find((m) => m.id === selectedMaterial.id) || selectedMaterial;
        const modalPages =
          Array.isArray(activeMaterial.pages) && activeMaterial.pages.length > 0
            ? activeMaterial.pages
            : parsePagesFromFullText(activeMaterial.fullText, activeMaterial.pageCount);
        const totalDisplayPages = activeMaterial.pageCount || modalPages.length || 1;
        const isStalePlaceholder = isPlaceholderExtractionText(activeMaterial.fullText);

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md animate-fade-in">
            <div className="relative w-full max-w-4xl bg-slate-900/95 border border-slate-800 rounded-2xl shadow-2xl p-6 text-gray-100 max-h-[92vh] flex flex-col">
              <div className="flex items-start justify-between pb-4 border-b border-white/5">
                <div className="flex items-center gap-3">
                  <div className="p-2.5 rounded-lg bg-red-500/10 text-red-400 border border-red-500/20">
                    <FileSpreadsheet className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-white truncate max-w-lg">
                      {activeMaterial.name}
                    </h3>
                    <p className="text-xs text-gray-400">
                      {activeMaterial.fileSizeFormatted} • {totalDisplayPages} {totalDisplayPages === 1 ? 'page' : 'pages'} • Uploaded{' '}
                      {new Date(activeMaterial.uploadDate).toLocaleDateString()}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setSelectedMaterial(null)}
                  className="p-1 text-gray-400 hover:text-white"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Quick Action Ribbon */}
              <div className="py-3 flex flex-wrap items-center justify-between gap-2 border-b border-white/5">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={(e) => {
                      handleLaunchAI(activeMaterial, 'ai-summarizer', e);
                      setSelectedMaterial(null);
                    }}
                    className="px-3 py-1.5 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 text-amber-300 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Summarize Document
                  </button>
                  <button
                    onClick={(e) => {
                      handleLaunchAI(activeMaterial, 'ai-quiz', e);
                      setSelectedMaterial(null);
                    }}
                    className="px-3 py-1.5 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-300 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors"
                  >
                    <HelpCircle className="w-3.5 h-3.5" />
                    Generate MCQs
                  </button>
                  <button
                    onClick={(e) => {
                      handleLaunchAI(activeMaterial, 'ai-flashcards', e);
                      setSelectedMaterial(null);
                    }}
                    className="px-3 py-1.5 bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-500/30 text-cyan-300 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    Make Flashcards
                  </button>
                  <button
                    onClick={(e) => {
                      handleLaunchAI(activeMaterial, 'ai-assistant', e);
                      setSelectedMaterial(null);
                    }}
                    className="px-3 py-1.5 bg-purple-500/10 hover:bg-purple-500/20 border border-purple-500/30 text-purple-300 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    Ask Study Assistant
                  </button>
                </div>

                {/* View Tabs + Re-extract */}
                <div className="flex items-center gap-2">
                  <div className="flex items-center bg-slate-950/80 border border-slate-800 rounded-lg p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setPreviewMode('text')}
                      className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                        previewMode === 'text'
                          ? 'bg-indigo-600 text-white'
                          : 'text-gray-400 hover:text-white'
                      }`}
                    >
                      Extracted Text
                    </button>
                    {activeMaterial.fileUrl &&
                      (activeMaterial.fileUrl.startsWith('/') ||
                        activeMaterial.fileUrl.startsWith('http')) && (
                      <button
                        type="button"
                        onClick={() => setPreviewMode('pdf')}
                        className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                          previewMode === 'pdf'
                            ? 'bg-indigo-600 text-white'
                            : 'text-gray-400 hover:text-white'
                        }`}
                      >
                        Original PDF
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={isProcessing}
                    onClick={() => handleReextractCurrentMaterial(activeMaterial)}
                    title="Extract all pages, diagrams, and scanned text using AI OCR"
                    className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-gray-200 rounded-lg text-[11px] font-medium flex items-center gap-1.5 transition-colors disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${isProcessing ? 'animate-spin' : ''}`} />
                    {isProcessing ? 'Extracting with OCR...' : 'Re-extract PDF'}
                  </button>
                </div>
              </div>

              {backgroundOcrIds.has(activeMaterial.id) && (
                <div className="mt-3 p-3 rounded-xl bg-purple-500/15 border border-purple-500/30 text-purple-200 text-xs flex items-center justify-between gap-3 animate-fade-in">
                  <div className="flex items-center gap-2">
                    <RefreshCw className="w-4 h-4 text-purple-400 animate-spin shrink-0" />
                    <span>
                      <strong>AI Vision OCR in progress:</strong> Handwritten notes are being transcribed in the background. You can read the full <strong>Original PDF</strong> right now! Extracted text and study tools will update automatically.
                    </span>
                  </div>
                  <span className="text-[10px] font-mono font-bold px-2 py-1 bg-purple-500/20 text-purple-300 rounded-md shrink-0">
                    Transcribing...
                  </span>
                </div>
              )}

              {isStalePlaceholder && !backgroundOcrIds.has(activeMaterial.id) && (
                <div className="mt-3 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                    <span>
                      This PDF entry contains placeholder text from an earlier upload. Click <strong>Re-extract Now</strong> to run AI OCR on all pages and extract full notes.
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={isProcessing}
                    onClick={() => handleReextractCurrentMaterial(activeMaterial)}
                    className="px-3 py-1 bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-100 rounded-lg font-semibold shrink-0 disabled:opacity-50 flex items-center gap-1.5"
                  >
                    <RefreshCw className={`w-3 h-3 ${isProcessing ? 'animate-spin' : ''}`} />
                    {isProcessing ? 'Running OCR...' : 'Re-extract Now'}
                  </button>
                </div>
              )}

              {/* Content Body */}
              {previewMode === 'pdf' &&
              activeMaterial.fileUrl &&
              (activeMaterial.fileUrl.startsWith('/') ||
                activeMaterial.fileUrl.startsWith('http')) ? (
                <div className="flex-1 py-4 flex flex-col gap-2 min-h-0">
                  <div className="flex items-center justify-between text-xs text-gray-400">
                    <span className="font-semibold uppercase text-gray-300">
                      Original PDF Document ({totalDisplayPages} {totalDisplayPages === 1 ? 'page' : 'pages'})
                    </span>
                    <a
                      href={activeMaterial.fileUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-indigo-400 hover:text-indigo-300 flex items-center gap-1"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Open in New Tab
                    </a>
                  </div>
                  <iframe
                    src={activeMaterial.fileUrl}
                    title={activeMaterial.name}
                    className="w-full h-[430px] rounded-xl border border-slate-800 bg-white"
                  />
                </div>
              ) : (
                <div className="flex-1 overflow-y-auto py-4 space-y-3 custom-scrollbar">
                  <div className="flex items-center justify-between text-xs text-gray-400">
                    <span className="font-semibold uppercase text-gray-300">
                      Indexed Text Content for AI Analysis ({totalDisplayPages}{' '}
                      {totalDisplayPages === 1 ? 'page' : 'pages'})
                    </span>
                    <div className="flex items-center gap-3">
                      <span>{activeMaterial.fullText.length} characters</span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(activeMaterial.fullText);
                          setCopiedPreview(true);
                          setTimeout(() => setCopiedPreview(false), 2000);
                        }}
                        className="text-indigo-400 hover:text-indigo-300 flex items-center gap-1"
                      >
                        {copiedPreview ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                        {copiedPreview ? 'Copied' : 'Copy Text'}
                      </button>
                    </div>
                  </div>

                  {modalPages.length > 0 ? (
                    <div className="space-y-3 max-h-[420px] overflow-y-auto pr-1 custom-scrollbar">
                      {modalPages.map((pg) => (
                        <div
                          key={pg.num}
                          className="p-4 bg-slate-950/70 rounded-xl border border-slate-800 space-y-2"
                        >
                          <div className="flex items-center justify-between border-b border-white/5 pb-1.5">
                            <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 font-mono">
                              Page {pg.num} of {totalDisplayPages}
                            </span>
                            <span className="text-[10px] text-gray-500">
                              {pg.text.length} chars
                            </span>
                          </div>
                          <div className="text-xs text-gray-300 whitespace-pre-wrap font-mono leading-relaxed">
                            {enhanceExtractedDiagrams(pg.text) || '(No embedded text detected on this page)'}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="p-4 bg-slate-950/70 rounded-xl border border-slate-800 text-xs text-gray-300 whitespace-pre-wrap font-mono leading-relaxed max-h-[420px] overflow-y-auto custom-scrollbar">
                      {enhanceExtractedDiagrams(activeMaterial.fullText)}
                    </div>
                  )}
                </div>
              )}

              <div className="pt-3 border-t border-white/5 flex justify-end">
                <button
                  type="button"
                  onClick={() => setSelectedMaterial(null)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-xs font-medium text-white rounded-lg transition-colors"
                >
                  Close Preview
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Edit Study Material Modal */}
      {materialToEdit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md animate-fade-in">
          <div className="relative w-full max-w-2xl bg-slate-900/95 border border-slate-800 rounded-2xl shadow-2xl p-6 text-gray-100 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between pb-4 border-b border-white/5">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-blue-500/15 text-blue-400 border border-blue-500/25">
                  <Edit3 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Edit Study Material</h3>
                  <p className="text-xs text-gray-400">Modify document title, tags, and extracted text</p>
                </div>
              </div>
              <button
                onClick={() => setMaterialToEdit(null)}
                className="p-1 text-gray-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEditMaterial} className="flex-1 overflow-y-auto space-y-4 py-4">
              <div>
                <label className="block text-xs font-semibold text-gray-300 mb-1">
                  Document Title *
                </label>
                <input
                  type="text"
                  required
                  value={editDocName}
                  onChange={(e) => setEditDocName(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-gray-700 rounded-lg text-sm text-white focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-300 mb-1">
                  Tags (comma-separated)
                </label>
                <input
                  type="text"
                  value={editDocTags}
                  onChange={(e) => setEditDocTags(e.target.value)}
                  placeholder="Distributed Systems, Algorithms, Exam"
                  className="w-full px-3 py-2 bg-slate-950 border border-gray-700 rounded-lg text-xs text-white focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-gray-300">
                    Extracted Study Content
                  </label>
                  <span className="text-[10px] text-gray-400">
                    {editDocText.length} characters
                  </span>
                </div>
                <textarea
                  rows={10}
                  value={editDocText}
                  onChange={(e) => setEditDocText(e.target.value)}
                  className="w-full px-3 py-2.5 bg-slate-950 border border-gray-700 rounded-lg text-xs text-gray-200 font-sans focus:outline-none focus:border-indigo-500 leading-relaxed custom-scrollbar"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-white/5">
                <button
                  type="button"
                  onClick={() => setMaterialToEdit(null)}
                  className="px-4 py-2 text-xs font-medium text-gray-300 bg-gray-800 hover:bg-gray-700 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 text-xs font-semibold text-white bg-gradient-to-r from-indigo-500 via-purple-500 to-fuchsia-500 hover:from-indigo-400 hover:via-purple-400 hover:to-fuchsia-400 rounded-xl shadow-lg shadow-indigo-500/25 flex items-center gap-1.5 transition-all"
                >
                  <Check className="w-3.5 h-3.5" />
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Mandatory Delete Confirmation Pop-up */}
      <DeleteModal
        isOpen={!!materialToDelete}
        itemName={materialToDelete?.name || ''}
        itemType="study document"
        onConfirm={handleConfirmDelete}
        onCancel={handleCancelDelete}
      />
    </div>
  );
};
