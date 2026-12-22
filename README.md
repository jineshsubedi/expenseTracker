# ExpenseTracker (WebLLM PWA)

**ExpenseTracker** is a 100% on-device Progressive Web App (PWA) that extracts, categorizes, and tracks expenses from **receipt images** (`JPG`, `PNG`, `WebP`) and **PDFs** (both digital and scanned) — directly inside your browser with no backend server or API keys required.

![ExpenseTracker Screenshot](docs/tracker_pwa.png)

It combines:
- **PaddleOCR (`ppu-paddle-ocr` + `onnxruntime-web`)** for accurate local line-by-line OCR on receipts, tables, and payment slips.
- **PDF.js (`pdfjs-dist`)** for reading digital PDF text, with automatic fallback to PaddleOCR for scanned PDFs.
- **WebLLM (`Qwen2.5-1.5B-Instruct-q4f32_1-MLC`)** running via **WebGPU** in a Web Worker to extract structured JSON and auto-categorize expenses (`Food`, `Groceries`, `Utilities`, `Transport`, `Shopping`, `Education`, `Bills`, `Health`, `Transfer`, `Other`).
- **Local persistence & CSV export** stored directly in `localStorage`.

---

## Benefits

- **100% Private & Local**: Your receipts, student fees, phone numbers, and spending history never leave your device.
- **Zero API Costs**: No OpenAI, Gemini, or cloud OCR keys needed — everything runs via WebGPU and WebAssembly.
- **Works Offline (PWA)**: Once cached, the app shell, ONNX Runtime WASM, and model weights run offline.
- **Human-in-the-Loop Accuracy**: A segregated 2-step workflow lets you review/edit OCR text before sending it to the LLM, plus inline **Edit** controls on every saved Expense History item.
- **Smart Guardrails**: Post-processing handles payment-wallet receipts (ignoring `eSewa`, `Khalti`, `Fonepay`, `PAN No.`, etc. as the merchant), aligns tabular `Paid`/`Tax` columns, prefers `Grand Total` over subtotals, and detects `Education` receipts.
- **Portable Data**: Search, filter by category, view extracted line items, and export filtered history to CSV.

---

## Installation & Setup

### Prerequisites
- **Node.js** 18+ and `npm`
- A modern browser with **WebGPU** support (Chrome, Edge, or Chromium-based browsers recommended)

### Steps
```bash
# 1. Install dependencies
npm install

# 2. Start the development server
npm run dev

# 3. Build for production (with PWA service worker)
npm run build

# 4. Preview the production build locally
npm run preview
```

> **Note (Linux / NVIDIA GPUs):** If WebGPU isn't detected by default, open `chrome://flags` and enable **Unsafe WebGPU Support** (`#enable-unsafe-webgpu`) and **Vulkan** (`#enable-vulkan`), then restart your browser. Check `https://webgpureport.org/` to verify adapter support. The project uses the `q4f32_1` model variant for broad compatibility across GPUs without requiring `shader-f16`.

---

## How to Use (2-Step Workflow)

1. **Upload** a receipt image or PDF (drag-and-drop or click to browse).
2. Click **`1. Extract Text (OCR)`** — PaddleOCR (or PDF.js) extracts the text line-by-line and opens the text editor so you can inspect or fix any OCR typos.
3. Click **`2. Parse & Categorize`** — Qwen2.5-1.5B parses the text into structured JSON, applies accuracy guardrails, and saves it to **Expense History**.
4. Use **Edit**, **Details**, **Delete**, category filter pills, search, or **Export CSV** in Expense History.

---

## Samples

### Sample 1: Supermarket Receipt (Text / Image)
Input:
```text
BHATBHATENI SUPERMARKET
Date: 2026-12-22
Milk 1L        120.00
Bread           85.00
Eggs (12)      240.00
VAT 13%         57.85
Total          502.85
```

Output JSON:
```json
{
  "merchant": "BHATBHATENI SUPERMARKET",
  "date": "2026-12-22",
  "total": 502.85,
  "tax": 57.85,
  "category": "Groceries",
  "items": ["Milk 1L", "Bread", "Eggs (12)"]
}
```

### Sample 2: Digital Wallet Fee Receipt (eSewa / CEDEP Nepal)
Extracts the actual payee (`CEDEP Nepal`) instead of the payment wallet (`eSewa Wallet`), captures `Amount` as `total`, and classifies the course fee under **`Education`**:
```json
{
  "merchant": "CEDEP Nepal, Putalisadak",
  "date": "2022-01-26",
  "total": 7000,
  "tax": 0,
  "category": "Education",
  "items": ["First Paper", "Teacher Service Commission (TSC)"]
}
```

### Sample 3: School Fee Receipt with Tabular Totals
Aligns the `Paid` (`3095.00`) and `Tax` (`20.00`) columns from the summary table rather than using `Total Bill: 5000.00`:
```json
{
  "merchant": "Shree Mahendra Higher Secondary School",
  "date": "2069-09-12",
  "total": 3095,
  "tax": 20,
  "category": "Education",
  "items": [
    "Monthly Fee",
    "Transportation Fee",
    "Exam Fee",
    "Computer Fee",
    "Tie/Belt"
  ]
}
```
