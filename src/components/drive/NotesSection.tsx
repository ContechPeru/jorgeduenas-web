import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  DriveApiError,
  downloadText,
  getParentDrivePath,
  joinDrivePath,
  listDirectory,
  normalizeDrivePath,
} from '../../lib/drive/client';
import {
  HIGHLIGHT_CYCLE,
  addChecklistItem,
  attachLinkedDoc,
  createFolderInWorkspace,
  createId,
  createNote,
  cycleChecklistHighlight,
  deleteFolderInWorkspace,
  deleteNote,
  formatLimaDateTime,
  formatLimaTime,
  groupNotesByDate,
  parseAiNoteInput,
  removeChecklistItem,
  removeLinkedDoc,
  renameFolderInWorkspace,
  reorderChecklistItem,
  setNoteHighlight,
  toggleChecklistItem,
  updateChecklistItem,
  updateNote,
} from '../../lib/drive/notes';
import {
  buildExecutionSheetHtml,
  printHtmlDocument,
  renderMarkdownSafe,
  shortFileTypeLabel,
} from '../../lib/drive/preview';
import type {
  DriveResource,
  HighlightColor,
  NotesSyncStatus,
  NotesWorkspaceV1,
  WorkspaceNote,
} from '../../lib/drive/types';
import { printDriveResource, type PreviewTarget } from './PreviewPane';

export interface NotesSectionProps {
  workspace: NotesWorkspaceV1;
  onUpdateWorkspace: (next: NotesWorkspaceV1) => void;
  activeNoteId: string | null;
  onSelectNoteId: (noteId: string | null) => void;
  syncStatus: NotesSyncStatus;
  syncError: string | null;
  apiUrl: string;
  token: string;
  activePreviewPath?: string | null;
  onPreview: (target: PreviewTarget) => void;
  onUnauthorized: () => void;
  onStatusMessage: (msg: string) => void;
  onErrorMessage: (msg: string) => void;
}

const HIGHLIGHT_META: Record<
  HighlightColor,
  { label: string; rowClass: string; chipClass: string; dotClass: string }
> = {
  none: {
    label: 'Normal',
    rowClass: 'bg-surface border-l-2 border-l-transparent',
    chipClass: 'border-rule-strong bg-surface text-ink-muted hover:text-ink',
    dotClass: 'bg-rule-strong',
  },
  amber: {
    label: 'Ámbar',
    rowClass: 'bg-[#FEF6E0] border-l-4 border-l-[#B45309]',
    chipClass: 'border-[#D97706] bg-[#FEF6E0] text-[#92400E]',
    dotClass: 'bg-[#B45309]',
  },
  blue: {
    label: 'Azul',
    rowClass: 'bg-accent-soft border-l-4 border-l-accent',
    chipClass: 'border-course-m02-border bg-accent-soft text-accent',
    dotClass: 'bg-accent',
  },
  terracotta: {
    label: 'Terracota',
    rowClass: 'bg-alert-soft border-l-4 border-l-alert',
    chipClass: 'border-course-m01-border bg-alert-soft text-alert',
    dotClass: 'bg-alert',
  },
};

