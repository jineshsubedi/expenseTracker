import { CreateWebWorkerMLCEngine, WebWorkerMLCEngine, type InitProgressReport } from '@mlc-ai/web-llm';

export const MODEL_ID = 'Qwen2.5-1.5B-Instruct-q4f32_1-MLC';

export type ExpenseCategory =
  | 'Food'
  | 'Groceries'
  | 'Utilities'
  | 'Transport'
  | 'Shopping'
  | 'Education'
  | 'Bills'
  | 'Health'
  | 'Transfer'
  | 'Other';

export interface ParsedReceipt {
  merchant: string;
  date: string;
  total: number;
  tax: number;
  category: ExpenseCategory;
  items: string[];
}

const RECEIPT_SCHEMA = JSON.stringify({
  type: 'object',
  properties: {
    merchant: { type: 'string' },
    date: { type: 'string' },
    total: { type: 'number' },
    tax: { type: 'number' },
    category: {
      type: 'string',
      enum: [
        'Food',
        'Groceries',
        'Utilities',
        'Transport',
        'Shopping',
        'Education',
        'Bills',
        'Health',
        'Transfer',
        'Other',
      ],
    },
    items: {
      type: 'array',
      items: { type: 'string' },
      maxItems: 15,
    },
  },
  required: ['merchant', 'total', 'category'],
  additionalProperties: false,
});

let engineInstance: WebWorkerMLCEngine | null = null;

export async function getReceiptEngine(
  onProgress?: (report: InitProgressReport) => void
): Promise<WebWorkerMLCEngine> {
  if (engineInstance) return engineInstance;

  if (!('gpu' in navigator)) {
    throw new Error('WebGPU is not supported in this browser. Use Chrome or Edge with WebGPU enabled.');
  }

  const worker = new Worker(new URL('./llm.worker.ts', import.meta.url), {
    type: 'module',
  });

  engineInstance = await CreateWebWorkerMLCEngine(worker, MODEL_ID, {
    initProgressCallback: onProgress,
  });

  return engineInstance;
}

export async function extractReceiptJSON(
  engine: WebWorkerMLCEngine,
  rawOcrText: string
): Promise<ParsedReceipt> {
  const response = await engine.chat.completions.create({
    messages: [
      {
        role: 'system',
        content: [
          'Extract receipt or payment details into strict JSON with keys:',
          '- merchant (string): the actual organization, store, hotel, school, or payee receiving the money. NEVER use a payment method/wallet name (e.g. eSewa, Khalti, Fonepay, ConnectIPS, Card), PAN No., VAT No., or Bill No. as the merchant.',
          '- date (YYYY-MM-DD): transaction date if clearly present, otherwise empty string "". Do NOT invent or guess a date.',
          '- total (number): prefer Grand Total over Total, Amount, Paid Amount, or Net Amount when multiple appear. Return 0 only if no amount exists.',
          '- tax (number): VAT/tax amount, or 0 if missing.',
          '- category (string): choose the BEST match from: Food, Groceries, Utilities, Transport, Shopping, Education, Bills, Health, Transfer, Other. Tuition, course fees, exams, schools, and colleges MUST be Education. Restaurants, cafes, and hotel meals are Food.',
          '- items (array of strings): purchased goods, services, or course names actually present in the text (e.g. "Teacher Service Commission (TSC)", "First Paper"). NEVER invent items and NEVER include student/customer names, emails, addresses, phone numbers, PAN numbers, or reference codes.',
        ].join('\n'),
      },
      {
        role: 'user',
        content: `Receipt text:\n${rawOcrText}`,
      },
    ],
    temperature: 0.1,
    max_tokens: 512,
    response_format: {
      type: 'json_object',
      schema: RECEIPT_SCHEMA,
    },
  });

  const content = response.choices[0]?.message?.content;
  if (!content) {
    throw new Error('Model returned an empty response.');
  }

  const parsed = JSON.parse(content) as ParsedReceipt;

  // Guardrail 1: Align tabular header/value rows like:
  // "Scholar Penal Tax Paid Bal Due"
  // "0.00    0.00  20.00 3095.00 1925.00"
  const lines = rawOcrText.split('\n').map((l) => l.trim()).filter(Boolean);
  let matchedPaidFromTable = false;
  for (let i = 0; i < lines.length - 1; i++) {
    const headerTokens = lines[i].split(/\s+/);
    const paidIdx = headerTokens.findIndex((t) => /^paid$/i.test(t));
    if (paidIdx === -1) continue;

    // Combine multi-word headers like "Bal Due" only after Paid; before Paid check numeric tokens
    const valueTokens = lines[i + 1].match(/\d[\d,]*(?:\.\d{1,2})?/g);
    if (valueTokens && valueTokens[paidIdx]) {
      const paidVal = Number.parseFloat(valueTokens[paidIdx].replace(/,/g, ''));
      if (Number.isFinite(paidVal) && paidVal > 0) {
        parsed.total = paidVal;
        matchedPaidFromTable = true;
      }
      const taxIdx = headerTokens.findIndex((t) => /^tax|vat$/i.test(t));
      if (taxIdx !== -1 && valueTokens[taxIdx]) {
        const taxVal = Number.parseFloat(valueTokens[taxIdx].replace(/,/g, ''));
        if (Number.isFinite(taxVal) && taxVal >= 0) {
          parsed.tax = taxVal;
        }
      }
      break;
    }
  }

  // Guardrail 2: If OCR explicitly has a "Grand Total" / "Net Total" and no Paid table row matched,
  // prefer that exact number over an earlier subtotal/row amount.
  if (!matchedPaidFromTable) {
    const grandTotalMatch = rawOcrText.match(
      /(?:grand\s*total|net\s*total)\s*[:=\-]?\s*(?:rs\.?|npr|nrs\.?|\$)?\s*([\d,]+(?:\.\d{1,2})?)/i
    );
    if (grandTotalMatch?.[1]) {
      const num = Number.parseFloat(grandTotalMatch[1].replace(/,/g, ''));
      if (Number.isFinite(num) && num > 0) {
        parsed.total = num;
      }
    }
  }

  // Guardrail 3: Ensure obvious school/college/tuition receipts are categorized as Education
  const haystack = `${parsed.merchant} ${(parsed.items || []).join(' ')}`.toLowerCase();
  if (
    (parsed.category === 'Bills' || parsed.category === 'Shopping' || parsed.category === 'Other') &&
    /\b(school|college|university|academy|tuition|exam\s*fee|course|cedep)\b/.test(haystack)
  ) {
    parsed.category = 'Education';
  }

  return parsed;
}