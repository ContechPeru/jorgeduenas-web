import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_DRIVE_API_URL,
  DriveApiError,
  clearAllDriveStorage,
  loginWithFallback,
  logout,
  normalizeBaseUrl,
  readStoredAuth,
  readStoredBaseUrl,
  renewToken,
  saveStoredAuth,
  searchFiles,
} from '../lib/drive/client';
import {
  NotesSyncQueue,
  attachLinkedDoc,
  createDefaultWorkspace,
  createNote,
  readNotesCache,
} from '../lib/drive/notes';
import type {
  DriveSearchItem,
  NotesSyncStatus,
  NotesWorkspaceV1,
} from '../lib/drive/types';
import FilesSection from './drive/FilesSection';
import NotesSection from './drive/NotesSection';
import PreviewPane, { type PreviewTarget } from './drive/PreviewPane';

type WorkspaceView = 'files' | 'notes' | 'split';

export interface DrivePortalProps {
  defaultApiUrl?: string;
}

export default function DrivePortal({
  defaultApiUrl = DEFAULT_DRIVE_API_URL,
}: DrivePortalProps) {
  const [checkingSession, setCheckingSession] = useState<boolean>(true);
  const [unlocked, setUnlocked] = useState<boolean>(false);

  // Auth / Gate state
  const [password, setPassword] = useState<string>('');
  const [rememberPc, setRememberPc] = useState<boolean>(false);
  const [apiUrlInput, setApiUrlInput] = useState<string>(defaultApiUrl);
  const [showServerConfig, setShowServerConfig] = useState<boolean>(false);
  const [submittingLogin, setSubmittingLogin] = useState<boolean>(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  // Active session state
  const [apiUrl, setApiUrl] = useState<string>(defaultApiUrl);
  const [token, setToken] = useState<string>('');

  // Workspace UI state
  const [isDesktop, setIsDesktop] = useState<boolean>(false);
  const [viewMode, setViewMode] = useState<WorkspaceView>('split');
  const [currentPath, setCurrentPath] = useState<string>('/');
  const [filesRefreshCounter, setFilesRefreshCounter] = useState<number>(0);

  // Global search state
  const [searchInput, setSearchInput] = useState<string>('');
  const [activeSearchQuery, setActiveSearchQuery] = useState<string>('');
  const [searchResults, setSearchResults] = useState<DriveSearchItem[] | null>(
    null,
  );
  const [searching, setSearching] = useState<boolean>(false);

  // Preview state
  const [previewTarget, setPreviewTarget] = useState<PreviewTarget | null>(null);

  // Notes workspace state
  const [notesWorkspace, setNotesWorkspace] = useState<NotesWorkspaceV1>(() =>
    createDefaultWorkspace(),
  );
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<NotesSyncStatus>('idle');
  const [syncError, setSyncError] = useState<string | null>(null);

  // Feedback banners
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const syncQueueRef = useRef<NotesSyncQueue | null>(null);
  const statusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showStatus = useCallback((msg: string) => {
    setErrorMessage(null);
    setStatusMessage(msg);
    if (statusTimerRef.current) clearTimeout(statusTimerRef.current);
    statusTimerRef.current = setTimeout(() => {
      setStatusMessage(null);
    }, 5000);
  }, []);

  const showError = useCallback((msg: string) => {
    setErrorMessage(msg);
  }, []);

  // Track responsive breakpoint (>=1024px)
  useEffect(() => {
    const mql = window.matchMedia('(min-width: 1024px)');
    const sync = () => setIsDesktop(mql.matches);
    sync();
    mql.addEventListener('change', sync);
    return () => mql.removeEventListener('change', sync);
  }, []);

  // Cleanup status timer on unmount
  useEffect(() => {
    return () => {
      if (statusTimerRef.current) clearTimeout(statusTimerRef.current);
    };
  }, []);

  const initNotesForSession = useCallback(
    async (base: string, authToken: string, remember: boolean) => {
      syncQueueRef.current?.dispose();

      const queue = new NotesSyncQueue({
        baseUrl: base,
        token: authToken,
        remember,
        onStatusChange: (status, errMsg) => {
          setSyncStatus(status);
          setSyncError(errMsg ?? null);
        },
      });
      syncQueueRef.current = queue;

      const cached = readNotesCache(remember);
      if (cached) {
        setNotesWorkspace(cached);
        if (cached.notes.length > 0) {
          setActiveNoteId((prev) => prev ?? cached.notes[0].id);
        }
      }

      try {
        const remoteMerged = await queue.loadFromRemote();
        setNotesWorkspace(remoteMerged);
        if (remoteMerged.notes.length > 0) {
          setActiveNoteId((prev) => {
            if (prev && remoteMerged.notes.some((n) => n.id === prev)) {
              return prev;
            }
            return remoteMerged.notes[0].id;
          });
        }
      } catch (err) {
        if (err instanceof DriveApiError && err.status === 401) {
          throw err;
        }
        // Keep cached/default workspace if remote read fails transiently
        showError(
          err instanceof Error
            ? `Notas en modo local temporal: ${err.message}`
            : 'No se pudieron sincronizar las notas al iniciar.',
        );
      }
    },
    [showError],
  );

  // Hydrate and validate cached session on mount
  useEffect(() => {
    let cancelled = false;
    const storedUrl = readStoredBaseUrl(defaultApiUrl);
    setApiUrlInput(storedUrl);

    const stored = readStoredAuth();
    if (!stored) {
      setCheckingSession(false);
      return;
    }

    setRememberPc(stored.remember);

    (async () => {
      try {
        const normalized = normalizeBaseUrl(stored.baseUrl);
        const freshToken = await renewToken(normalized, stored.token);
        if (cancelled) return;

        saveStoredAuth({
          baseUrl: normalized,
          token: freshToken,
          remember: stored.remember,
        });

        setApiUrl(normalized);
        setApiUrlInput(normalized);
        setToken(freshToken);
        setUnlocked(true);
        await initNotesForSession(normalized, freshToken, stored.remember);
      } catch (err) {
        if (cancelled) return;
        clearAllDriveStorage();
        setUnlocked(false);
        setToken('');
        if (err instanceof DriveApiError && (err.status === 401 || err.status === 403)) {
          setLoginError('Tu sesión expiró. Ingresa tu contraseña nuevamente.');
        } else if (err instanceof Error) {
          setLoginError(err.message);
        }
      } finally {
        if (!cancelled) {
          setCheckingSession(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [defaultApiUrl, initNotesForSession]);

  // Lifecycle flush hooks: visibilitychange, pagehide, beforeunload
  useEffect(() => {
    if (!unlocked) return;

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        syncQueueRef.current?.flushKeepalive();
      }
    };

    const handlePageHide = () => {
      syncQueueRef.current?.flushKeepalive();
    };

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (syncQueueRef.current?.isDirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [unlocked]);

  const handleLock = useCallback(() => {
    const activeToken = token;
    const activeBase = apiUrl;

    syncQueueRef.current?.dispose();
    syncQueueRef.current = null;

    if (activeToken && activeBase) {
      void logout(activeBase, activeToken, { bestEffort: true });
    }

    clearAllDriveStorage();
    setUnlocked(false);
    setToken('');
    setPassword('');
    setPreviewTarget(null);
    setSearchInput('');
    setActiveSearchQuery('');
    setSearchResults(null);
    setNotesWorkspace(createDefaultWorkspace());
    setActiveNoteId(null);
    setSyncStatus('idle');
    setSyncError(null);
    setStatusMessage(null);
    setErrorMessage(null);
    setLoginError(null);
  }, [apiUrl, token]);

  const handleUnauthorized = useCallback(() => {
    syncQueueRef.current?.dispose();
    syncQueueRef.current = null;
    clearAllDriveStorage();
    setUnlocked(false);
    setToken('');
    setPreviewTarget(null);
    setLoginError('Tu sesión expiró o fue revocada. Ingresa nuevamente.');
  }, []);

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    setSubmittingLogin(true);

    try {
      const { baseUrl: activeBase, token: jwt } = await loginWithFallback(
        apiUrlInput || defaultApiUrl,
        password,
      );

      saveStoredAuth({
        baseUrl: activeBase,
        token: jwt,
        remember: rememberPc,
      });

      setApiUrl(activeBase);
      setApiUrlInput(activeBase);
      setToken(jwt);
      setPassword('');
      setUnlocked(true);

      await initNotesForSession(activeBase, jwt, rememberPc);
    } catch (err) {
      if (err instanceof DriveApiError) {
        if (err.status === 401 || err.status === 403) {
          setLoginError('Contraseña incorrecta.');
        } else if (err.status === 429) {
          setLoginError(
            'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.',
          );
        } else {
          setLoginError(err.message);
        }
      } else {
        setLoginError(
          err instanceof Error
            ? err.message
            : 'No se pudo iniciar sesión en el servidor.',
        );
      }
    } finally {
      setSubmittingLogin(false);
    }
  };

  const handleUpdateNotesWorkspace = useCallback((next: NotesWorkspaceV1) => {
    setNotesWorkspace(next);
    syncQueueRef.current?.scheduleSave(next);
  }, []);

  const handleAddFileToNote = useCallback(
    (file: { path: string; name: string }) => {
      let targetNoteId = activeNoteId;
      let nextWorkspace = notesWorkspace;

      const existingTarget = targetNoteId
        ? notesWorkspace.notes.find((n) => n.id === targetNoteId)
        : notesWorkspace.notes[0];

      if (existingTarget) {
        nextWorkspace = attachLinkedDoc(notesWorkspace, existingTarget.id, {
          path: file.path,
          name: file.name,
        });
        targetNoteId = existingTarget.id;
        showStatus(
          `«${file.name}» vinculado a la nota «${existingTarget.title}».`,
        );
      } else {
        const created = createNote(notesWorkspace, {
          folderId: notesWorkspace.folders[0]?.id ?? 'tramites',
          title: `Ejecución: ${file.name}`,
          linkedDocs: [
            {
              id: `doc_${Date.now().toString(36)}`,
              path: file.path,
              name: file.name,
              label: 'Documento principal',
            },
          ],
          sourceTag: 'manual',
        });
        nextWorkspace = created.workspace;
        targetNoteId = created.note.id;
        showStatus(`Nota «${created.note.title}» creada con «${file.name}».`);
      }

      handleUpdateNotesWorkspace(nextWorkspace);
      setActiveNoteId(targetNoteId);
      if (!isDesktop || viewMode === 'files') {
        setViewMode(isDesktop ? 'split' : 'notes');
      }
    },
    [activeNoteId, notesWorkspace, handleUpdateNotesWorkspace, isDesktop, viewMode, showStatus],
  );

  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchInput.trim();
    if (!q) {
      setActiveSearchQuery('');
      setSearchResults(null);
      return;
    }

    setSearching(true);
    setErrorMessage(null);
    try {
      const results = await searchFiles(apiUrl, token, q);
      setActiveSearchQuery(q);
      setSearchResults(results);
      if (!isDesktop && viewMode === 'notes') {
        setViewMode('files');
      } else if (isDesktop && viewMode === 'notes') {
        setViewMode('split');
      }
    } catch (err) {
      if (err instanceof DriveApiError && err.status === 401) {
        handleUnauthorized();
        return;
      }
      showError(
        err instanceof Error ? err.message : 'Error al buscar en el Drive.',
      );
    } finally {
      setSearching(false);
    }
  };

  const handleClearSearch = useCallback(() => {
    setSearchInput('');
    setActiveSearchQuery('');
    setSearchResults(null);
  }, []);

  const serverHost = useMemo(() => {
    try {
      return new URL(apiUrl).host;
    } catch {
      return apiUrl;
    }
  }, [apiUrl]);

  const effectiveView: WorkspaceView = useMemo(() => {
    if (!isDesktop && viewMode === 'split') {
      return 'files';
    }
    return viewMode;
  }, [isDesktop, viewMode]);

  const externalFileBrowserHref = useMemo(() => {
    try {
      return normalizeBaseUrl(apiUrl);
    } catch {
      return DEFAULT_DRIVE_API_URL;
    }
  }, [apiUrl]);

  if (checkingSession) {
    return (
      <div className="max-w-md mx-auto px-4 py-20">
        <div className="border border-rule-strong bg-surface p-6 rounded-sm text-center space-y-2">
          <p className="font-mono text-xs uppercase tracking-wider text-ink-muted">
            Bóveda Documental · FileBrowser Quantum
          </p>
          <p className="font-editorial text-xl text-ink">
            Verificando sesión activa...
          </p>
        </div>
      </div>
    );
  }

  if (!unlocked) {
    return (
      <div className="max-w-md mx-auto px-4 py-16">
        <div className="border border-rule-strong bg-surface p-6 sm:p-8 rounded-sm space-y-5">
          <div className="border-b border-rule pb-4">
            <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted">
              Ruta Privada · Acceso Rápido
            </p>
            <h1 className="font-editorial text-2xl sm:text-3xl text-ink mt-1">
              Bóveda Documental y Notas
            </h1>
            <p className="text-xs text-ink-secondary mt-1.5">
              Acceso directo a tus archivos, vistas previas e impresión de hojas de ejecución desde cualquier PC.
            </p>
          </div>

          <form onSubmit={handleLoginSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="drive-password-input"
                className="block font-mono text-xs uppercase tracking-wider text-ink-secondary mb-1"
              >
                Contraseña de acceso
              </label>
              <input
                id="drive-password-input"
                data-testid="drive-password-input"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••"
                required
                autoFocus
                className="w-full px-3 py-2 text-sm font-mono border border-rule-strong bg-paper text-ink rounded-xs focus:outline-none focus:border-accent"
              />
            </div>

            <label className="flex items-center gap-2 text-xs text-ink-secondary cursor-pointer select-none">
              <input
                type="checkbox"
                checked={rememberPc}
                onChange={(e) => setRememberPc(e.target.checked)}
                className="accent-accent"
              />
              Mantener sesión en esta PC
            </label>

            <div>
              <button
                type="button"
                onClick={() => setShowServerConfig((v) => !v)}
                className="font-mono text-[11px] uppercase tracking-wider text-ink-muted hover:text-accent cursor-pointer"
              >
                {showServerConfig ? 'Ocultar servidor' : 'Servidor'}
              </button>

              {showServerConfig && (
                <div className="mt-2 border border-rule bg-paper p-3 rounded-xs space-y-1.5">
                  <label
                    htmlFor="drive-server-url"
                    className="block font-mono text-[11px] uppercase tracking-wider text-ink-secondary"
                  >
                    URL FileBrowser Quantum
                  </label>
                  <input
                    id="drive-server-url"
                    type="url"
                    value={apiUrlInput}
                    onChange={(e) => setApiUrlInput(e.target.value)}
                    placeholder={defaultApiUrl}
                    className="w-full px-2.5 py-1.5 text-xs font-mono border border-rule-strong bg-surface text-ink rounded-xs"
                  />
                </div>
              )}
            </div>

            {loginError && (
              <p
                role="alert"
                className="font-mono text-xs text-alert border border-alert bg-alert-soft px-3 py-2 rounded-xs"
              >
                {loginError}
              </p>
            )}

            <button
              type="submit"
              disabled={submittingLogin}
              className="w-full py-2.5 text-xs font-mono uppercase tracking-wider bg-accent text-white hover:bg-accent-hover disabled:opacity-60 transition-colors rounded-xs cursor-pointer"
            >
              {submittingLogin ? 'Verificando...' : 'Ingresar'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div
      data-drive-workspace="true"
      className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-5"
    >
      {/* Barra superior del workspace */}
      <div
        className="border-b border-rule pb-4 space-y-4"
        data-print-hide="true"
      >
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted">
                Espacio Privado · No Indexado
              </span>
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] px-2 py-0.5 border border-course-ci-border bg-ok-soft text-ok rounded-xs">
                <span className="w-1.5 h-1.5 rounded-full bg-ok" aria-hidden="true" />
                Conectado · {serverHost}
              </span>
              <span
                className={`font-mono text-[11px] px-2 py-0.5 border rounded-xs ${
                  syncStatus === 'error'
                    ? 'border-alert bg-alert-soft text-alert'
                    : syncStatus === 'saving' || syncStatus === 'loading'
                      ? 'border-course-m02-border bg-accent-soft text-accent'
                      : 'border-rule bg-surface text-ink-muted'
                }`}
              >
                {syncStatus === 'saving'
                  ? 'Guardando notas...'
                  : syncStatus === 'loading'
                    ? 'Cargando notas...'
                    : syncStatus === 'error'
                      ? 'Error al guardar'
                      : 'Sincronizado'}
              </span>
            </div>
            <h1 className="font-editorial text-2xl sm:text-3xl text-ink mt-1">
              Bóveda Documental &amp; Cuaderno de Ejecución
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <a
              href={externalFileBrowserHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono uppercase tracking-wider border border-rule-strong bg-surface text-ink-secondary hover:text-ink hover:bg-surface-subtle transition-colors rounded-xs"
            >
              Abrir FileBrowser
            </a>
            <button
              type="button"
              onClick={handleLock}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono uppercase tracking-wider border border-rule-strong bg-surface text-alert hover:bg-alert-soft transition-colors rounded-xs cursor-pointer"
            >
              Bloquear
            </button>
          </div>
        </div>

        {/* Switcher de secciones + buscador global */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="tablist"
            aria-label="Secciones de la bóveda"
          >
            <button
              type="button"
              role="tab"
              aria-selected={effectiveView === 'files'}
              onClick={() => setViewMode('files')}
              className={`px-3.5 py-1.5 text-xs font-mono uppercase tracking-wider border rounded-xs transition-colors cursor-pointer ${
                effectiveView === 'files'
                  ? 'border-accent bg-accent text-white'
                  : 'border-rule-strong bg-surface text-ink-secondary hover:text-ink'
              }`}
            >
              Archivos y Carpetas
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={effectiveView === 'notes'}
              onClick={() => setViewMode('notes')}
              className={`px-3.5 py-1.5 text-xs font-mono uppercase tracking-wider border rounded-xs transition-colors cursor-pointer ${
                effectiveView === 'notes'
                  ? 'border-accent bg-accent text-white'
                  : 'border-rule-strong bg-surface text-ink-secondary hover:text-ink'
              }`}
            >
              Notas y Ejecución ({notesWorkspace.notes.length})
            </button>

            {isDesktop && (
              <button
                type="button"
                role="tab"
                aria-selected={effectiveView === 'split'}
                onClick={() => setViewMode('split')}
                className={`px-3.5 py-1.5 text-xs font-mono uppercase tracking-wider border rounded-xs transition-colors cursor-pointer ${
                  effectiveView === 'split'
                    ? 'border-accent bg-accent text-white'
                    : 'border-rule-strong bg-surface text-ink-secondary hover:text-ink'
                }`}
              >
                Vista Dividida
              </button>
            )}
          </div>

          <form
            onSubmit={handleSearchSubmit}
            className="flex items-center gap-1.5 w-full md:w-auto md:min-w-[320px]"
          >
            <input
              type="search"
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value);
                if (e.target.value.trim() === '' && activeSearchQuery) {
                  handleClearSearch();
                }
              }}
              placeholder="Buscar archivo en todo el Drive..."
              aria-label="Buscar archivos en FileBrowser Quantum"
              className="flex-1 px-3 py-1.5 text-xs font-mono border border-rule-strong bg-surface text-ink rounded-xs focus:outline-none focus:border-accent"
            />
            <button
              type="submit"
              disabled={searching}
              className="px-3 py-1.5 text-xs font-mono uppercase tracking-wider border border-accent bg-accent-soft text-accent hover:bg-accent hover:text-white transition-colors rounded-xs cursor-pointer"
            >
              {searching ? '...' : 'Buscar'}
            </button>
          </form>
        </div>

        {/* Avisos de estado / error */}
        {(statusMessage || errorMessage) && (
          <div className="space-y-1.5">
            {statusMessage && (
              <div className="border border-course-ci-border bg-ok-soft px-3.5 py-2 rounded-xs flex items-center justify-between gap-2 text-xs font-mono text-ok">
                <span>{statusMessage}</span>
                <button
                  type="button"
                  onClick={() => setStatusMessage(null)}
                  className="hover:underline cursor-pointer"
                >
                  Cerrar
                </button>
              </div>
            )}
            {errorMessage && (
              <div className="border border-alert bg-alert-soft px-3.5 py-2 rounded-xs flex items-center justify-between gap-2 text-xs font-mono text-alert">
                <span>{errorMessage}</span>
                <button
                  type="button"
                  onClick={() => setErrorMessage(null)}
                  className="hover:underline cursor-pointer"
                >
                  Cerrar
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Grilla principal: Secciones + PreviewPane lateral (desktop) */}
      <div
        className={
          isDesktop && previewTarget
            ? 'grid grid-cols-1 lg:grid-cols-[minmax(0,1.2fr)_minmax(400px,0.85fr)] gap-5 items-start'
            : 'space-y-6'
        }
      >
        <div className="space-y-6 min-w-0">
          {(effectiveView === 'files' || effectiveView === 'split') && (
            <FilesSection
              apiUrl={apiUrl}
              token={token}
              currentPath={currentPath}
              onChangePath={setCurrentPath}
              refreshCounter={filesRefreshCounter}
              searchQuery={activeSearchQuery}
              searchResults={searchResults}
              searching={searching}
              onClearSearch={handleClearSearch}
              activePreviewPath={previewTarget?.path ?? null}
              onPreview={setPreviewTarget}
              onAddToNote={handleAddFileToNote}
              onUnauthorized={handleUnauthorized}
              onStatusMessage={showStatus}
              onErrorMessage={showError}
              onFilesMutated={() => setFilesRefreshCounter((c) => c + 1)}
            />
          )}

          {(effectiveView === 'notes' || effectiveView === 'split') && (
            <NotesSection
              workspace={notesWorkspace}
              onUpdateWorkspace={handleUpdateNotesWorkspace}
              activeNoteId={activeNoteId}
              onSelectNoteId={setActiveNoteId}
              syncStatus={syncStatus}
              syncError={syncError}
              apiUrl={apiUrl}
              token={token}
              activePreviewPath={previewTarget?.path ?? null}
              onPreview={setPreviewTarget}
              onUnauthorized={handleUnauthorized}
              onStatusMessage={showStatus}
              onErrorMessage={showError}
            />
          )}
        </div>

        {previewTarget && (
          <PreviewPane
            target={previewTarget}
            apiUrl={apiUrl}
            token={token}
            isDesktop={isDesktop}
            onClose={() => setPreviewTarget(null)}
            onUnauthorized={handleUnauthorized}
            onStatusMessage={showStatus}
          />
        )}
      </div>
    </div>
  );
}
