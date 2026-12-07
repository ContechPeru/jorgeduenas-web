import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { formatLimaDateTime } from './notes.ts';
import type {
  HighlightColor,
  NoteFolder,
  PreviewKind,
  WorkspaceNote,
} from './types.ts';

export const PRINT_IFRAME_CLEANUP_MS = 60_000;

const IMAGE_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'svg',
  'bmp',
  'avif',
  'ico',
]);

const MARKDOWN_EXTENSIONS = new Set(['md', 'markdown', 'mdx']);

const CSV_EXTENSIONS = new Set(['csv', 'tsv']);

const TEXT_EXTENSIONS = new Set([
  'txt',
  'json',
  'yaml',
  'yml',
  'log',
  'xml',
  'html',
  'htm',
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'css',
  'scss',
  'py',
  'sql',
  'sh',
  'bash',
  'env',
  'ini',
  'toml',
  'conf',
  'caddyfile',
  'astro',
  'tex',
  'bib',
]);

export function getFileExtension(filename: string): string {
  const clean = filename.trim().toLowerCase();
  const lastSlash = clean.lastIndexOf('/');
  const base = lastSlash >= 0 ? clean.slice(lastSlash + 1) : clean;
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) {
    return '';
  }
  return base.slice(dot + 1);
}

export function classifyPreviewKind(
  filename: string,
  mimeType?: string,
): PreviewKind {
  const ext = getFileExtension(filename);
  const mime = (mimeType ?? '').toLowerCase().split(';')[0].trim();

  if (ext === 'pdf' || mime === 'application/pdf') {
    return 'pdf';
  }
  if (IMAGE_EXTENSIONS.has(ext) || mime.startsWith('image/')) {
    return 'image';
  }
  if (
    MARKDOWN_EXTENSIONS.has(ext) ||
    mime === 'text/markdown' ||
    mime === 'text/x-markdown'
  ) {
    return 'markdown';
  }
  if (
    ext === 'docx' ||
    mime ===
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    return 'docx';
  }
  if (
    CSV_EXTENSIONS.has(ext) ||
    mime === 'text/csv' ||
    mime === 'text/tab-separated-values'
  ) {
    return 'csv';
  }
  if (
    TEXT_EXTENSIONS.has(ext) ||
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/xml' ||
    mime === 'application/javascript'
  ) {
    return 'text';
  }
  return 'unsupported';
}

export function shortFileTypeLabel(
  filename: string,
  isDirectory = false,
  mimeType?: string,
): string {
  if (isDirectory || mimeType === 'directory') {
    return 'CARPETA';
  }
  const ext = getFileExtension(filename).toUpperCase();
  const kind = classifyPreviewKind(filename, mimeType);
  if (kind === 'pdf') return 'PDF';
  if (kind === 'docx') return 'DOCX';
  if (kind === 'image') return ext === 'SVG' ? 'SVG' : 'IMG';
  if (kind === 'markdown') return 'MD';
  if (kind === 'csv') return ext === 'TSV' ? 'TSV' : 'CSV';
  if (ext) return ext.slice(0, 6);
  return 'ARCHIVO';
}

