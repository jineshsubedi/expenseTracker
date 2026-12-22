import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PaddleOcrService } from 'ppu-paddle-ocr/web';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export type ProgressCallback = (status: string, progress?: number) => void;

let paddleServicePromise: Promise<PaddleOcrService> | null = null;

async function getPaddleService(onProgress?: ProgressCallback): Promise<PaddleOcrService> {
  if (!paddleServicePromise) {
    paddleServicePromise = (async () => {
      onProgress?.('Loading PaddleOCR models (first run downloads ~10–25 MB)...', 10);
      const service = new PaddleOcrService();
      await service.initialize();
      return service;
    })().catch((err) => {
      paddleServicePromise = null;
      throw err;
    });
  }
  return paddleServicePromise;
}

export async function extractTextFromFile(
  file: File,
  onProgress?: ProgressCallback
): Promise<string> {
  const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
  if (isPdf) {
    return extractTextFromPdf(file, onProgress);
  }
  return extractTextFromImage(file, onProgress);
}

async function canvasToArrayBuffer(canvas: HTMLCanvasElement): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Failed to convert PDF page canvas to image blob.'));
          return;
        }
        blob.arrayBuffer().then(resolve, reject);
      },
      'image/png'
    );
  });
}

async function extractTextFromImage(
  image: File | HTMLCanvasElement,
  onProgress?: ProgressCallback
): Promise<string> {
  const service = await getPaddleService(onProgress);
  onProgress?.('Running PaddleOCR text detection & recognition...', 55);

  const buffer =
    image instanceof HTMLCanvasElement
      ? await canvasToArrayBuffer(image)
      : await image.arrayBuffer();

  const result = await service.recognize(buffer);
  onProgress?.('PaddleOCR complete.', 100);
  return (result.text ?? '').trim();
}

async function extractTextFromPdf(
  file: File,
  onProgress?: ProgressCallback
): Promise<string> {
  onProgress?.('Reading PDF document...', 10);
  const buffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: buffer }).promise;

  const pageTexts: string[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    onProgress?.(
      `Reading PDF page ${i} of ${pdf.numPages}...`,
      Math.round((i / pdf.numPages) * 100)
    );
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const text = content.items
      .map((item) => ('str' in item ? item.str : ''))
      .join(' ')
      .trim();
    if (text) pageTexts.push(text);
  }

  const combined = pageTexts.join('\n').trim();
  if (combined.length >= 20) {
    return combined;
  }

  // Fallback for scanned PDFs: render up to first 2 pages to canvas and run PaddleOCR
  const ocrTexts: string[] = [];
  const maxPages = Math.min(pdf.numPages, 2);
  for (let i = 1; i <= maxPages; i++) {
    onProgress?.(`Scanned PDF detected — PaddleOCR on page ${i} of ${maxPages}...`, 15);
    const page = await pdf.getPage(i);
    const viewport = page.getViewport({ scale: 2 });
    const canvas = document.createElement('canvas');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;
    await page.render({ canvas, canvasContext: ctx, viewport }).promise;
    const text = await extractTextFromImage(canvas, onProgress);
    if (text) ocrTexts.push(text);
  }

  return ocrTexts.join('\n').trim();
}
