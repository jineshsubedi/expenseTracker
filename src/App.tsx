import { useEffect, useMemo, useRef, useState } from 'react';
import { getReceiptEngine, extractReceiptJSON } from './receiptLLM';
import { extractTextFromFile } from './receiptOcr';
import {
  CATEGORIES,
  exportExpensesCsv,
  loadExpenses,
  saveExpenses,
  type ExpenseCategory,
  type ExpenseEntry,
} from './receiptStorage';
import './App.css';

const SAMPLE_RECEIPT = `BHATBHATENI SUPERMARKET
Date: 2026-12-22
Milk 1L        120.00
Bread           85.00
Eggs (12)      240.00
VAT 13%         57.85
Total          502.85`;

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatAmount(value: number): string {
  const num = Number.isFinite(value) ? value : 0;
  return num.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export default function App() {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [rawText, setRawText] = useState('');
  const [showTextEditor, setShowTextEditor] = useState(false);

  const [status, setStatus] = useState('Upload a receipt image or PDF to begin.');
  const [progress, setProgress] = useState<number | null>(null);
  const [isError, setIsError] = useState(false);
  const [busy, setBusy] = useState(false);

  const [expenses, setExpenses] = useState<ExpenseEntry[]>(() => loadExpenses());
  const [categoryFilter, setCategoryFilter] = useState<ExpenseCategory | 'All'>('All');
  const [search, setSearch] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<{
    merchant: string;
    category: ExpenseCategory;
    date: string;
    total: string;
  } | null>(null);

  useEffect(() => {
    saveExpenses(expenses);
  }, [expenses]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const handleFileSelect = (file: File | null) => {
    if (!file) return;
    if (previewUrl) URL.revokeObjectURL(previewUrl);

    setSelectedFile(file);
    setRawText('');
    setIsError(false);
    setProgress(null);

    if (file.type.startsWith('image/')) {
      setPreviewUrl(URL.createObjectURL(file));
    } else {
      setPreviewUrl(null);
    }

    setStatus(`Ready to parse "${file.name}".`);
  };

  const handleClearFile = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedFile(null);
    setPreviewUrl(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
    setStatus('Upload a receipt image or PDF to begin.');
    setProgress(null);
    setIsError(false);
  };

  const handleExtractOcr = async () => {
    if (!selectedFile) {
      setIsError(true);
      setStatus('Please upload an image or PDF first.');
      return;
    }

    setBusy(true);
    setIsError(false);
    setProgress(0);

    try {
      const text = await extractTextFromFile(selectedFile, (msg, pct) => {
        setStatus(msg);
        if (typeof pct === 'number') setProgress(pct);
      });
      setRawText(text);
      setShowTextEditor(true);
      if (!text) {
        setIsError(true);
        setStatus('No text could be extracted. Try a clearer image or type the text manually.');
      } else {
        setStatus('OCR complete — review/fix the text below, then click "2. Parse & Categorize".');
        setProgress(100);
      }
    } catch (err) {
      setIsError(true);
      setProgress(null);
      setStatus(`OCR Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleParse = async () => {
    const textToParse = rawText.trim();
    if (!textToParse) {
      setIsError(true);
      setStatus('Extract text via OCR first, or paste receipt text to parse.');
      return;
    }

    setBusy(true);
    setIsError(false);
    setProgress(0);

    try {
      setStatus('Loading local AI model (WebGPU)...');
      setProgress(0);
      const engine = await getReceiptEngine((report) => {
        setStatus(report.text);
        if (typeof report.progress === 'number') {
          setProgress(Math.round(report.progress * 100));
        }
      });

      setStatus('Categorizing & extracting receipt JSON...');
      setProgress(null);
      const parsed = await extractReceiptJSON(engine, textToParse);

      const newEntry: ExpenseEntry = {
        ...parsed,
        id: crypto.randomUUID(),
        createdAt: new Date().toISOString(),
        date: parsed.date || new Date().toISOString().slice(0, 10),
        tax: Number(parsed.tax) || 0,
        total: Number(parsed.total) || 0,
        items: Array.isArray(parsed.items) ? parsed.items : [],
        sourceName: selectedFile?.name || 'Manual / Text',
      };

      setExpenses((prev) => [newEntry, ...prev]);
      setExpandedId(newEntry.id);
      setStatus(`Saved "${newEntry.merchant}" under ${newEntry.category}.`);
      setProgress(100);
    } catch (err) {
      setIsError(true);
      setProgress(null);
      setStatus(`Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = (id: string) => {
    setExpenses((prev) => prev.filter((item) => item.id !== id));
    if (expandedId === id) setExpandedId(null);
    if (editingId === id) {
      setEditingId(null);
      setEditDraft(null);
    }
  };

  const handleStartEdit = (entry: ExpenseEntry) => {
    setEditingId(entry.id);
    setEditDraft({
      merchant: entry.merchant,
      category: entry.category,
      date: entry.date || '',
      total: String(entry.total ?? 0),
    });
  };

  const handleCancelEdit = () => {
    setEditingId(null);
    setEditDraft(null);
  };

  const handleSaveEdit = (id: string) => {
    if (!editDraft) return;
    setExpenses((prev) =>
      prev.map((item) =>
        item.id === id
          ? {
            ...item,
            merchant: editDraft.merchant.trim() || 'Unknown Merchant',
            category: editDraft.category,
            date: editDraft.date.trim(),
            total: Number.parseFloat(editDraft.total) || 0,
          }
          : item
      )
    );
    setEditingId(null);
    setEditDraft(null);
  };

  const handleUseSample = () => {
    handleClearFile();
    setRawText(SAMPLE_RECEIPT);
    setShowTextEditor(true);
    setStatus('Sample receipt loaded. Click "Parse & Categorize".');
  };

  const filteredExpenses = useMemo(() => {
    const q = search.trim().toLowerCase();
    return expenses.filter((e) => {
      if (categoryFilter !== 'All' && e.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        e.merchant.toLowerCase().includes(q) ||
        e.category.toLowerCase().includes(q) ||
        (e.date || '').toLowerCase().includes(q) ||
        (e.items || []).some((i) => i.toLowerCase().includes(q))
      );
    });
  }, [expenses, categoryFilter, search]);

  const stats = useMemo(() => {
    const totalSpent = expenses.reduce((sum, e) => sum + (Number(e.total) || 0), 0);
    const byCategory = new Map<string, number>();
    for (const e of expenses) {
      byCategory.set(e.category, (byCategory.get(e.category) || 0) + (Number(e.total) || 0));
    }
    let topCategory = '—';
    let topAmount = 0;
    for (const [cat, amt] of byCategory.entries()) {
      if (amt > topAmount) {
        topAmount = amt;
        topCategory = cat;
      }
    }
    return {
      totalSpent,
      count: expenses.length,
      topCategory,
    };
  }, [expenses]);

  const isPdfSelected =
    selectedFile?.type === 'application/pdf' ||
    selectedFile?.name.toLowerCase().endsWith('.pdf');

  return (
    <main className="app">
      <header className="header">
        <div>
          <h1>ExpenseTracker</h1>
          <p className="subtitle">Upload receipt images or PDFs — parsed & categorized locally.</p>
        </div>
        <span className="badge">● 100% On-Device (WebGPU + OCR)</span>
      </header>

      <section className="card">
        <div
          className={`dropzone ${isDragging ? 'dragging' : ''}`}
          role="button"
          tabIndex={0}
          onClick={() => fileInputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            const dropped = e.dataTransfer.files?.[0];
            if (dropped) handleFileSelect(dropped);
          }}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,application/pdf,.pdf"
            hidden
            onChange={(e) => handleFileSelect(e.target.files?.[0] ?? null)}
          />
          <div className="dropzone-icon">🧾</div>
          <p className="dropzone-title">Drop a receipt image or PDF here, or click to browse</p>
          <p className="dropzone-hint">Supports JPG, PNG, WebP, and PDF (digital or scanned)</p>
        </div>

        {selectedFile && (
          <div className="file-preview">
            {previewUrl ? (
              <img src={previewUrl} alt="Receipt preview" className="preview-thumb" />
            ) : (
              <div className="pdf-thumb">{isPdfSelected ? 'PDF' : 'FILE'}</div>
            )}
            <div className="file-meta">
              <p className="file-name">{selectedFile.name}</p>
              <p className="file-size">{formatSize(selectedFile.size)}</p>
            </div>
            <button type="button" className="btn btn-ghost" onClick={handleClearFile} disabled={busy}>
              Remove
            </button>
          </div>
        )}

        <div className="text-toggle">
          <button
            type="button"
            className="link-btn"
            onClick={() => setShowTextEditor((prev) => !prev)}
          >
            {showTextEditor ? 'Hide raw receipt text' : 'Paste or edit raw receipt text'}
          </button>
          {' · '}
          <button type="button" className="link-btn" onClick={handleUseSample} disabled={busy}>
            Try sample receipt
          </button>
          {showTextEditor && (
            <textarea
              className="ocr-textarea"
              rows={7}
              value={rawText}
              placeholder="Extracted OCR text will appear here, or paste receipt text directly..."
              onChange={(e) => setRawText(e.target.value)}
            />
          )}
        </div>

        <div className="actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={handleExtractOcr}
            disabled={busy || !selectedFile}
          >
            1. Extract Text (OCR)
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleParse}
            disabled={busy || !rawText.trim()}
          >
            {busy ? 'Processing...' : '2. Parse & Categorize'}
          </button>
          <div className="status-bar">
            <div className={`status-text ${isError ? 'error' : ''}`}>
              <span>{status}</span>
              {progress !== null && progress > 0 && progress < 100 && <span>{progress}%</span>}
            </div>
            {busy && progress !== null && (
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${Math.min(100, progress)}%` }} />
              </div>
            )}
          </div>
        </div>
      </section>

      <section className="stats-grid">
        <div className="stat-card">
          <p className="stat-label">Total Tracked</p>
          <p className="stat-value">{formatAmount(stats.totalSpent)}</p>
        </div>
        <div className="stat-card">
          <p className="stat-label">Receipts</p>
          <p className="stat-value">{stats.count}</p>
        </div>
        <div className="stat-card">
          <p className="stat-label">Top Category</p>
          <p className="stat-value">{stats.topCategory}</p>
        </div>
      </section>

      <section className="card">
        <div className="history-header">
          <h2>Expense History</h2>
          <div className="history-controls">
            <input
              type="search"
              className="search-input"
              placeholder="Search merchant or item..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-secondary"
              disabled={expenses.length === 0}
              onClick={() => exportExpensesCsv(filteredExpenses)}
            >
              Export CSV
            </button>
          </div>
        </div>

        <div className="filter-pills">
          {(['All', ...CATEGORIES] as const).map((cat) => (
            <button
              key={cat}
              type="button"
              className={`pill ${categoryFilter === cat ? 'active' : ''}`}
              onClick={() => setCategoryFilter(cat)}
            >
              {cat}
            </button>
          ))}
        </div>

        {filteredExpenses.length === 0 ? (
          <div className="empty-state">
            {expenses.length === 0
              ? 'No receipts tracked yet. Upload a receipt or click "Try sample receipt".'
              : 'No expenses match your current filter.'}
          </div>
        ) : (
          <div className="expense-list">
            {filteredExpenses.map((entry) => {
              const isExpanded = expandedId === entry.id;
              const isEditing = editingId === entry.id && editDraft !== null;
              return (
                <article key={entry.id} className="expense-row">
                  {isEditing ? (
                    <div>
                      <div className="edit-grid">
                        <label className="edit-field">
                          Merchant
                          <input
                            className="edit-input"
                            type="text"
                            value={editDraft.merchant}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, merchant: e.target.value })
                            }
                          />
                        </label>
                        <label className="edit-field">
                          Category
                          <select
                            className="edit-input"
                            value={editDraft.category}
                            onChange={(e) =>
                              setEditDraft({
                                ...editDraft,
                                category: e.target.value as ExpenseCategory,
                              })
                            }
                          >
                            {CATEGORIES.map((cat) => (
                              <option key={cat} value={cat}>
                                {cat}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="edit-field">
                          Date
                          <input
                            className="edit-input"
                            type="date"
                            value={editDraft.date}
                            onChange={(e) => setEditDraft({ ...editDraft, date: e.target.value })}
                          />
                        </label>
                        <label className="edit-field">
                          Total
                          <input
                            className="edit-input"
                            type="number"
                            step="0.01"
                            value={editDraft.total}
                            onChange={(e) => setEditDraft({ ...editDraft, total: e.target.value })}
                          />
                        </label>
                      </div>
                      <div className="edit-actions">
                        <button type="button" className="btn btn-secondary" onClick={handleCancelEdit}>
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() => handleSaveEdit(entry.id)}
                        >
                          Save
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="expense-main">
                      <div className="expense-left">
                        <p className="expense-merchant">{entry.merchant || 'Unknown Merchant'}</p>
                        <div className="expense-meta">
                          <span className={`cat-badge cat-${entry.category}`}>{entry.category}</span>
                          <span>{entry.date || 'No date'}</span>
                          {entry.tax > 0 && <span>Tax: {formatAmount(entry.tax)}</span>}
                          {entry.sourceName && <span>• {entry.sourceName}</span>}
                        </div>
                      </div>
                      <div className="expense-right">
                        <span className="expense-amount">{formatAmount(entry.total)}</span>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          onClick={() => handleStartEdit(entry)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          onClick={() => setExpandedId(isExpanded ? null : entry.id)}
                        >
                          {isExpanded ? 'Hide' : 'Details'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          onClick={() => handleDelete(entry.id)}
                          title="Delete expense"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  )}
                  {isExpanded && !isEditing && (
                    <div className="expense-items">
                      <strong>Items ({entry.items?.length ?? 0}):</strong>
                      {entry.items && entry.items.length > 0 ? (
                        <ul>
                          {entry.items.map((item, idx) => (
                            <li key={`${entry.id}-${idx}`}>{item}</li>
                          ))}
                        </ul>
                      ) : (
                        <p style={{ margin: '0.25rem 0 0' }}>No line items extracted.</p>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </main>
  );
}