export function parseCsvRows(rawText: string, delimiter = ','): string[][] {
  const text = rawText.replace(/^\uFEFF/, '');
  if (!text) return [];

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      if (text[i + 1] === '\n') {
        i++;
      }
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (inQuotes || field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stripUnsafeHtmlFallback(html: string): string {
  return html
    .replace(
      /<\s*(script|style|iframe|object|embed|svg|math|form|base|meta|link)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi,
      '',
    )
    .replace(
      /<\s*(script|style|iframe|object|embed|svg|math|form|base|meta|link)\b[^>]*\/?>/gi,
      '',
    )
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(
      /(href|src)\s*=\s*(?:"\s*(?:javascript|vbscript|data:text\/html)[^"]*"|'\s*(?:javascript|vbscript|data:text\/html)[^']*')/gi,
      '$1="#"',
    );
}

export function sanitizeHtml(dirtyHtml: string): string {
  const purifier = DOMPurify as unknown as {
    isSupported?: boolean;
    sanitize?: (dirty: string, config?: Record<string, unknown>) => string;
  };
  if (
    purifier &&
    purifier.isSupported &&
    typeof purifier.sanitize === 'function'
  ) {
    return purifier.sanitize(dirtyHtml, {
      USE_PROFILES: { html: true },
    });
  }
  return stripUnsafeHtmlFallback(dirtyHtml);
}

export function renderMarkdownSafe(markdownText: string): string {
  const rawHtml = marked.parse(markdownText ?? '', {
    async: false,
    gfm: true,
    breaks: true,
  });
  return sanitizeHtml(rawHtml);
}

export interface DocxRenderResult {
  html: string;
  messages: Array<{ type: string; message: string }>;
}

export async function renderDocxSafe(
  arrayBuffer: ArrayBuffer,
): Promise<DocxRenderResult> {
  const mod = await import('mammoth/mammoth.browser.min.js');
  const api =
    (typeof mod.convertToHtml === 'function' ? mod : undefined) ??
    (mod.default && typeof mod.default.convertToHtml === 'function'
      ? mod.default
      : undefined) ??
    (
      globalThis as unknown as {
        mammoth?: { convertToHtml?: typeof mod.convertToHtml };
      }
    ).mammoth;

  if (!api || typeof api.convertToHtml !== 'function') {
    throw new Error('No se pudo inicializar el visor de documentos DOCX.');
  }

  const result = await api.convertToHtml({ arrayBuffer });
  return {
    html: sanitizeHtml(result.value ?? ''),
    messages: (result.messages ?? []).map((m) => ({
      type: m.type,
      message: m.message,
    })),
  };
}

function createLaidOutPrintIframe(): HTMLIFrameElement {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.left = '-9999px';
  iframe.style.top = '0';
  iframe.style.width = '100vw';
  iframe.style.height = '100vh';
  iframe.style.visibility = 'hidden';
  iframe.style.border = '0';
  return iframe;
}

export function printPdfBlob(
  blobUrl: string,
  options?: { revokeBlob?: boolean; timeoutMs?: number },
): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return;
  }

  const shouldRevoke = options?.revokeBlob !== false;
  const timeoutMs = options?.timeoutMs ?? PRINT_IFRAME_CLEANUP_MS;
  const iframe = createLaidOutPrintIframe();
  let cleaned = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    try {
      iframe.contentWindow?.removeEventListener('afterprint', cleanup);
    } catch {
      // Cross-origin or detached iframe
    }
    window.removeEventListener('afterprint', cleanup);
    if (iframe.parentNode) {
      iframe.parentNode.removeChild(iframe);
    }
    if (shouldRevoke) {
      try {
        URL.revokeObjectURL(blobUrl);
      } catch {
        // Ignore
      }
    }
  };

  timer = setTimeout(cleanup, timeoutMs);

  iframe.onload = () => {
    try {
      const win = iframe.contentWindow;
      if (!win) {
        cleanup();
        window.open(blobUrl, '_blank', 'noopener');
        return;
      }
      win.addEventListener('afterprint', cleanup, { once: true });
      window.addEventListener('afterprint', cleanup, { once: true });
      win.focus();
      win.print();
    } catch {
      cleanup();
      window.open(blobUrl, '_blank', 'noopener');
    }
  };

  iframe.src = blobUrl;
  document.body.appendChild(iframe);
}

