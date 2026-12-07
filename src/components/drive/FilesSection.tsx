import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DriveApiError,
  createFolder,
  deleteResource,
  downloadRawBlob,
  getParentDrivePath,
  joinDrivePath,
  listDirectory,
  normalizeDrivePath,
  renameOrMove,
  uploadFile,
} from '../../lib/drive/client';
import { formatLimaDateTime, NOTES_DIR_PATH } from '../../lib/drive/notes';
import { shortFileTypeLabel } from '../../lib/drive/preview';
import type {
  DriveFileItem,
  DriveFolderItem,
  DriveResource,
  DriveSearchItem,
} from '../../lib/drive/types';
import { printDriveResource, type PreviewTarget } from './PreviewPane';

export interface FilesSectionProps {
  apiUrl: string;
  token: string;
  currentPath: string;
  onChangePath: (path: string) => void;
  refreshCounter: number;
  searchQuery: string;
  searchResults: DriveSearchItem[] | null;
  searching: boolean;
  onClearSearch: () => void;
  activePreviewPath?: string | null;
  onPreview: (target: PreviewTarget) => void;
  onAddToNote: (file: { path: string; name: string }) => void;
  onUnauthorized: () => void;
  onStatusMessage: (msg: string) => void;
  onErrorMessage: (msg: string) => void;
  onFilesMutated?: () => void;
}

interface UploadTaskItem {
  id: string;
  name: string;
  percent: number;
  status: 'uploading' | 'done' | 'error';
  error?: string;
}

