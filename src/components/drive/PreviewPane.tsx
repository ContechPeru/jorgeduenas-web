import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DriveApiError,
  buildDirectAuthUrl,
  downloadArrayBuffer,
  downloadRawBlob,
  downloadText,
} from '../../lib/drive/client';
import {
  classifyPreviewKind,
  escapeHtml,
  getFileExtension,
  parseCsvRows,
  printHtmlDocument,
  printPdfBlob,
  renderDocxSafe,
  renderMarkdownSafe,
  shortFileTypeLabel,
} from '../../lib/drive/preview';
import type { PreviewKind } from '../../lib/drive/types';

export interface PreviewTarget {
  path: string;
  name: string;
  mimeType?: string;
  size?: number;
  viewToken?: string;
}

export interface PreviewPaneProps {
  target: PreviewTarget | null;
  apiUrl: string;
  token: string;
  isDesktop: boolean;
  onClose: () => void;
  onUnauthorized?: () => void;
  onStatusMessage?: (message: string) => void;
}

function formatSize(bytes?: number): string {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export async function printDriveResource(params: {
  apiUrl: string;
  token: string;
  path: string;
  name: string;
  mimeType?: string;
}): Promise<void> {
  const { apiUrl, token, path, name, mimeType } = params;
  const kind = classifyPreviewKind(name, mimeType);

  if (kind === 'pdf') {
    const rawBlob = await downloadRawBlob(apiUrl, token, path, true);
    const pdfBlob =
      rawBlob.type === 'application/pdf'
        ? rawBlob
        : new Blob([rawBlob], { type: 'application/pdf' });
    const blobUrl = URL.createObjectURL(pdfBlob);
    printPdfBlob(blobUrl, { revokeBlob: true });
    return;
  }

  if (kind === 'image') {
    const blob = await downloadRawBlob(apiUrl, token, path, true);
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ''));
      reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
      reader.readAsDataURL(blob);
    });
    printHtmlDocument(
      name,
      `<h1>${escapeHtml(name)}</h1><img src="${escapeHtml(dataUrl)}" alt="${escapeHtml(name)}" />`,
    );
    return;
  }

  if (kind === 'markdown') {
    const text = await downloadText(apiUrl, token, path);
    printHtmlDocument(name, renderMarkdownSafe(text));
    return;
  }

  if (kind === 'docx') {
    const buf = await downloadArrayBuffer(apiUrl, token, path);
    const { html } = await renderDocxSafe(buf);
    printHtmlDocument(name, html);
    return;
  }

  if (kind === 'csv') {
    const text = await downloadText(apiUrl, token, path);
    const ext = getFileExtension(name);
    const rows = parseCsvRows(text, ext === 'tsv' ? '\t' : ',');
    const [head, ...body] = rows;
    const headHtml = head
      ? `<thead><tr>${head.map((c) => `<th>${escapeHtml(c)}</th>`).join('')}</tr></thead>`
      : '';
    const bodyHtml = `<tbody>${body
      .map(
        (r) =>
          `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`,
      )
      .join('')}</tbody>`;
    printHtmlDocument(
      name,
      `<h1>${escapeHtml(name)}</h1><table>${headHtml}${bodyHtml}</table>`,
    );
    return;
  }

  if (kind === 'text') {
    const text = await downloadText(apiUrl, token, path);
    printHtmlDocument(
      name,
      `<h1>${escapeHtml(name)}</h1><pre>${escapeHtml(text)}</pre>`,
    );
    return;
  }

  const directUrl = buildDirectAuthUrl(apiUrl, path, token, {
    endpoint: 'download',
    inline: true,
  });
  window.open(directUrl, '_blank', 'noopener,noreferrer');
}