function wrapPrintableDocument(title: string, bodyHtml: string): string {
  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    @page { margin: 16mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #141413;
      font-family: "IBM Plex Sans", system-ui, -apple-system, "Segoe UI", sans-serif;
      font-size: 11pt;
      line-height: 1.55;
    }
    h1, h2, h3 {
      font-family: "Newsreader", Georgia, serif;
      letter-spacing: -0.02em;
      margin: 0 0 8pt;
      color: #141413;
    }
    h1 { font-size: 20pt; border-bottom: 1.5px solid #141413; padding-bottom: 6pt; }
    h2 { font-size: 14pt; margin-top: 14pt; border-bottom: 1px solid #DCD9D0; padding-bottom: 3pt; }
    p { margin: 0 0 8pt; }
    code, pre, .mono {
      font-family: "IBM Plex Mono", ui-monospace, monospace;
      font-variant-numeric: tabular-nums;
    }
    pre {
      background: #F8F7F4;
      border: 1px solid #DCD9D0;
      padding: 10pt;
      white-space: pre-wrap;
      word-break: break-word;
      font-size: 9.5pt;
    }
    table {
      border-collapse: collapse;
      width: 100%;
      margin: 8pt 0 12pt;
      font-size: 9.5pt;
    }
    th, td {
      border: 1px solid #DCD9D0;
      padding: 5pt 7pt;
      text-align: left;
      vertical-align: top;
    }
    th {
      background: #F1EFEA;
      font-family: "IBM Plex Mono", monospace;
      font-size: 8.5pt;
      text-transform: uppercase;
    }
    img { max-width: 100%; height: auto; display: block; margin: 0 auto; }
    .meta-row {
      display: flex;
      flex-wrap: wrap;
      gap: 8pt;
      align-items: center;
      margin-bottom: 10pt;
      font-size: 9pt;
      color: #4A4A46;
    }
    .badge {
      display: inline-block;
      padding: 2pt 6pt;
      border: 1px solid #B8B4A8;
      border-radius: 2px;
      font-family: "IBM Plex Mono", monospace;
      font-size: 8pt;
      text-transform: uppercase;
    }
    .hl-amber { background: #FEF6E0; border-left: 3px solid #B45309; padding-left: 6pt; }
    .hl-blue { background: #EBF0F7; border-left: 3px solid #1B365D; padding-left: 6pt; }
    .hl-terracotta { background: #FDF0EC; border-left: 3px solid #B83A1B; padding-left: 6pt; }
    .checklist { list-style: none; padding: 0; margin: 6pt 0 12pt; }
    .checklist li {
      padding: 5pt 8pt;
      border-bottom: 1px solid #DCD9D0;
      display: flex;
      gap: 8pt;
      align-items: baseline;
    }
    .chk-box {
      font-family: "IBM Plex Mono", monospace;
      font-weight: 600;
      flex-shrink: 0;
    }
    .chk-done {
      text-decoration: line-through;
      color: #73726C;
    }
    .doc-list {
      list-style: none;
      padding: 0;
      margin: 6pt 0 12pt;
    }
    .doc-list li {
      padding: 4pt 0;
      border-bottom: 1px solid #ECE9E2;
      font-size: 9.5pt;
    }
  </style>
</head>
<body>
  ${bodyHtml}
</body>
</html>`;
}

export function printHtmlDocument(title: string, bodyHtml: string): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return;
  }

  const fullHtml = wrapPrintableDocument(title, bodyHtml);
  const iframe = createLaidOutPrintIframe();
  let cleaned = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const fallbackWindowPrint = () => {
    const win = window.open('', '_blank');
    if (win) {
      win.document.open();
      win.document.write(fullHtml);
      win.document.close();
      win.focus();
      win.print();
    }
  };

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    try {
      iframe.contentWindow?.removeEventListener('afterprint', cleanup);
    } catch {
      // Ignore
    }
    window.removeEventListener('afterprint', cleanup);
    if (iframe.parentNode) {
      iframe.parentNode.removeChild(iframe);
    }
  };

  timer = setTimeout(cleanup, PRINT_IFRAME_CLEANUP_MS);

  iframe.onload = () => {
    try {
      const win = iframe.contentWindow;
      if (!win) {
        cleanup();
        fallbackWindowPrint();
        return;
      }
      win.addEventListener('afterprint', cleanup, { once: true });
      window.addEventListener('afterprint', cleanup, { once: true });
      win.focus();
      win.print();
    } catch {
      cleanup();
      fallbackWindowPrint();
    }
  };

  iframe.srcdoc = fullHtml;
  document.body.appendChild(iframe);
}

const HIGHLIGHT_LABELS: Record<HighlightColor, string> = {
  none: '',
  amber: 'RESALTADO',
  blue: 'REFERENCIA',
  terracotta: 'PRIORITARIO',
};

export function buildExecutionSheetHtml(
  note: WorkspaceNote,
  folders: readonly NoteFolder[],
): string {
  const folderName =
    folders.find((f) => f.id === note.folderId)?.name ?? 'General';
  const dateLabel = formatLimaDateTime(note.updatedAt || note.createdAt);
  const noteBadge = HIGHLIGHT_LABELS[note.highlight];

  const headerHtml = `
    <div class="meta-row">
      <span class="badge">${escapeHtml(folderName)}</span>
      <span class="mono">${escapeHtml(dateLabel)}</span>
      ${noteBadge ? `<span class="badge hl-${note.highlight}">${escapeHtml(noteBadge)}</span>` : ''}
    </div>
    <h1>${escapeHtml(note.title || 'Hoja de Ejecución')}</h1>
  `;

  const docsHtml =
    note.linkedDocs.length > 0
      ? `
    <h2>Documentos Vinculados</h2>
    <ul class="doc-list">
      ${note.linkedDocs
        .map(
          (doc) =>
            `<li><strong>${escapeHtml(doc.name)}</strong> <span class="mono">(${escapeHtml(doc.path)})</span>${doc.label ? ` — ${escapeHtml(doc.label)}` : ''}</li>`,
        )
        .join('\n')}
    </ul>`
      : '';

  const itemsHtml =
    note.items.length > 0
      ? `
    <h2>Lista de Ejecución y Trámite</h2>
    <ul class="checklist">
      ${note.items
        .map((item) => {
          const hlClass =
            item.highlight !== 'none' ? ` hl-${item.highlight}` : '';
          const doneClass = item.completed ? ' chk-done' : '';
          const box = item.completed ? '[x]' : '[ ]';
          const stepDoc = item.linkedDocPath
            ? ` <span class="mono">[${escapeHtml(item.linkedDocPath)}]</span>`
            : '';
          return `<li class="${hlClass.trim()}"><span class="chk-box">${box}</span><span class="${doneClass.trim()}">${escapeHtml(item.text)}${stepDoc}</span></li>`;
        })
        .join('\n')}
    </ul>`
      : '';

  const bodyHtml = note.bodyMarkdown.trim()
    ? `
    <h2>Notas y Detalles</h2>
    <div>${renderMarkdownSafe(note.bodyMarkdown)}</div>`
    : '';

  return `${headerHtml}${docsHtml}${itemsHtml}${bodyHtml}`;
}