interface DisplayEntry {
  kind: 'folder' | 'file';
  name: string;
  path: string;
  size: number;
  modified: string;
  mimeType: string;
  viewToken?: string;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function buildBreadcrumbs(path: string): Array<{ path: string; label: string }> {
  const norm = normalizeDrivePath(path);
  const crumbs: Array<{ path: string; label: string }> = [
    { path: '/', label: 'Raíz' },
  ];
  if (norm === '/') return crumbs;

  const parts = norm.split('/').filter(Boolean);
  let acc = '';
  for (const part of parts) {
    acc += `/${part}`;
    crumbs.push({ path: acc, label: part });
  }
  return crumbs;
}

function getTypeBadgeClass(badge: string): string {
  if (badge === 'CARPETA') {
    return 'bg-accent-soft text-accent border-course-m02-border';
  }
  if (badge === 'PDF') {
    return 'bg-alert-soft text-alert border-course-m01-border';
  }
  if (badge === 'DOCX' || badge === 'MD') {
    return 'bg-course-m02-bg text-course-m02 border-course-m02-border';
  }
  if (badge === 'CSV' || badge === 'TSV' || badge === 'XLSX') {
    return 'bg-ok-soft text-ok border-course-ci-border';
  }
  return 'bg-surface-subtle text-ink-secondary border-rule-strong';
}

export default function FilesSection({
  apiUrl,
  token,
  currentPath,
  onChangePath,
  refreshCounter,
  searchQuery,
  searchResults,
  searching,
  onClearSearch,
  activePreviewPath,
  onPreview,
  onAddToNote,
  onUnauthorized,
  onStatusMessage,
  onErrorMessage,
  onFilesMutated,
}: FilesSectionProps) {
  const [resource, setResource] = useState<DriveResource | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [showSystemNotesDir, setShowSystemNotesDir] = useState<boolean>(false);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [uploads, setUploads] = useState<UploadTaskItem[]>([]);

  const [newFolderOpen, setNewFolderOpen] = useState<boolean>(false);
  const [newFolderName, setNewFolderName] = useState<string>('');
  const [creatingFolder, setCreatingFolder] = useState<boolean>(false);

  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState<string>('');
  const [deletingPath, setDeletingPath] = useState<string | null>(null);
  const [printingPath, setPrintingPath] = useState<string | null>(null);
  const [downloadingPath, setDownloadingPath] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const normPath = useMemo(() => normalizeDrivePath(currentPath), [currentPath]);

  const loadFolder = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      try {
        const data = await listDirectory(apiUrl, token, normPath, { signal });
        setResource(data);
      } catch (err) {
        if (err instanceof DriveApiError) {
          if (err.code === 'ABORTED') return;
          if (err.status === 401) {
            onUnauthorized();
            return;
          }
          onErrorMessage(err.message);
        } else {
          onErrorMessage(
            err instanceof Error ? err.message : 'Error al listar la carpeta.',
          );
        }
      } finally {
        setLoading(false);
      }
    },
    [apiUrl, token, normPath, onUnauthorized, onErrorMessage],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadFolder(controller.signal);
    return () => controller.abort();
  }, [loadFolder, refreshCounter]);

  const breadcrumbs = useMemo(() => buildBreadcrumbs(normPath), [normPath]);

  const entries: DisplayEntry[] = useMemo(() => {
    const isSearchActive = searchQuery.trim().length > 0 && searchResults !== null;
    if (isSearchActive && searchResults) {
      return searchResults
        .filter((item) => {
          const itemPath = normalizeDrivePath(item.path);
          if (!showSystemNotesDir && (itemPath === NOTES_DIR_PATH || itemPath.startsWith(`${NOTES_DIR_PATH}/`))) {
            return false;
          }
          return true;
        })
        .map((item) => {
          const itemPath = normalizeDrivePath(item.path);
          const derivedName =
            item.name || itemPath.split('/').filter(Boolean).pop() || itemPath;
          const isDir = item.type === 'directory';
          return {
            kind: isDir ? 'folder' : 'file',
            name: derivedName,
            path: itemPath,
            size: item.size ?? 0,
            modified: item.modified ?? '',
            mimeType: item.type,
          };
        });
    }

    if (!resource) return [];

    const folders: DisplayEntry[] = (resource.folders ?? [])
      .filter((f: DriveFolderItem) => {
        const p = normalizeDrivePath(f.path ?? joinDrivePath(normPath, f.name));
        if (!showSystemNotesDir && p === NOTES_DIR_PATH) {
          return false;
        }
        return true;
      })
      .map((f: DriveFolderItem) => ({
        kind: 'folder',
        name: f.name,
        path: normalizeDrivePath(f.path ?? joinDrivePath(normPath, f.name)),
        size: f.size ?? 0,
        modified: f.modified ?? '',
        mimeType: 'directory',
      }));

    const files: DisplayEntry[] = (resource.files ?? []).map((f: DriveFileItem) => ({
      kind: 'file',
      name: f.name,
      path: normalizeDrivePath(f.path ?? joinDrivePath(normPath, f.name)),
      size: f.size ?? 0,
      modified: f.modified ?? '',
      mimeType: f.type,
      viewToken: f.viewToken,
    }));

    folders.sort((a, b) => a.name.localeCompare(b.name, 'es'));
    files.sort((a, b) => a.name.localeCompare(b.name, 'es'));
    return [...folders, ...files];
  }, [resource, normPath, showSystemNotesDir, searchQuery, searchResults]);

  const handleUploadFiles = async (fileList: FileList | File[] | null) => {
    if (!fileList || fileList.length === 0) return;
    const filesArr = Array.from(fileList);

    const newTasks: UploadTaskItem[] = filesArr.map((file, idx) => ({
      id: `${Date.now()}_${idx}_${file.name}`,
      name: file.name,
      percent: 0,
      status: 'uploading',
    }));

    setUploads((prev) => [...newTasks, ...prev].slice(0, 12));

    let successCount = 0;
    for (let i = 0; i < filesArr.length; i++) {
      const file = filesArr[i];
      const task = newTasks[i];
      const targetPath = joinDrivePath(normPath, file.name);

      try {
        await uploadFile(apiUrl, token, targetPath, file, (progress) => {
          setUploads((prev) =>
            prev.map((u) =>
              u.id === task.id ? { ...u, percent: progress.percent } : u,
            ),
          );
        });
        successCount += 1;
        setUploads((prev) =>
          prev.map((u) =>
            u.id === task.id ? { ...u, percent: 100, status: 'done' } : u,
          ),
        );
      } catch (err) {
        if (err instanceof DriveApiError && err.status === 401) {
          onUnauthorized();
          return;
        }
        const msg =
          err instanceof Error ? err.message : `Error al subir ${file.name}`;
        setUploads((prev) =>
          prev.map((u) =>
            u.id === task.id ? { ...u, status: 'error', error: msg } : u,
          ),
        );
        onErrorMessage(msg);
      }
    }

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }

    if (successCount > 0) {
      onStatusMessage(
        successCount === 1
          ? `Archivo "${filesArr[0].name}" subido correctamente.`
          : `${successCount} archivos subidos correctamente.`,
      );
      onFilesMutated?.();
      await loadFolder();
    }
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newFolderName.trim();
    if (!clean) return;
    setCreatingFolder(true);
    try {
      const target = joinDrivePath(normPath, clean);
      await createFolder(apiUrl, token, target);
      setNewFolderName('');
      setNewFolderOpen(false);
      onStatusMessage(`Carpeta "${clean}" creada.`);
      onFilesMutated?.();
      await loadFolder();
    } catch (err) {
      if (err instanceof DriveApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      onErrorMessage(
        err instanceof Error ? err.message : 'No se pudo crear la carpeta.',
      );
    } finally {
      setCreatingFolder(false);
    }
  };

  const handleDownload = async (entry: DisplayEntry) => {
    setDownloadingPath(entry.path);
    try {
      const blob = await downloadRawBlob(apiUrl, token, entry.path, false);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = entry.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      onStatusMessage(`Descarga iniciada: ${entry.name}`);
    } catch (err) {
      if (err instanceof DriveApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      onErrorMessage(
        err instanceof Error ? err.message : 'Error al descargar el archivo.',
      );
    } finally {
      setDownloadingPath(null);
    }
  };

  const handlePrint = async (entry: DisplayEntry) => {
    setPrintingPath(entry.path);
    try {
      await printDriveResource({
        apiUrl,
        token,
        path: entry.path,
        name: entry.name,
        mimeType: entry.mimeType,
      });
    } catch (err) {
      if (err instanceof DriveApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      onErrorMessage(
        err instanceof Error ? err.message : 'Error al preparar impresión.',
      );
    } finally {
      setPrintingPath(null);
    }
  };

  const handleCommitRename = async (entry: DisplayEntry) => {
    const clean = renameValue.trim();
    if (!clean || clean === entry.name) {
      setRenamingPath(null);
      return;
    }
    if (clean.includes('/') || clean.includes('\\')) {
      onErrorMessage('El nombre no puede contener barras "/" o "\\".');
      return;
    }
    try {
      const parent = getParentDrivePath(entry.path);
      const toPath = joinDrivePath(parent, clean);
      await renameOrMove(apiUrl, token, entry.path, toPath, 'rename');
      setRenamingPath(null);
      setRenameValue('');
      onStatusMessage(`Renombrado a "${clean}".`);
      onFilesMutated?.();
      await loadFolder();
    } catch (err) {
      if (err instanceof DriveApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      onErrorMessage(
        err instanceof Error ? err.message : 'No se pudo renombrar.',
      );
    }
  };

  const handleConfirmDelete = async (entry: DisplayEntry) => {
    try {
      await deleteResource(apiUrl, token, entry.path);
      setDeletingPath(null);
      onStatusMessage(`"${entry.name}" eliminado.`);
      onFilesMutated?.();
      await loadFolder();
    } catch (err) {
      if (err instanceof DriveApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      onErrorMessage(
        err instanceof Error ? err.message : 'No se pudo eliminar.',
      );
    }
  };

  const isSearchActive = searchQuery.trim().length > 0 && searchResults !== null;

  return (
    <section
      className="border border-rule-strong bg-surface rounded-sm flex flex-col"
      data-testid="drive-files-section"
      data-print-hide="true"
    >
      {/* Cabecera de sección */}
      <div className="border-b border-rule px-4 py-3 bg-surface-subtle flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.1em] text-ink-muted">
            Sección 01 · Repositorio en Vivo
          </p>
          <h2 className="font-editorial text-xl text-ink">
            Archivos y Carpetas
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 text-xs font-mono text-ink-secondary cursor-pointer select-none px-2 py-1 border border-rule bg-surface rounded-xs">
            <input
              type="checkbox"
              checked={showSystemNotesDir}
              onChange={(e) => setShowSystemNotesDir(e.target.checked)}
              className="accent-accent"
            />
            Mostrar /_notas
          </label>

          <button
            type="button"
            onClick={() => {
              setNewFolderOpen((v) => !v);
              setNewFolderName('');
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono uppercase tracking-wider border border-rule-strong bg-surface text-ink hover:bg-paper transition-colors rounded-xs cursor-pointer"
          >
            <svg
              className="w-3.5 h-3.5"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              aria-hidden="true"
            >
              <path d="M2 4.5h4.5l1.5 1.5H14v7H2v-8.5z" />
              <path d="M8 8v3M6.5 9.5h3" strokeLinecap="round" />
            </svg>
            Nueva Carpeta
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono uppercase tracking-wider bg-accent text-white hover:bg-accent-hover transition-colors rounded-xs cursor-pointer"
          >
            <svg
              className="w-3.5 h-3.5"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              aria-hidden="true"
            >
              <path d="M8 10V2.5m0 0L5 5.5m3-3l3 3M2.5 13h11" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Subir Archivos
          </button>

          <button
            type="button"
            onClick={() => void loadFolder()}
            title="Actualizar carpeta"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-mono uppercase tracking-wider border border-rule-strong bg-surface text-ink-secondary hover:text-ink rounded-xs cursor-pointer"
          >
            <svg
              className="w-3.5 h-3.5"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              aria-hidden="true"
            >
              <path d="M13.5 8a5.5 5.5 0 11-1.35-3.6M13.5 2.5v2.75h-2.75" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Actualizar
          </button>
        </div>
      </div>

      {/* Input oculto de selección múltiple */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        onChange={(e) => void handleUploadFiles(e.target.files)}
        className="hidden"
        data-testid="drive-file-input"
      />

      {/* Breadcrumbs o banner de búsqueda global */}
      <div className="border-b border-rule px-4 py-2.5 bg-paper flex flex-wrap items-center justify-between gap-2">
        {isSearchActive ? (
          <div className="flex flex-wrap items-center justify-between gap-2 w-full">
            <p className="font-mono text-xs text-ink">
              Búsqueda global: <span className="font-semibold">«{searchQuery}»</span>{' '}
              <span className="text-ink-muted tabular-nums">
                ({entries.length} {entries.length === 1 ? 'resultado' : 'resultados'})
              </span>
            </p>
            <button
              type="button"
              onClick={onClearSearch}
              className="px-2.5 py-1 text-xs font-mono uppercase tracking-wider border border-rule-strong bg-surface text-ink hover:bg-surface-subtle rounded-xs cursor-pointer"
            >
              Limpiar búsqueda
            </button>
          </div>
        ) : (
          <nav aria-label="Ruta de carpetas" className="flex flex-wrap items-center gap-1 text-xs font-mono">
            {breadcrumbs.map((crumb, idx) => {
              const isLast = idx === breadcrumbs.length - 1;
              return (
                <React.Fragment key={crumb.path}>
                  {idx > 0 && <span className="text-ink-muted">/</span>}
                  <button
                    type="button"
                    disabled={isLast}
                    onClick={() => onChangePath(crumb.path)}
                    className={`px-1.5 py-0.5 rounded-xs ${
                      isLast
                        ? 'text-ink font-semibold bg-surface border border-rule'
                        : 'text-accent hover:bg-accent-soft cursor-pointer'
                    }`}
                  >
                    {crumb.label}
                  </button>
                </React.Fragment>
              );
            })}
          </nav>
        )}

        <span className="font-mono text-[11px] text-ink-muted tabular-nums">
          {loading || searching ? 'Sincronizando...' : `${entries.length} elementos`}
        </span>
      </div>

      {/* Formulario inline de Nueva Carpeta */}
      {newFolderOpen && (
        <form
          onSubmit={handleCreateFolder}
          className="border-b border-rule px-4 py-3 bg-accent-soft/50 flex flex-wrap items-center gap-2"
        >
          <input
            type="text"
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            placeholder="Nombre de la nueva carpeta (ej. UNSAAC-2026)"
            autoFocus
            required
            className="flex-1 min-w-[200px] px-3 py-1.5 text-sm font-mono border border-rule-strong bg-surface text-ink rounded-xs focus:outline-none focus:border-accent"
          />
          <button
            type="submit"
            disabled={creatingFolder}
            className="px-3 py-1.5 text-xs font-mono uppercase tracking-wider bg-accent text-white hover:bg-accent-hover disabled:opacity-60 rounded-xs cursor-pointer"
          >
            {creatingFolder ? 'Creando...' : 'Crear Carpeta'}
          </button>
          <button
            type="button"
            onClick={() => setNewFolderOpen(false)}
            className="px-3 py-1.5 text-xs font-mono uppercase tracking-wider border border-rule-strong bg-surface text-ink-secondary rounded-xs cursor-pointer"
          >
            Cancelar
          </button>
        </form>
      )}

      {/* Zona Drag & Drop */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          setIsDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          if (e.dataTransfer.files?.length) {
            void handleUploadFiles(e.dataTransfer.files);
          }
        }}
        className={`mx-4 mt-3 mb-2 border border-dashed rounded-xs px-4 py-3 flex flex-wrap items-center justify-between gap-2 transition-colors ${
          isDragging
            ? 'border-accent bg-accent-soft'
            : 'border-rule-strong bg-paper'
        }`}
      >
        <p className="text-xs text-ink-secondary">
          Arrastra PDFs, DOCX, imágenes o notas Markdown aquí para subirlos a{' '}
          <span className="font-mono text-ink">{normPath}</span>.
        </p>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="font-mono text-xs uppercase tracking-wider text-accent hover:underline cursor-pointer"
        >
          Seleccionar desde PC
        </button>
      </div>

      {/* Barras de progreso de subida */}
      {uploads.length > 0 && (
        <div className="mx-4 mb-3 border border-rule bg-paper p-2.5 rounded-xs space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[11px] uppercase tracking-wider text-ink-muted">
              Cola de carga
            </span>
            <button
              type="button"
              onClick={() =>
                setUploads((prev) => prev.filter((u) => u.status === 'uploading'))
              }
              className="font-mono text-[11px] text-ink-muted hover:text-ink cursor-pointer"
            >
              Limpiar completados
            </button>
          </div>
          {uploads.map((task) => (
            <div key={task.id} className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-xs font-mono">
                <span className="truncate text-ink">{task.name}</span>
                <span
                  className={`tabular-nums shrink-0 ${
                    task.status === 'error'
                      ? 'text-alert'
                      : task.status === 'done'
                        ? 'text-ok'
                        : 'text-accent'
                  }`}
                >
                  {task.status === 'error'
                    ? 'Error'
                    : task.status === 'done'
                      ? '100%'
                      : `${task.percent}%`}
                </span>
              </div>
              <div className="h-1.5 w-full bg-surface-subtle border border-rule overflow-hidden rounded-xs">
                <div
                  className={`h-full transition-all ${
                    task.status === 'error'
                      ? 'bg-alert'
                      : task.status === 'done'
                        ? 'bg-ok'
                        : 'bg-accent'
                  }`}
                  style={{ width: `${task.percent}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Tabla Swiss-Grid de archivos */}
      <div className="overflow-x-auto">
        <table className="swiss-table text-sm">
          <thead>
            <tr>
              <th className="px-4 py-2.5 w-24">Tipo</th>
              <th className="px-4 py-2.5">Nombre</th>
              <th className="px-4 py-2.5 w-24 text-right">Tamaño</th>
              <th className="px-4 py-2.5 w-36 hidden md:table-cell">Modificado</th>
              <th className="px-4 py-2.5 text-right">Acciones</th>
            </tr>
          </thead>
          <tbody>
            {normPath !== '/' && !isSearchActive && (
              <tr>
                <td className="px-4 py-2.5">
                  <span className="inline-block font-mono text-[11px] uppercase px-1.5 py-0.5 border border-rule bg-surface-subtle text-ink-muted rounded-xs">
                    SUBIR
                  </span>
                </td>
                <td colSpan={4} className="px-4 py-2.5">
                  <button
                    type="button"
                    onClick={() => onChangePath(getParentDrivePath(normPath))}
                    className="font-mono text-xs text-accent hover:underline cursor-pointer"
                  >
                    .. (Volver a {getParentDrivePath(normPath)})
                  </button>
                </td>
              </tr>
            )}

            {entries.length === 0 && !loading && !searching && (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-xs font-mono text-ink-muted">
                  {isSearchActive
                    ? 'No se encontraron archivos que coincidan con la búsqueda.'
                    : 'Esta carpeta está vacía. Sube archivos o crea una subcarpeta.'}
                </td>
              </tr>
            )}

            {entries.map((entry) => {
              const badge = shortFileTypeLabel(
                entry.name,
                entry.kind === 'folder',
                entry.mimeType,
              );
              const isSelected = activePreviewPath === entry.path;
              const isRenaming = renamingPath === entry.path;
              const isDeleting = deletingPath === entry.path;

              return (
                <tr
                  key={entry.path}
                  className={isSelected ? 'bg-accent-soft/60' : undefined}
                >
                  <td className="px-4 py-2.5 whitespace-nowrap">
                    <span
                      className={`inline-block font-mono text-[11px] font-medium uppercase tracking-wider px-1.5 py-0.5 border rounded-xs ${getTypeBadgeClass(badge)}`}
                    >
                      {badge}
                    </span>
                  </td>

                  <td className="px-4 py-2.5 min-w-[180px]">
                    {isRenaming ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <input
                          type="text"
                          value={renameValue}
                          onChange={(e) => setRenameValue(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleCommitRename(entry);
                            } else if (e.key === 'Escape') {
                              setRenamingPath(null);
                            }
                          }}
                          autoFocus
                          className="px-2 py-1 text-xs font-mono border border-accent bg-surface text-ink rounded-xs min-w-[160px]"
                        />
                        <button
                          type="button"
                          onClick={() => void handleCommitRename(entry)}
                          className="px-2 py-1 text-[11px] font-mono uppercase bg-accent text-white rounded-xs cursor-pointer"
                        >
                          Guardar
                        </button>
                        <button
                          type="button"
                          onClick={() => setRenamingPath(null)}
                          className="px-2 py-1 text-[11px] font-mono uppercase border border-rule-strong bg-surface text-ink-secondary rounded-xs cursor-pointer"
                        >
                          Cancelar
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            if (entry.kind === 'folder') {
                              if (isSearchActive) onClearSearch();
                              onChangePath(entry.path);
                            } else {
                              onPreview({
                                path: entry.path,
                                name: entry.name,
                                mimeType: entry.mimeType,
                                size: entry.size,
                                viewToken: entry.viewToken,
                              });
                            }
                          }}
                          className={`text-left font-medium hover:text-accent transition-colors cursor-pointer break-words ${
                            entry.kind === 'folder' ? 'text-accent' : 'text-ink'
                          }`}
                        >
                          {entry.name}
                        </button>
                        {isSearchActive && (
                          <p className="font-mono text-[11px] text-ink-muted truncate">
                            {entry.path}
                          </p>
                        )}
                      </div>
                    )}
                  </td>

                  <td className="px-4 py-2.5 text-right font-mono text-xs text-ink-secondary tabular-nums whitespace-nowrap">
                    {entry.kind === 'folder' ? '—' : formatBytes(entry.size)}
                  </td>

                  <td className="px-4 py-2.5 font-mono text-xs text-ink-muted tabular-nums whitespace-nowrap hidden md:table-cell">
                    {entry.modified ? formatLimaDateTime(entry.modified) : '—'}
                  </td>

                  <td className="px-4 py-2.5 text-right whitespace-nowrap">
                    {isDeleting ? (
                      <div className="inline-flex items-center gap-1.5">
                        <span className="font-mono text-[11px] text-alert">
                          ¿Eliminar?
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleConfirmDelete(entry)}
                          className="px-2 py-1 text-[11px] font-mono uppercase bg-alert text-white rounded-xs cursor-pointer"
                        >
                          Confirmar
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeletingPath(null)}
                          className="px-2 py-1 text-[11px] font-mono uppercase border border-rule-strong bg-surface text-ink-secondary rounded-xs cursor-pointer"
                        >
                          Cancelar
                        </button>
                      </div>
                    ) : (
                      <div className="inline-flex flex-wrap items-center justify-end gap-1">
                        {entry.kind === 'folder' ? (
                          <button
                            type="button"
                            onClick={() => {
                              if (isSearchActive) onClearSearch();
                              onChangePath(entry.path);
                            }}
                            className="px-2 py-1 text-[11px] font-mono uppercase tracking-wider border border-rule-strong bg-surface text-accent hover:bg-accent-soft rounded-xs cursor-pointer"
                          >
                            Abrir
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                onPreview({
                                  path: entry.path,
                                  name: entry.name,
                                  mimeType: entry.mimeType,
                                  size: entry.size,
                                  viewToken: entry.viewToken,
                                })
                              }
                              className="px-2 py-1 text-[11px] font-mono uppercase tracking-wider border border-accent bg-accent-soft text-accent hover:bg-accent hover:text-white transition-colors rounded-xs cursor-pointer"
                            >
                              Vista previa
                            </button>
                            <button
                              type="button"
                              disabled={printingPath === entry.path}
                              onClick={() => void handlePrint(entry)}
                              className="px-2 py-1 text-[11px] font-mono uppercase tracking-wider border border-rule-strong bg-surface text-ink hover:bg-paper transition-colors rounded-xs cursor-pointer disabled:opacity-50"
                            >
                              {printingPath === entry.path ? '...' : 'Imprimir'}
                            </button>
                            <button
                              type="button"
                              disabled={downloadingPath === entry.path}
                              onClick={() => void handleDownload(entry)}
                              className="px-2 py-1 text-[11px] font-mono uppercase tracking-wider border border-rule-strong bg-surface text-ink-secondary hover:text-ink hover:bg-paper transition-colors rounded-xs cursor-pointer disabled:opacity-50"
                            >
                              {downloadingPath === entry.path ? '...' : 'Descargar'}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onAddToNote({ path: entry.path, name: entry.name })
                              }
                              className="px-2 py-1 text-[11px] font-mono uppercase tracking-wider border border-course-ci-border bg-ok-soft text-ok hover:bg-ok hover:text-white transition-colors rounded-xs cursor-pointer"
                            >
                              + Nota
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setDeletingPath(null);
                            setRenamingPath(entry.path);
                            setRenameValue(entry.name);
                          }}
                          className="px-2 py-1 text-[11px] font-mono uppercase tracking-wider border border-rule bg-surface text-ink-muted hover:text-ink rounded-xs cursor-pointer"
                        >
                          Renombrar
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRenamingPath(null);
                            setDeletingPath(entry.path);
                          }}
                          className="px-2 py-1 text-[11px] font-mono uppercase tracking-wider border border-rule bg-surface text-alert hover:bg-alert-soft rounded-xs cursor-pointer"
                        >
                          Eliminar
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