function DrivePickerModal({
  open,
  title,
  apiUrl,
  token,
  filterExtensions,
  onSelect,
  onClose,
  onUnauthorized,
}: {
  open: boolean;
  title: string;
  apiUrl: string;
  token: string;
  filterExtensions?: string[];
  onSelect: (file: { path: string; name: string; mimeType?: string }) => void;
  onClose: () => void;
  onUnauthorized: () => void;
}) {
  const [browsePath, setBrowsePath] = useState<string>('/');
  const [listing, setListing] = useState<DriveResource | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const fetchPath = useCallback(
    async (path: string) => {
      setLoading(true);
      setErrMsg(null);
      try {
        const res = await listDirectory(apiUrl, token, path);
        setListing(res);
      } catch (err) {
        if (err instanceof DriveApiError && err.status === 401) {
          onUnauthorized();
          return;
        }
        setErrMsg(
          err instanceof Error ? err.message : 'No se pudo leer la carpeta.',
        );
      } finally {
        setLoading(false);
      }
    },
    [apiUrl, token, onUnauthorized],
  );

  useEffect(() => {
    if (open) {
      void fetchPath(browsePath);
    }
  }, [open, browsePath, fetchPath]);

  if (!open) return null;

  const folders = (listing?.folders ?? []).filter((f) => f.name !== '_notas');
  const files = (listing?.files ?? []).filter((f) => {
    if (!filterExtensions || filterExtensions.length === 0) return true;
    const lower = f.name.toLowerCase();
    return filterExtensions.some((ext) => lower.endsWith(ext));
  });

  return (
    <div
      className="fixed inset-0 z-50 bg-ink/45 p-4 flex items-center justify-center"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-print-hide="true"
    >
      <div className="w-full max-w-lg bg-surface border border-rule-strong rounded-sm flex flex-col max-h-[80dvh]">
        <div className="border-b border-rule px-4 py-3 bg-surface-subtle flex items-center justify-between gap-2">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-wider text-ink-muted">
              FileBrowser Quantum
            </p>
            <h3 className="font-editorial text-lg text-ink">{title}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-2.5 py-1 text-xs font-mono uppercase border border-rule-strong bg-surface text-ink-secondary rounded-xs cursor-pointer"
          >
            Cerrar
          </button>
        </div>

        <div className="border-b border-rule px-4 py-2 bg-paper flex items-center justify-between gap-2 text-xs font-mono">
          <span className="truncate text-ink">Ruta: {browsePath}</span>
          {browsePath !== '/' && (
            <button
              type="button"
              onClick={() => setBrowsePath(getParentDrivePath(browsePath))}
              className="text-accent hover:underline shrink-0 cursor-pointer"
            >
              .. Subir
            </button>
          )}
        </div>

        <div className="flex-1 overflow-auto p-3 space-y-1.5">
          {loading && (
            <p className="font-mono text-xs text-ink-muted p-3">Cargando...</p>
          )}
          {errMsg && (
            <p className="font-mono text-xs text-alert p-3 border border-alert bg-alert-soft rounded-xs">
              {errMsg}
            </p>
          )}
          {!loading && !errMsg && folders.length === 0 && files.length === 0 && (
            <p className="font-mono text-xs text-ink-muted p-3">
              No hay elementos disponibles en esta carpeta.
            </p>
          )}

          {folders.map((folder) => {
            const p = normalizeDrivePath(
              folder.path ?? joinDrivePath(browsePath, folder.name),
            );
            return (
              <button
                key={p}
                type="button"
                onClick={() => setBrowsePath(p)}
                className="w-full text-left px-3 py-2 border border-rule bg-paper hover:bg-surface-subtle rounded-xs flex items-center justify-between gap-2 cursor-pointer"
              >
                <span className="text-sm font-medium text-accent truncate">
                  {folder.name}
                </span>
                <span className="font-mono text-[11px] uppercase px-1.5 py-0.5 border border-course-m02-border bg-accent-soft text-accent rounded-xs">
                  CARPETA
                </span>
              </button>
            );
          })}

          {files.map((file) => {
            const p = normalizeDrivePath(
              file.path ?? joinDrivePath(browsePath, file.name),
            );
            const badge = shortFileTypeLabel(file.name, false, file.type);
            return (
              <button
                key={p}
                type="button"
                onClick={() =>
                  onSelect({ path: p, name: file.name, mimeType: file.type })
                }
                className="w-full text-left px-3 py-2 border border-rule bg-surface hover:bg-accent-soft/60 rounded-xs flex items-center justify-between gap-2 cursor-pointer"
              >
                <span className="text-sm text-ink truncate">{file.name}</span>
                <span className="font-mono text-[11px] uppercase px-1.5 py-0.5 border border-rule-strong bg-surface-subtle text-ink-secondary rounded-xs shrink-0">
                  {badge}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export default function NotesSection({
  workspace,
  onUpdateWorkspace,
  activeNoteId,
  onSelectNoteId,
  syncStatus,
  syncError,
  apiUrl,
  token,
  activePreviewPath,
  onPreview,
  onUnauthorized,
  onStatusMessage,
  onErrorMessage,
}: NotesSectionProps) {
  const [selectedFolderId, setSelectedFolderId] = useState<string>('all');
  const [newFolderOpen, setNewFolderOpen] = useState<boolean>(false);
  const [newFolderName, setNewFolderName] = useState<string>('');
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renameFolderValue, setRenameFolderValue] = useState<string>('');
  const [deletingFolderId, setDeletingFolderId] = useState<string | null>(null);

  const [newStepText, setNewStepText] = useState<string>('');
  const [editingStepId, setEditingStepId] = useState<string | null>(null);
  const [editingStepText, setEditingStepText] = useState<string>('');
  const [bodyMode, setBodyMode] = useState<'edit' | 'preview'>('edit');
  const [confirmDeleteNoteId, setConfirmDeleteNoteId] = useState<string | null>(
    null,
  );

  // Import AI / File modal state
  const [importOpen, setImportOpen] = useState<boolean>(false);
  const [importTab, setImportTab] = useState<'paste' | 'local' | 'drive'>('paste');
  const [importTitle, setImportTitle] = useState<string>('');
  const [importFolderId, setImportFolderId] = useState<string>(
    workspace.folders[0]?.id ?? 'tramites',
  );
  const [importText, setImportText] = useState<string>('');
  const [importSourcePath, setImportSourcePath] = useState<string | null>(null);
  const [importSourceName, setImportSourceName] = useState<string | null>(null);
  const [importDrivePickerOpen, setImportDrivePickerOpen] =
    useState<boolean>(false);
  const [importingDriveFile, setImportingDriveFile] = useState<boolean>(false);

  // Link Drive file to active note modal
  const [linkPickerOpen, setLinkPickerOpen] = useState<boolean>(false);
  const [stepDocTargetId, setStepDocTargetId] = useState<string | null>(null);

  const filteredNotes = useMemo(() => {
    if (selectedFolderId === 'all') return workspace.notes;
    return workspace.notes.filter((n) => n.folderId === selectedFolderId);
  }, [workspace.notes, selectedFolderId]);

  const dateGroups = useMemo(
    () => groupNotesByDate(filteredNotes),
    [filteredNotes],
  );

  const activeNote: WorkspaceNote | null = useMemo(() => {
    if (activeNoteId) {
      const found = workspace.notes.find((n) => n.id === activeNoteId);
      if (found) return found;
    }
    return filteredNotes[0] ?? workspace.notes[0] ?? null;
  }, [workspace.notes, filteredNotes, activeNoteId]);

  const renderedBodyHtml = useMemo(
    () =>
      activeNote?.bodyMarkdown.trim()
        ? renderMarkdownSafe(activeNote.bodyMarkdown)
        : '',
    [activeNote?.bodyMarkdown],
  );

  const folderCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const n of workspace.notes) {
      map.set(n.folderId, (map.get(n.folderId) ?? 0) + 1);
    }
    return map;
  }, [workspace.notes]);

  const handleCreateBlankNote = () => {
    const folderId =
      selectedFolderId !== 'all'
        ? selectedFolderId
        : workspace.folders[0]?.id ?? 'tramites';
    const { workspace: next, note } = createNote(workspace, {
      folderId,
      title: 'Nueva hoja de ejecución',
      items: [
        {
          id: createId('item'),
          text: 'Revisar documentos adjuntos antes de imprimir',
          completed: false,
          highlight: 'none',
        },
      ],
      sourceTag: 'manual',
    });
    onUpdateWorkspace(next);
    onSelectNoteId(note.id);
    setConfirmDeleteNoteId(null);
  };

  const handleCreateFolder = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newFolderName.trim();
    if (!clean) return;
    const { workspace: next, folder } = createFolderInWorkspace(workspace, clean);
    onUpdateWorkspace(next);
    setSelectedFolderId(folder.id);
    setNewFolderName('');
    setNewFolderOpen(false);
  };

  const handleCommitImport = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = importText.trim();
    if (!raw) {
      onErrorMessage('Pega texto o selecciona un archivo para importar.');
      return;
    }

    // Try JSON import if pasted JSON matches WorkspaceNote or NotesWorkspaceV1
    if (raw.startsWith('{')) {
      try {
        const parsedJson = JSON.parse(raw) as Record<string, unknown>;
        if (
          typeof parsedJson.title === 'string' &&
          Array.isArray(parsedJson.items)
        ) {
          const { workspace: next, note } = createNote(workspace, {
            folderId: importFolderId,
            title: importTitle.trim() || parsedJson.title,
            bodyMarkdown:
              typeof parsedJson.bodyMarkdown === 'string'
                ? parsedJson.bodyMarkdown
                : '',
            items: (parsedJson.items as unknown[]).map((rawItem) => {
              const it = (
                rawItem && typeof rawItem === 'object' ? rawItem : {}
              ) as Record<string, unknown>;
              return {
                id: createId('item'),
                text: String(it.text ?? ''),
                completed: Boolean(it.completed),
                highlight:
                  it.highlight === 'amber' ||
                  it.highlight === 'blue' ||
                  it.highlight === 'terracotta'
                    ? it.highlight
                    : 'none',
              };
            }),
            sourceTag: 'file-import',
          });
          onUpdateWorkspace(next);
          onSelectNoteId(note.id);
          setImportOpen(false);
          setImportText('');
          setImportTitle('');
          setImportSourcePath(null);
          setImportSourceName(null);
          onStatusMessage(`Nota JSON "${note.title}" importada.`);
          return;
        }
      } catch {
        // Fallback to Markdown/AI parser
      }
    }

    const parsed = parseAiNoteInput(
      raw,
      importTitle.trim() || importSourceName || 'Nota importada',
    );
    const linkedDocs =
      importSourcePath && importSourceName
        ? [
            {
              id: createId('doc'),
              path: importSourcePath,
              name: importSourceName,
              label: 'Archivo origen',
            },
          ]
        : [];

    const { workspace: next, note } = createNote(workspace, {
      folderId: importFolderId,
      title: importTitle.trim() || parsed.title,
      bodyMarkdown: parsed.bodyMarkdown,
      items: parsed.items,
      linkedDocs,
      highlight: parsed.highlight,
      sourceTag: importTab === 'paste' ? 'ai-import' : 'file-import',
    });

    onUpdateWorkspace(next);
    onSelectNoteId(note.id);
    setImportOpen(false);
    setImportText('');
    setImportTitle('');
    setImportSourcePath(null);
    setImportSourceName(null);
    onStatusMessage(
      `Nota "${note.title}" importada (${note.items.length} pasos detectados).`,
    );
  };

  const handleLocalFileImport = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setImportText(text);
      if (!importTitle.trim()) {
        setImportTitle(file.name.replace(/\.[^.]+$/, ''));
      }
      setImportSourcePath(null);
      setImportSourceName(null);
    } catch {
      onErrorMessage('No se pudo leer el archivo seleccionado.');
    }
  };

  const handleSelectDriveImportFile = async (file: {
    path: string;
    name: string;
  }) => {
    setImportDrivePickerOpen(false);
    setImportingDriveFile(true);
    try {
      const text = await downloadText(apiUrl, token, file.path);
      setImportText(text);
      if (!importTitle.trim()) {
        setImportTitle(file.name.replace(/\.[^.]+$/, ''));
      }
      setImportSourcePath(file.path);
      setImportSourceName(file.name);
    } catch (err) {
      if (err instanceof DriveApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      onErrorMessage(
        err instanceof Error
          ? err.message
          : 'No se pudo descargar el archivo desde el Drive.',
      );
    } finally {
      setImportingDriveFile(false);
    }
  };

  const handleAddStep = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeNote || !newStepText.trim()) return;
    const next = addChecklistItem(workspace, activeNote.id, newStepText);
    onUpdateWorkspace(next);
    setNewStepText('');
  };

  const handleCommitStepEdit = (itemId: string) => {
    if (!activeNote) return;
    const clean = editingStepText.trim();
    if (clean) {
      onUpdateWorkspace(
        updateChecklistItem(workspace, activeNote.id, itemId, { text: clean }),
      );
    }
    setEditingStepId(null);
    setEditingStepText('');
  };

  const handlePrintExecutionSheet = () => {
    if (!activeNote) return;
    const bodyHtml = buildExecutionSheetHtml(activeNote, workspace.folders);
    printHtmlDocument(activeNote.title || 'Hoja de Ejecución', bodyHtml);
  };

  const completedCount = activeNote
    ? activeNote.items.filter((i) => i.completed).length
    : 0;

  return (
    <section
      className="border border-rule-strong bg-surface rounded-sm flex flex-col"
      data-testid="drive-notes-section"
    >
      {/* Cabecera de sección */}
      <div
        className="border-b border-rule px-4 py-3 bg-surface-subtle flex flex-wrap items-center justify-between gap-3"
        data-print-hide="true"
      >
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.1em] text-ink-muted">
            Sección 02 · Cuaderno Operativo &amp; Trámites
          </p>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="font-editorial text-xl text-ink">
              Notas y Ejecución Documental
            </h2>
            <span
              className={`font-mono text-[11px] px-2 py-0.5 border rounded-xs ${
                syncStatus === 'error'
                  ? 'border-alert bg-alert-soft text-alert'
                  : syncStatus === 'saving' || syncStatus === 'loading'
                    ? 'border-course-m02-border bg-accent-soft text-accent'
                    : 'border-course-ci-border bg-ok-soft text-ok'
              }`}
              title={syncError ?? undefined}
            >
              {syncStatus === 'loading'
                ? 'Cargando notas...'
                : syncStatus === 'saving'
                  ? 'Guardando...'
                  : syncStatus === 'error'
                    ? 'Error al sincronizar'
                    : 'Sincronizado en /_notas'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setImportFolderId(
                selectedFolderId !== 'all'
                  ? selectedFolderId
                  : workspace.folders[0]?.id ?? 'tramites',
              );
              setImportOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono uppercase tracking-wider border border-accent bg-accent-soft text-accent hover:bg-accent hover:text-white transition-colors rounded-xs cursor-pointer"
          >
            <svg
              className="w-3.5 h-3.5"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              aria-hidden="true"
            >
              <path d="M3 13h10M8 2.5v7.5m0 0l-2.5-2.5M8 10l2.5-2.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Importar Nota IA / Archivo
          </button>

          <button
            type="button"
            onClick={handleCreateBlankNote}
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
              <path d="M8 3v10M3 8h10" strokeLinecap="round" />
            </svg>
            Nueva Nota
          </button>
        </div>
      </div>

      {/* Cuerpo principal: Sidebar carpetas+fechas (izq) + Editor de ejecución (der) */}
      <div className="grid grid-cols-1 lg:grid-cols-[270px_minmax(0,1fr)] flex-1">
        {/* Columna izquierda: Carpetas + Timeline por fechas */}
        <aside
          className="border-b lg:border-b-0 lg:border-r border-rule bg-paper flex flex-col"
          data-print-hide="true"
        >
          {/* Carpetas */}
          <div className="p-3 border-b border-rule space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[11px] uppercase tracking-wider text-ink-muted">
                Carpetas
              </span>
              <button
                type="button"
                onClick={() => setNewFolderOpen((v) => !v)}
                className="font-mono text-[11px] uppercase text-accent hover:underline cursor-pointer"
              >
                + Nueva
              </button>
            </div>

            {newFolderOpen && (
              <form onSubmit={handleCreateFolder} className="flex gap-1.5">
                <input
                  type="text"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder="Nombre carpeta"
                  autoFocus
                  className="flex-1 min-w-0 px-2 py-1 text-xs font-mono border border-rule-strong bg-surface text-ink rounded-xs"
                />
                <button
                  type="submit"
                  className="px-2 py-1 text-[11px] font-mono uppercase bg-accent text-white rounded-xs cursor-pointer"
                >
                  Crear
                </button>
              </form>
            )}

            <div className="space-y-1">
              <button
                type="button"
                onClick={() => setSelectedFolderId('all')}
                className={`w-full px-2.5 py-1.5 text-xs rounded-xs flex items-center justify-between cursor-pointer ${
                  selectedFolderId === 'all'
                    ? 'bg-accent text-white font-medium'
                    : 'bg-surface border border-rule text-ink hover:bg-surface-subtle'
                }`}
              >
                <span>Todas las notas</span>
                <span className="font-mono text-[11px] tabular-nums opacity-80">
                  {workspace.notes.length}
                </span>
              </button>

              {workspace.folders.map((folder) => {
                const count = folderCounts.get(folder.id) ?? 0;
                const isSelected = selectedFolderId === folder.id;
                const isRenaming = renamingFolderId === folder.id;
                const isDeleting = deletingFolderId === folder.id;

                if (isRenaming) {
                  return (
                    <div key={folder.id} className="flex gap-1 p-1 bg-surface border border-accent rounded-xs">
                      <input
                        type="text"
                        value={renameFolderValue}
                        onChange={(e) => setRenameFolderValue(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            onUpdateWorkspace(
                              renameFolderInWorkspace(
                                workspace,
                                folder.id,
                                renameFolderValue,
                              ),
                            );
                            setRenamingFolderId(null);
                          } else if (e.key === 'Escape') {
                            setRenamingFolderId(null);
                          }
                        }}
                        autoFocus
                        className="flex-1 min-w-0 px-1.5 py-0.5 text-xs font-mono border border-rule bg-paper rounded-xs"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateWorkspace(
                            renameFolderInWorkspace(
                              workspace,
                              folder.id,
                              renameFolderValue,
                            ),
                          );
                          setRenamingFolderId(null);
                        }}
                        className="px-1.5 py-0.5 text-[10px] font-mono uppercase bg-accent text-white rounded-xs cursor-pointer"
                      >
                        OK
                      </button>
                    </div>
                  );
                }

                if (isDeleting) {
                  return (
                    <div key={folder.id} className="flex items-center justify-between gap-1 px-2 py-1.5 bg-alert-soft border border-alert rounded-xs text-[11px] font-mono">
                      <span className="text-alert truncate">¿Borrar?</span>
                      <div className="flex gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            onUpdateWorkspace(
                              deleteFolderInWorkspace(workspace, folder.id),
                            );
                            if (selectedFolderId === folder.id) {
                              setSelectedFolderId('all');
                            }
                            setDeletingFolderId(null);
                          }}
                          className="px-1.5 py-0.5 bg-alert text-white rounded-xs cursor-pointer"
                        >
                          Sí
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeletingFolderId(null)}
                          className="px-1.5 py-0.5 border border-rule-strong bg-surface text-ink rounded-xs cursor-pointer"
                        >
                          No
                        </button>
                      </div>
                    </div>
                  );
                }

                return (
                  <div key={folder.id} className="group flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setSelectedFolderId(folder.id)}
                      className={`flex-1 min-w-0 px-2.5 py-1.5 text-xs rounded-xs flex items-center justify-between cursor-pointer ${
                        isSelected
                          ? 'bg-accent text-white font-medium'
                          : 'bg-surface border border-rule text-ink-secondary hover:text-ink hover:bg-surface-subtle'
                      }`}
                    >
                      <span className="truncate">{folder.name}</span>
                      <span className="font-mono text-[11px] tabular-nums opacity-80 ml-2">
                        {count}
                      </span>
                    </button>
                    {workspace.folders.length > 1 && (
                      <div className="flex items-center gap-0.5 opacity-60 group-hover:opacity-100">
                        <button
                          type="button"
                          title="Renombrar carpeta"
                          onClick={() => {
                            setRenamingFolderId(folder.id);
                            setRenameFolderValue(folder.name);
                          }}
                          className="px-1 py-1 text-[10px] font-mono text-ink-muted hover:text-ink cursor-pointer"
                        >
                          Ed
                        </button>
                        <button
                          type="button"
                          title="Eliminar carpeta"
                          onClick={() => setDeletingFolderId(folder.id)}
                          className="px-1 py-1 text-[10px] font-mono text-alert cursor-pointer"
                        >
                          ×
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Lista agrupada por fechas */}
          <div className="flex-1 overflow-y-auto max-h-[480px] lg:max-h-[680px] p-3 space-y-4">
            {dateGroups.length === 0 ? (
              <div className="border border-dashed border-rule-strong bg-surface p-4 rounded-xs text-center space-y-2">
                <p className="text-xs text-ink-muted">
                  Sin notas en esta carpeta todavía.
                </p>
                <button
                  type="button"
                  onClick={handleCreateBlankNote}
                  className="font-mono text-xs uppercase text-accent hover:underline cursor-pointer"
                >
                  + Crear primera nota
                </button>
              </div>
            ) : (
              dateGroups.map((group) => (
                <div key={group.dateKey} className="space-y-1.5">
                  <div className="flex items-center justify-between border-b border-rule pb-1">
                    <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">
                      {group.label}
                    </span>
                    <span className="font-mono text-[10px] text-ink-muted tabular-nums">
                      {group.dateKey}
                    </span>
                  </div>

                  <div className="space-y-1.5">
                    {group.notes.map((note) => {
                      const isActive = activeNote?.id === note.id;
                      const done = note.items.filter((i) => i.completed).length;
                      const total = note.items.length;
                      const folderName =
                        workspace.folders.find((f) => f.id === note.folderId)
                          ?.name ?? 'General';
                      const hlMeta = HIGHLIGHT_META[note.highlight];

                      return (
                        <button
                          key={note.id}
                          type="button"
                          onClick={() => {
                            onSelectNoteId(note.id);
                            setConfirmDeleteNoteId(null);
                          }}
                          className={`w-full text-left p-2.5 border rounded-xs transition-colors cursor-pointer space-y-1 ${
                            isActive
                              ? 'border-accent bg-accent-soft/75'
                              : 'border-rule bg-surface hover:bg-surface-subtle'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-[10px] uppercase tracking-wider text-ink-muted truncate">
                              {folderName}
                            </span>
                            <span className="font-mono text-[11px] text-ink-muted tabular-nums shrink-0">
                              {formatLimaTime(note.updatedAt || note.createdAt)}
                            </span>
                          </div>

                          <div className="flex items-start gap-1.5">
                            {note.highlight !== 'none' && (
                              <span
                                className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${hlMeta.dotClass}`}
                                aria-hidden="true"
                              />
                            )}
                            <p className="text-sm font-medium text-ink leading-snug line-clamp-2">
                              {note.title || 'Sin título'}
                            </p>
                          </div>

                          <div className="flex items-center gap-2 font-mono text-[10px] text-ink-muted tabular-nums">
                            {total > 0 && (
                              <span>
                                {done}/{total} pasos
                              </span>
                            )}
                            {note.linkedDocs.length > 0 && (
                              <span>
                                {note.linkedDocs.length}{' '}
                                {note.linkedDocs.length === 1 ? 'doc' : 'docs'}
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        </aside>

        {/* Columna derecha: Editor / Hoja de Ejecución */}
        <div
          className="p-4 sm:p-5 bg-surface space-y-5 min-w-0"
          data-print-sheet="true"
        >
          {!activeNote ? (
            <div className="border border-dashed border-rule-strong bg-paper p-8 text-center rounded-xs space-y-3">
              <h3 className="font-editorial text-2xl text-ink">
                Cuaderno de Ejecución Vacío
              </h3>
              <p className="text-sm text-ink-secondary max-w-md mx-auto">
                Crea una nota estructurada o pega una guía generada con NotebookLM / ChatGPT / Claude para vincular tus documentos y marcar pasos al imprimir o tramitar.
              </p>
              <div className="flex flex-wrap justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleCreateBlankNote}
                  className="px-4 py-2 text-xs font-mono uppercase tracking-wider bg-accent text-white rounded-xs cursor-pointer"
                >
                  Nueva Nota
                </button>
                <button
                  type="button"
                  onClick={() => setImportOpen(true)}
                  className="px-4 py-2 text-xs font-mono uppercase tracking-wider border border-accent bg-accent-soft text-accent rounded-xs cursor-pointer"
                >
                  Importar Nota IA / Archivo
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Barra de metadatos y acciones de la nota */}
              <div className="border-b border-rule pb-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Carpeta de la nota"
                      value={activeNote.folderId}
                      onChange={(e) =>
                        onUpdateWorkspace(
                          updateNote(workspace, activeNote.id, {
                            folderId: e.target.value,
                          }),
                        )
                      }
                      className="px-2.5 py-1 text-xs font-mono border border-rule-strong bg-paper text-ink rounded-xs"
                    >
                      {workspace.folders.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                    </select>

                    <span className="font-mono text-xs text-ink-muted tabular-nums">
                      {formatLimaDateTime(
                        activeNote.updatedAt || activeNote.createdAt,
                      )}{' '}
                      (Lima)
                    </span>

                    {activeNote.sourceTag && activeNote.sourceTag !== 'manual' && (
                      <span className="font-mono text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-rule bg-surface-subtle text-ink-secondary rounded-xs">
                        {activeNote.sourceTag === 'ai-import'
                          ? 'Importado IA'
                          : 'Desde Archivo'}
                      </span>
                    )}
                  </div>

                  <div
                    className="flex flex-wrap items-center gap-1.5"
                    data-print-hide="true"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        const idx = HIGHLIGHT_CYCLE.indexOf(activeNote.highlight);
                        const nextHl =
                          HIGHLIGHT_CYCLE[(idx + 1) % HIGHLIGHT_CYCLE.length];
                        onUpdateWorkspace(
                          setNoteHighlight(workspace, activeNote.id, nextHl),
                        );
                      }}
                      className={`px-2.5 py-1 text-xs font-mono uppercase tracking-wider border rounded-xs cursor-pointer ${HIGHLIGHT_META[activeNote.highlight].chipClass}`}
                    >
                      Resaltado: {HIGHLIGHT_META[activeNote.highlight].label}
                    </button>

                    <button
                      type="button"
                      onClick={handlePrintExecutionSheet}
                      className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-mono uppercase tracking-wider bg-accent text-white hover:bg-accent-hover rounded-xs cursor-pointer"
                    >
                      Imprimir Hoja de Ejecución
                    </button>

                    {confirmDeleteNoteId === activeNote.id ? (
                      <span className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            onUpdateWorkspace(
                              deleteNote(workspace, activeNote.id),
                            );
                            onSelectNoteId(null);
                            setConfirmDeleteNoteId(null);
                          }}
                          className="px-2.5 py-1 text-xs font-mono uppercase bg-alert text-white rounded-xs cursor-pointer"
                        >
                          Confirmar borrado
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteNoteId(null)}
                          className="px-2 py-1 text-xs font-mono uppercase border border-rule-strong bg-surface text-ink-secondary rounded-xs cursor-pointer"
                        >
                          Cancelar
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteNoteId(activeNote.id)}
                        className="px-2.5 py-1 text-xs font-mono uppercase tracking-wider border border-rule bg-surface text-alert hover:bg-alert-soft rounded-xs cursor-pointer"
                      >
                        Eliminar nota
                      </button>
                    )}
                  </div>
                </div>

                <input
                  type="text"
                  aria-label="Título de la nota"
                  value={activeNote.title}
                  onChange={(e) =>
                    onUpdateWorkspace(
                      updateNote(workspace, activeNote.id, {
                        title: e.target.value,
                      }),
                    )
                  }
                  placeholder="Título del trámite, impresión o procedimiento..."
                  className={`w-full font-editorial text-2xl sm:text-3xl text-ink bg-transparent border border-transparent hover:border-rule focus:border-accent focus:bg-paper px-2 py-1 rounded-xs focus:outline-none ${
                    activeNote.highlight !== 'none'
                      ? HIGHLIGHT_META[activeNote.highlight].rowClass
                      : ''
                  }`}
                />
              </div>

              {/* Documentos vinculados */}
              <div className="border border-rule bg-paper p-3.5 rounded-xs space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-mono text-[11px] uppercase tracking-wider text-ink-secondary font-semibold">
                      Documentos Vinculados ({activeNote.linkedDocs.length})
                    </span>
                    <p className="text-xs text-ink-muted">
                      Abre la vista previa en paralelo mientras ejecutas o imprimes cada paso.
                    </p>
                  </div>
                  <button
                    type="button"
                    data-print-hide="true"
                    onClick={() => setLinkPickerOpen(true)}
                    className="px-2.5 py-1 text-xs font-mono uppercase tracking-wider border border-accent bg-surface text-accent hover:bg-accent hover:text-white transition-colors rounded-xs cursor-pointer"
                  >
                    + Vincular archivo del Drive
                  </button>
                </div>

                {activeNote.linkedDocs.length === 0 ? (
                  <p className="font-mono text-xs text-ink-muted">
                    Ningún documento vinculado todavía. Usa «+ Vincular archivo del Drive» o «+ Nota» desde Sección 01.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {activeNote.linkedDocs.map((doc) => {
                      const isPreviewing = activePreviewPath === doc.path;
                      const badge = shortFileTypeLabel(doc.name);
                      return (
                        <div
                          key={doc.id}
                          className={`border rounded-xs px-3 py-2 flex flex-wrap items-center justify-between gap-2 ${
                            isPreviewing
                              ? 'border-accent bg-accent-soft/60'
                              : 'border-rule bg-surface'
                          }`}
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="font-mono text-[10px] uppercase px-1.5 py-0.5 border border-rule-strong bg-surface-subtle text-ink-secondary rounded-xs shrink-0">
                                {badge}
                              </span>
                              <span className="text-sm font-medium text-ink truncate">
                                {doc.name}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-[11px] text-ink-muted truncate">
                                {doc.path}
                              </span>
                              <input
                                type="text"
                                aria-label={`Indicación para ${doc.name}`}
                                value={doc.label ?? ''}
                                onChange={(e) => {
                                  const nextDocs = activeNote.linkedDocs.map((d) =>
                                    d.id === doc.id
                                      ? { ...d, label: e.target.value }
                                      : d,
                                  );
                                  onUpdateWorkspace(
                                    updateNote(workspace, activeNote.id, {
                                      linkedDocs: nextDocs,
                                    }),
                                  );
                                }}
                                placeholder="Indicación (ej. Imprimir 2 juegos)"
                                className="px-2 py-0.5 text-xs border border-rule bg-paper text-ink rounded-xs min-w-[180px]"
                              />
                            </div>
                          </div>

                          <div
                            className="flex flex-wrap items-center gap-1.5 shrink-0"
                            data-print-hide="true"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                onPreview({ path: doc.path, name: doc.name })
                              }
                              className="px-2.5 py-1 text-[11px] font-mono uppercase tracking-wider border border-accent bg-accent-soft text-accent hover:bg-accent hover:text-white rounded-xs cursor-pointer"
                            >
                              Vista previa
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void printDriveResource({
                                  apiUrl,
                                  token,
                                  path: doc.path,
                                  name: doc.name,
                                })
                              }
                              className="px-2.5 py-1 text-[11px] font-mono uppercase tracking-wider border border-rule-strong bg-surface text-ink hover:bg-paper rounded-xs cursor-pointer"
                            >
                              Imprimir
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateWorkspace(
                                  removeLinkedDoc(workspace, activeNote.id, doc.id),
                                )
                              }
                              className="px-2 py-1 text-[11px] font-mono uppercase border border-rule bg-surface text-ink-muted hover:text-alert rounded-xs cursor-pointer"
                            >
                              Quitar
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Lista de ejecución / checklist */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between border-b border-rule pb-1.5">
                  <h3 className="font-editorial text-lg text-ink">
                    Lista de Ejecución y Pasos
                  </h3>
                  <span className="font-mono text-xs text-ink-muted tabular-nums">
                    {completedCount}/{activeNote.items.length} completados
                  </span>
                </div>

                {activeNote.items.length === 0 ? (
                  <p className="font-mono text-xs text-ink-muted py-2">
                    Sin pasos todavía. Agrega un paso abajo o importa una lista desde IA.
                  </p>
                ) : (
                  <ul className="space-y-1.5" data-testid="note-checklist">
                    {activeNote.items.map((item, idx) => {
                      const hl = HIGHLIGHT_META[item.highlight];
                      const isEditing = editingStepId === item.id;

                      return (
                        <li
                          key={item.id}
                          className={`border border-rule rounded-xs px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${hl.rowClass}`}
                        >
                          <div className="flex items-start gap-2.5 min-w-0 flex-1">
                            <input
                              type="checkbox"
                              checked={item.completed}
                              aria-label={`Marcar paso: ${item.text}`}
                              onChange={() =>
                                onUpdateWorkspace(
                                  toggleChecklistItem(
                                    workspace,
                                    activeNote.id,
                                    item.id,
                                  ),
                                )
                              }
                              className="mt-1 accent-accent w-4 h-4 shrink-0 cursor-pointer"
                            />

                            <div className="min-w-0 flex-1 space-y-1">
                              {isEditing ? (
                                <div className="flex flex-wrap gap-1.5">
                                  <input
                                    type="text"
                                    value={editingStepText}
                                    onChange={(e) =>
                                      setEditingStepText(e.target.value)
                                    }
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        handleCommitStepEdit(item.id);
                                      } else if (e.key === 'Escape') {
                                        setEditingStepId(null);
                                      }
                                    }}
                                    autoFocus
                                    className="flex-1 min-w-[180px] px-2 py-1 text-sm border border-accent bg-surface text-ink rounded-xs"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleCommitStepEdit(item.id)}
                                    className="px-2 py-1 text-[11px] font-mono uppercase bg-accent text-white rounded-xs cursor-pointer"
                                  >
                                    OK
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingStepId(item.id);
                                    setEditingStepText(item.text);
                                  }}
                                  className={`text-left text-sm leading-snug break-words cursor-text w-full ${
                                    item.completed
                                      ? 'line-through text-ink-muted'
                                      : 'text-ink'
                                  }`}
                                >
                                  {item.text}
                                </button>
                              )}

                              {item.linkedDocPath && (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onPreview({
                                        path: item.linkedDocPath!,
                                        name:
                                          item.linkedDocPath!
                                            .split('/')
                                            .filter(Boolean)
                                            .pop() || item.linkedDocPath!,
                                      })
                                    }
                                    className="font-mono text-[11px] px-1.5 py-0.5 border border-course-m02-border bg-accent-soft text-accent hover:bg-accent hover:text-white rounded-xs cursor-pointer"
                                  >
                                    Doc: {item.linkedDocPath}
                                  </button>
                                  <button
                                    type="button"
                                    data-print-hide="true"
                                    onClick={() =>
                                      onUpdateWorkspace(
                                        updateChecklistItem(
                                          workspace,
                                          activeNote.id,
                                          item.id,
                                          { linkedDocPath: undefined },
                                        ),
                                      )
                                    }
                                    className="font-mono text-[10px] text-ink-muted hover:text-alert cursor-pointer"
                                  >
                                    ×
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>

                          <div
                            className="flex flex-wrap items-center gap-1 shrink-0"
                            data-print-hide="true"
                          >
                            <button
                              type="button"
                              title="Cambiar resaltado"
                              onClick={() =>
                                onUpdateWorkspace(
                                  cycleChecklistHighlight(
                                    workspace,
                                    activeNote.id,
                                    item.id,
                                  ),
                                )
                              }
                              className={`px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider border rounded-xs cursor-pointer ${hl.chipClass}`}
                            >
                              {hl.label}
                            </button>

                            <button
                              type="button"
                              title="Vincular documento a este paso"
                              onClick={() => setStepDocTargetId(item.id)}
                              className="px-1.5 py-0.5 text-[10px] font-mono uppercase border border-rule bg-surface text-ink-secondary hover:text-accent rounded-xs cursor-pointer"
                            >
                              Doc
                            </button>

                            <button
                              type="button"
                              disabled={idx === 0}
                              title="Subir paso"
                              onClick={() =>
                                onUpdateWorkspace(
                                  reorderChecklistItem(
                                    workspace,
                                    activeNote.id,
                                    item.id,
                                    'up',
                                  ),
                                )
                              }
                              className="px-1.5 py-0.5 text-[11px] font-mono border border-rule bg-surface text-ink-secondary disabled:opacity-35 rounded-xs cursor-pointer"
                            >
                              ↑
                            </button>

                            <button
                              type="button"
                              disabled={idx === activeNote.items.length - 1}
                              title="Bajar paso"
                              onClick={() =>
                                onUpdateWorkspace(
                                  reorderChecklistItem(
                                    workspace,
                                    activeNote.id,
                                    item.id,
                                    'down',
                                  ),
                                )
                              }
                              className="px-1.5 py-0.5 text-[11px] font-mono border border-rule bg-surface text-ink-secondary disabled:opacity-35 rounded-xs cursor-pointer"
                            >
                              ↓
                            </button>

                            <button
                              type="button"
                              title="Eliminar paso"
                              onClick={() =>
                                onUpdateWorkspace(
                                  removeChecklistItem(
                                    workspace,
                                    activeNote.id,
                                    item.id,
                                  ),
                                )
                              }
                              className="px-1.5 py-0.5 text-[11px] font-mono border border-rule bg-surface text-alert hover:bg-alert-soft rounded-xs cursor-pointer"
                            >
                              ×
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}

                {/* Agregar paso */}
                <form
                  onSubmit={handleAddStep}
                  className="flex flex-wrap gap-2 pt-1"
                  data-print-hide="true"
                >
                  <input
                    type="text"
                    value={newStepText}
                    onChange={(e) => setNewStepText(e.target.value)}
                    placeholder="Agregar nuevo paso de ejecución o impresión..."
                    className="flex-1 min-w-[200px] px-3 py-1.5 text-sm border border-rule-strong bg-paper text-ink rounded-xs focus:outline-none focus:border-accent"
                  />
                  <button
                    type="submit"
                    className="px-3.5 py-1.5 text-xs font-mono uppercase tracking-wider border border-accent bg-accent-soft text-accent hover:bg-accent hover:text-white transition-colors rounded-xs cursor-pointer"
                  >
                    + Agregar paso
                  </button>
                </form>
              </div>

              {/* Notas libres / Markdown */}
              <div className="space-y-2">
                <div className="flex items-center justify-between border-b border-rule pb-1.5">
                  <h3 className="font-editorial text-lg text-ink">
                    Notas de Contexto (Markdown)
                  </h3>
                  <div className="flex gap-1" data-print-hide="true">
                    <button
                      type="button"
                      onClick={() => setBodyMode('edit')}
                      className={`px-2.5 py-1 text-[11px] font-mono uppercase rounded-xs border cursor-pointer ${
                        bodyMode === 'edit'
                          ? 'border-accent bg-accent text-white'
                          : 'border-rule-strong bg-surface text-ink-secondary'
                      }`}
                    >
                      Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => setBodyMode('preview')}
                      className={`px-2.5 py-1 text-[11px] font-mono uppercase rounded-xs border cursor-pointer ${
                        bodyMode === 'preview'
                          ? 'border-accent bg-accent text-white'
                          : 'border-rule-strong bg-surface text-ink-secondary'
                      }`}
                    >
                      Vista previa
                    </button>
                  </div>
                </div>

                {bodyMode === 'edit' && (
                  <textarea
                    value={activeNote.bodyMarkdown}
                    onChange={(e) =>
                      onUpdateWorkspace(
                        updateNote(workspace, activeNote.id, {
                          bodyMarkdown: e.target.value,
                        }),
                      )
                    }
                    rows={6}
                    placeholder="Indicaciones adicionales, resúmenes de NotebookLM, horarios de ventanilla, observaciones..."
                    className="w-full px-3 py-2.5 text-sm font-mono border border-rule-strong bg-paper text-ink rounded-xs focus:outline-none focus:border-accent print:hidden"
                  />
                )}

                <div
                  className={`border border-rule bg-paper p-4 rounded-xs ${
                    bodyMode === 'preview' ? 'block' : 'hidden print:block'
                  }`}
                >
                  {renderedBodyHtml ? (
                    <div
                      className="editorial-prose"
                      dangerouslySetInnerHTML={{ __html: renderedBodyHtml }}
                    />
                  ) : (
                    <p className="font-mono text-xs text-ink-muted">
                      Sin notas de contexto.
                    </p>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Modal: Importar Nota IA / Archivo */}
      {importOpen && (
        <div
          className="fixed inset-0 z-50 bg-ink/45 p-4 flex items-center justify-center"
          role="dialog"
          aria-modal="true"
          aria-label="Importar Nota IA o Archivo"
          data-print-hide="true"
        >
          <form
            onSubmit={handleCommitImport}
            className="w-full max-w-2xl bg-surface border border-rule-strong rounded-sm flex flex-col max-h-[90dvh]"
          >
            <div className="border-b border-rule px-5 py-3.5 bg-surface-subtle flex items-center justify-between gap-3">
              <div>
                <p className="font-mono text-[11px] uppercase tracking-wider text-ink-muted">
                  NotebookLM · ChatGPT · Claude · Markdown
                </p>
                <h3 className="font-editorial text-xl text-ink">
                  Importar Nota IA / Archivo
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="px-2.5 py-1 text-xs font-mono uppercase border border-rule-strong bg-surface text-ink-secondary rounded-xs cursor-pointer"
              >
                Cerrar
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              <div className="flex flex-wrap gap-1.5 border-b border-rule pb-3">
                <button
                  type="button"
                  onClick={() => setImportTab('paste')}
                  className={`px-3 py-1.5 text-xs font-mono uppercase border rounded-xs cursor-pointer ${
                    importTab === 'paste'
                      ? 'border-accent bg-accent text-white'
                      : 'border-rule-strong bg-paper text-ink-secondary'
                  }`}
                >
                  Pegar texto IA / Markdown
                </button>
                <button
                  type="button"
                  onClick={() => setImportTab('local')}
                  className={`px-3 py-1.5 text-xs font-mono uppercase border rounded-xs cursor-pointer ${
                    importTab === 'local'
                      ? 'border-accent bg-accent text-white'
                      : 'border-rule-strong bg-paper text-ink-secondary'
                  }`}
                >
                  Subir .md / .txt / .json
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setImportTab('drive');
                    setImportDrivePickerOpen(true);
                  }}
                  className={`px-3 py-1.5 text-xs font-mono uppercase border rounded-xs cursor-pointer ${
                    importTab === 'drive'
                      ? 'border-accent bg-accent text-white'
                      : 'border-rule-strong bg-paper text-ink-secondary'
                  }`}
                >
                  Elegir archivo del Drive
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-mono text-[11px] uppercase tracking-wider text-ink-secondary mb-1">
                    Título (opcional si usa # Título)
                  </label>
                  <input
                    type="text"
                    value={importTitle}
                    onChange={(e) => setImportTitle(e.target.value)}
                    placeholder="Se detecta automáticamente del # Heading"
                    className="w-full px-3 py-1.5 text-sm border border-rule-strong bg-paper text-ink rounded-xs"
                  />
                </div>
                <div>
                  <label className="block font-mono text-[11px] uppercase tracking-wider text-ink-secondary mb-1">
                    Carpeta destino
                  </label>
                  <select
                    value={importFolderId}
                    onChange={(e) => setImportFolderId(e.target.value)}
                    className="w-full px-3 py-1.5 text-sm font-mono border border-rule-strong bg-paper text-ink rounded-xs"
                  >
                    {workspace.folders.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {importTab === 'local' && (
                <div className="border border-dashed border-rule-strong bg-paper p-3 rounded-xs">
                  <input
                    type="file"
                    accept=".md,.markdown,.txt,.json"
                    onChange={(e) => void handleLocalFileImport(e)}
                    className="text-xs font-mono text-ink"
                  />
                </div>
              )}

              {importTab === 'drive' && (
                <div className="border border-rule bg-paper p-3 rounded-xs flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-xs text-ink-secondary">
                    {importingDriveFile
                      ? 'Leyendo archivo del Drive...'
                      : importSourcePath
                        ? `Seleccionado: ${importSourcePath}`
                        : 'Ningún archivo seleccionado.'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setImportDrivePickerOpen(true)}
                    className="px-2.5 py-1 text-xs font-mono uppercase border border-accent bg-accent-soft text-accent rounded-xs cursor-pointer"
                  >
                    Explorar Drive
                  </button>
                </div>
              )}

              <div>
                <label className="block font-mono text-[11px] uppercase tracking-wider text-ink-secondary mb-1">
                  Contenido (convierte listas -, *, 1., [x], [!] y ==resaltados== en checklist)
                </label>
                <textarea
                  value={importText}
                  onChange={(e) => setImportText(e.target.value)}
                  rows={8}
                  placeholder={`# Trámite de Legalización\n- [ ] [!] Pagar tasa en caja URGENTE\n- [ ] ==Imprimir 2 juegos a color==\n1. Presentar en mesa de partes`}
                  className="w-full px-3 py-2 text-xs font-mono border border-rule-strong bg-paper text-ink rounded-xs focus:outline-none focus:border-accent"
                />
              </div>
            </div>

            <div className="border-t border-rule px-5 py-3 bg-surface-subtle flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="px-3.5 py-1.5 text-xs font-mono uppercase border border-rule-strong bg-surface text-ink-secondary rounded-xs cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 text-xs font-mono uppercase bg-accent text-white hover:bg-accent-hover rounded-xs cursor-pointer"
              >
                Convertir y Guardar Nota
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Picker de Drive para vincular documento a la nota */}
      <DrivePickerModal
        open={linkPickerOpen}
        title="Vincular documento del Drive a la nota"
        apiUrl={apiUrl}
        token={token}
        onSelect={(file) => {
          setLinkPickerOpen(false);
          if (!activeNote) return;
          onUpdateWorkspace(
            attachLinkedDoc(workspace, activeNote.id, {
              path: file.path,
              name: file.name,
            }),
          );
          onStatusMessage(`"${file.name}" vinculado a la nota.`);
        }}
        onClose={() => setLinkPickerOpen(false)}
        onUnauthorized={onUnauthorized}
      />

      {/* Picker de Drive para vincular documento a un paso */}
      <DrivePickerModal
        open={stepDocTargetId !== null}
        title="Vincular documento al paso seleccionado"
        apiUrl={apiUrl}
        token={token}
        onSelect={(file) => {
          const itemId = stepDocTargetId;
          setStepDocTargetId(null);
          if (!activeNote || !itemId) return;
          let next = updateChecklistItem(workspace, activeNote.id, itemId, {
            linkedDocPath: file.path,
          });
          next = attachLinkedDoc(next, activeNote.id, {
            path: file.path,
            name: file.name,
          });
          onUpdateWorkspace(next);
          onStatusMessage(`Documento "${file.name}" vinculado al paso.`);
        }}
        onClose={() => setStepDocTargetId(null)}
        onUnauthorized={onUnauthorized}
      />

      {/* Picker de Drive para importar .md / .txt */}
      <DrivePickerModal
        open={importDrivePickerOpen}
        title="Elegir archivo Markdown o Texto del Drive"
        apiUrl={apiUrl}
        token={token}
        filterExtensions={['.md', '.markdown', '.txt', '.json']}
        onSelect={(file) => void handleSelectDriveImportFile(file)}
        onClose={() => setImportDrivePickerOpen(false)}
        onUnauthorized={onUnauthorized}
      />
    </section>
  );
}