export default function PreviewPane({
  target,
  apiUrl,
  token,
  isDesktop,
  onClose,
  onUnauthorized,
  onStatusMessage,
}: PreviewPaneProps) {
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [htmlContent, setHtmlContent] = useState<string | null>(null);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [csvRows, setCsvRows] = useState<string[][] | null>(null);
  const [docxNotices, setDocxNotices] = useState<string[]>([]);

  const activeBlobRef = useRef<string | null>(null);

  const revokeCurrentBlob = useCallback(() => {
    if (activeBlobRef.current) {
      try {
        URL.revokeObjectURL(activeBlobRef.current);
      } catch {
        // Ignore
      }
      activeBlobRef.current = null;
    }
    setBlobUrl(null);
  }, []);

  const kind: PreviewKind = useMemo(
    () => (target ? classifyPreviewKind(target.name, target.mimeType) : 'unsupported'),
    [target],
  );

  useEffect(() => {
    if (!target) {
      revokeCurrentBlob();
      setHtmlContent(null);
      setTextContent(null);
      setCsvRows(null);
      setDocxNotices([]);
      setErrorMsg(null);
      return;
    }

    const controller = new AbortController();
    let cancelled = false;

    revokeCurrentBlob();
    setHtmlContent(null);
    setTextContent(null);
    setCsvRows(null);
    setDocxNotices([]);
    setErrorMsg(null);

    if (kind === 'unsupported') {
      setLoading(false);
      return () => {
        controller.abort();
      };
    }

    setLoading(true);

    (async () => {
      try {
        if (kind === 'pdf') {
          if (!isDesktop) {
            // DESIGN.md §4.3: never render embedded PDF iframe on mobile (<1024px)
            setLoading(false);
            return;
          }
          const rawBlob = await downloadRawBlob(apiUrl, token, target.path, true, {
            signal: controller.signal,
          });
          if (cancelled) return;
          const pdfBlob =
            rawBlob.type === 'application/pdf'
              ? rawBlob
              : new Blob([rawBlob], { type: 'application/pdf' });
          const nextUrl = URL.createObjectURL(pdfBlob);
          activeBlobRef.current = nextUrl;
          setBlobUrl(nextUrl);
        } else if (kind === 'image') {
          const blob = await downloadRawBlob(apiUrl, token, target.path, true, {
            signal: controller.signal,
          });
          if (cancelled) return;
          const nextUrl = URL.createObjectURL(blob);
          activeBlobRef.current = nextUrl;
          setBlobUrl(nextUrl);
        } else if (kind === 'markdown') {
          const text = await downloadText(apiUrl, token, target.path, {
            signal: controller.signal,
          });
          if (cancelled) return;
          setTextContent(text);
          setHtmlContent(renderMarkdownSafe(text));
        } else if (kind === 'docx') {
          const buf = await downloadArrayBuffer(apiUrl, token, target.path, {
            signal: controller.signal,
          });
          if (cancelled) return;
          const res = await renderDocxSafe(buf);
          if (cancelled) return;
          setHtmlContent(res.html);
          setDocxNotices(
            res.messages
              .filter((m) => m.type === 'warning')
              .slice(0, 4)
              .map((m) => m.message),
          );
        } else if (kind === 'csv') {
          const text = await downloadText(apiUrl, token, target.path, {
            signal: controller.signal,
          });
          if (cancelled) return;
          setTextContent(text);
          const ext = getFileExtension(target.name);
          setCsvRows(parseCsvRows(text, ext === 'tsv' ? '\t' : ','));
        } else if (kind === 'text') {
          const text = await downloadText(apiUrl, token, target.path, {
            signal: controller.signal,
          });
          if (cancelled) return;
          setTextContent(text);
        }
      } catch (err) {
        if (cancelled) return;
        if (err instanceof DriveApiError) {
          if (err.code === 'ABORTED') return;
          if (err.status === 401) {
            onUnauthorized?.();
            return;
          }
          setErrorMsg(err.message);
        } else {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : 'No se pudo cargar la vista previa.',
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
      revokeCurrentBlob();
    };
  }, [target, kind, apiUrl, token, isDesktop, revokeCurrentBlob, onUnauthorized]);

  useEffect(() => {
    if (!target) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [target, onClose]);

  if (!target) return null;

  const badgeLabel = shortFileTypeLabel(target.name, false, target.mimeType);
  const directOpenUrl = buildDirectAuthUrl(apiUrl, target.path, token, {
    endpoint: 'download',
    inline: true,
  });

  const handleDownload = async () => {
    try {
      const blob = await downloadRawBlob(apiUrl, token, target.path, false);
      const dlUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = dlUrl;
      a.download = target.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(dlUrl), 1500);
      onStatusMessage?.(`Descarga iniciada: ${target.name}`);
    } catch (err) {
      if (err instanceof DriveApiError && err.status === 401) {
        onUnauthorized?.();
        return;
      }
      setErrorMsg(
        err instanceof Error ? err.message : 'Error al descargar el archivo.',
      );
    }
  };

  const handlePrint = async () => {
    try {
      if (kind === 'pdf' && blobUrl) {
        printPdfBlob(blobUrl, { revokeBlob: false });
        return;
      }
      if ((kind === 'markdown' || kind === 'docx') && htmlContent !== null) {
        printHtmlDocument(target.name, htmlContent);
        return;
      }
      if (kind === 'text' && textContent !== null) {
        printHtmlDocument(
          target.name,
          `<h1>${escapeHtml(target.name)}</h1><pre>${escapeHtml(textContent)}</pre>`,
        );
        return;
      }
      if (kind === 'csv' && csvRows !== null) {
        const [head, ...body] = csvRows;
        const headHtml = head
          ? `<thead><tr>${head.map((c) => `<th>${escapeHtml(c)}</th>`).join('')}</tr></thead>`
          : '';
        const bodyHtml = `<tbody>${body
          .map(
            (r) =>
              `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`,
          )
          .join('')}</tbody>`;
        printHtmlDocument(
          target.name,
          `<h1>${escapeHtml(target.name)}</h1><table>${headHtml}${bodyHtml}</table>`,
        );
        return;
      }
      await printDriveResource({
        apiUrl,
        token,
        path: target.path,
        name: target.name,
        mimeType: target.mimeType,
      });
    } catch (err) {
      if (err instanceof DriveApiError && err.status === 401) {
        onUnauthorized?.();
        return;
      }
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo imprimir el archivo.',
      );
    }
  };

  const handleCopyText = async () => {
    if (!textContent) return;
    try {
      await navigator.clipboard.writeText(textContent);
      onStatusMessage?.(`Contenido de ${target.name} copiado.`);
    } catch {
      setErrorMsg('No se pudo copiar al portapapeles.');
    }
  };

  const lineCount = textContent ? textContent.split(/\r\n?|\n/).length : 0;

  const panelContent = (
    <div
      className={`flex flex-col bg-surface border border-rule-strong rounded-sm ${
        isDesktop
          ? 'h-[calc(100vh-10rem)] min-h-[540px] sticky top-20'
          : 'w-full max-w-2xl max-h-[90dvh]'
      }`}
      data-testid="drive-preview-pane"
      data-print-hide="true"
    >
      {/* Cabecera del visor */}
      <div className="border-b border-rule px-4 py-3 flex flex-col gap-2.5 bg-surface-subtle shrink-0">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-mono text-[11px] font-semibold uppercase tracking-wider px-1.5 py-0.5 border border-rule-strong bg-surface text-accent rounded-xs">
                {badgeLabel}
              </span>
              {target.size !== undefined && (
                <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                  {formatSize(target.size)}
                </span>
              )}
              {lineCount > 0 && (
                <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                  {lineCount} líneas
                </span>
              )}
            </div>
            <h3 className="font-editorial text-lg text-ink truncate mt-1" title={target.name}>
              {target.name}
            </h3>
            <p className="font-mono text-[11px] text-ink-muted truncate" title={target.path}>
              {target.path}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar vista previa"
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-mono uppercase tracking-wider border border-rule-strong bg-surface text-ink-secondary hover:text-ink hover:bg-paper rounded-xs cursor-pointer shrink-0"
          >
            <svg
              className="w-3.5 h-3.5"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              aria-hidden="true"
            >
              <path d="M4 4l8 8M12 4l-8 8" strokeLinecap="round" />
            </svg>
            Cerrar
          </button>
        </div>

        {/* Acciones rápidas */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-mono uppercase tracking-wider bg-accent text-white hover:bg-accent-hover transition-colors rounded-xs cursor-pointer"
          >
            <svg
              className="w-3.5 h-3.5"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              aria-hidden="true"
            >
              <path d="M4 6V2h8v4M4 11H2.5A1.5 1.5 0 011 9.5v-2A1.5 1.5 0 012.5 6h11A1.5 1.5 0 0115 7.5v2a1.5 1.5 0 01-1.5 1.5H12" />
              <rect x="4" y="9" width="8" height="5" />
            </svg>
            Imprimir
          </button>

          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-mono uppercase tracking-wider border border-rule-strong bg-surface text-ink hover:bg-paper transition-colors rounded-xs cursor-pointer"
          >
            <svg
              className="w-3.5 h-3.5"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              aria-hidden="true"
            >
              <path d="M8 2v8m0 0l-3-3m3 3l3-3M2.5 13h11" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Descargar
          </button>

          <a
            href={directOpenUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-mono uppercase tracking-wider border border-rule-strong bg-surface text-ink-secondary hover:text-ink hover:bg-paper transition-colors rounded-xs"
          >
            <svg
              className="w-3.5 h-3.5"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              aria-hidden="true"
            >
              <path d="M6 3H3v10h10v-3M9 2h5v5M14 2L7 9" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Abrir en nueva pestaña
          </a>

          {textContent !== null && (
            <button
              type="button"
              onClick={handleCopyText}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-mono uppercase tracking-wider border border-rule bg-surface text-ink-secondary hover:text-ink rounded-xs cursor-pointer"
            >
              Copiar texto
            </button>
          )}
        </div>
      </div>

      {/* Cuerpo del visor */}
      <div className="flex-1 overflow-auto p-4 bg-paper">
        {loading && (
          <div className="border border-rule bg-surface p-6 text-center rounded-xs">
            <p className="font-mono text-xs uppercase tracking-wider text-ink-secondary">
              Cargando documento...
            </p>
          </div>
        )}

        {!loading && errorMsg && (
          <div className="border border-alert bg-alert-soft px-4 py-3 rounded-xs space-y-2">
            <p className="font-mono text-xs text-alert">{errorMsg}</p>
            <a
              href={directOpenUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-block font-mono text-xs uppercase tracking-wider text-accent underline"
            >
              Abrir directamente en nueva pestaña
            </a>
          </div>
        )}

        {!loading && !errorMsg && kind === 'pdf' && (
          isDesktop ? (
            blobUrl ? (
              <iframe
                src={blobUrl}
                title={`Vista previa PDF: ${target.name}`}
                className="w-full h-full min-h-[440px] border border-rule bg-surface rounded-xs"
              />
            ) : (
              <p className="font-mono text-xs text-ink-muted">Preparando PDF...</p>
            )
          ) : (
            <div className="border border-rule-strong bg-surface p-5 rounded-xs space-y-3">
              <p className="text-sm text-ink-secondary">
                En dispositivos móviles los PDF se abren en el visor nativo del sistema para asegurar desplazamiento fluido e impresión limpia.
              </p>
              <div className="flex flex-wrap gap-2">
                <a
                  href={directOpenUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center px-3.5 py-2 text-xs font-mono uppercase tracking-wider bg-accent text-white rounded-xs"
                >
                  Abrir PDF
                </a>
                <button
                  type="button"
                  onClick={handleDownload}
                  className="inline-flex items-center px-3.5 py-2 text-xs font-mono uppercase tracking-wider border border-rule-strong bg-paper text-ink rounded-xs cursor-pointer"
                >
                  Descargar
                </button>
              </div>
            </div>
          )
        )}

        {!loading && !errorMsg && kind === 'image' && blobUrl && (
          <div className="border border-rule bg-surface p-3 rounded-xs flex items-center justify-center">
            <img
              src={blobUrl}
              alt={target.name}
              className="max-w-full max-h-[70vh] object-contain"
            />
          </div>
        )}

        {!loading && !errorMsg && (kind === 'markdown' || kind === 'docx') && htmlContent !== null && (
          <div className="border border-rule bg-surface p-5 rounded-xs space-y-3">
            {docxNotices.length > 0 && (
              <p className="font-mono text-[11px] text-ink-muted border-b border-rule pb-2">
                Conversión DOCX completada ({docxNotices.length} aviso(s) de formato).
              </p>
            )}
            <div
              className="editorial-prose"
              dangerouslySetInnerHTML={{ __html: htmlContent }}
            />
          </div>
        )}

        {!loading && !errorMsg && kind === 'csv' && csvRows !== null && (
          <div className="border border-rule bg-surface rounded-xs overflow-x-auto">
            {csvRows.length === 0 ? (
              <p className="p-4 font-mono text-xs text-ink-muted">Archivo tabular vacío.</p>
            ) : (
              <table className="swiss-table text-xs">
                <thead>
                  <tr>
                    {csvRows[0].map((cell, idx) => (
                      <th key={idx} className="px-3 py-2 whitespace-nowrap">
                        {cell || `Col ${idx + 1}`}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {csvRows.slice(1, 500).map((row, rIdx) => (
                    <tr key={rIdx}>
                      {csvRows[0].map((_, cIdx) => (
                        <td key={cIdx} className="px-3 py-1.5 text-ink tabular-nums">
                          {row[cIdx] ?? ''}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {csvRows.length > 501 && (
              <p className="px-3 py-2 font-mono text-[11px] text-ink-muted border-t border-rule bg-surface-subtle">
                Mostrando las primeras 500 filas de {csvRows.length - 1}. Descarga o imprime para ver todo.
              </p>
            )}
          </div>
        )}

        {!loading && !errorMsg && kind === 'text' && textContent !== null && (
          <div className="border border-rule bg-surface rounded-xs p-4 overflow-x-auto">
            <pre className="font-mono text-xs leading-relaxed text-ink whitespace-pre-wrap break-words m-0">
              {textContent}
            </pre>
          </div>
        )}

        {!loading && !errorMsg && kind === 'unsupported' && (
          <div className="border border-rule-strong bg-surface p-5 rounded-xs space-y-3">
            <p className="text-sm text-ink-secondary">
              Este formato ({badgeLabel}) no tiene previsualización en línea en el navegador. Puedes descargarlo o abrirlo directamente en FileBrowser Quantum.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleDownload}
                className="px-3.5 py-2 text-xs font-mono uppercase tracking-wider bg-accent text-white rounded-xs cursor-pointer"
              >
                Descargar archivo
              </button>
              <a
                href={directOpenUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3.5 py-2 text-xs font-mono uppercase tracking-wider border border-rule-strong bg-paper text-ink rounded-xs"
              >
                Abrir en FileBrowser Quantum
              </a>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  if (isDesktop) {
    return panelContent;
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-ink/45 p-3 flex items-center justify-center"
      role="dialog"
      aria-modal="true"
      aria-label={`Vista previa de ${target.name}`}
      data-print-hide="true"
    >
      {panelContent}
    </div>
  );
}
