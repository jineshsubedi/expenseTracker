import type { ExpenseCategory, ParsedReceipt } from './receiptLLM';

export type { ExpenseCategory };

export const CATEGORIES: ExpenseCategory[] = [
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
];

export interface ExpenseEntry extends ParsedReceipt {
  id: string;
  createdAt: string;
  sourceName?: string;
}

const STORAGE_KEY = 'receipt-ai-expenses-v1';

export function loadExpenses(): ExpenseEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveExpenses(entries: ExpenseEntry[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Ignore storage quota errors
  }
}

export function exportExpensesCsv(entries: ExpenseEntry[]): void {
  const header = ['Date', 'Merchant', 'Category', 'Tax', 'Total', 'Items', 'Source'];
  const escape = (val: string | number) => `"${String(val ?? '').replace(/"/g, '""')}"`;

  const rows = entries.map((e) =>
    [
      e.date || '',
      e.merchant,
      e.category,
      e.tax ?? 0,
      e.total ?? 0,
      (e.items || []).join('; '),
      e.sourceName || '',
    ]
      .map(escape)
      .join(',')
  );

  const csv = [header.join(','), ...rows].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `expenses-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
