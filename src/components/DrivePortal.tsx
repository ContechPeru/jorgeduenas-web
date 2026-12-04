import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
  trashed?: boolean;
}

interface BreadcrumbItem {
  id: string;
  name: string;
}

type ActiveTab = 'free' | 'vps' | 'gdrive';

const AUTH_HASHES = {
  user: 'e31da3e1dfcbfcb999d17e878f0326a12ec5fbff9775d610c37e92f6658bddb9',
  pass: '03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4',
} as const;

async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

interface GoogleTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GoogleTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            callback: (resp: GoogleTokenResponse) => void;
          }) => GoogleTokenClient;
          revoke: (token: string, done?: () => void) => void;
        };
      };
    };
  }
}

const STORAGE_KEYS = {
  authUnlocked: 'jd_drive_unlocked',
  clientId: 'jd_gdrive_client_id',
  rootFolder: 'jd_gdrive_root_folder',
  freeDriveUrl: 'jd_free_drive_url',
  uploadFormUrl: 'jd_free_upload_form_url',
  vpsUrl: 'jd_vps_drive_url',
} as const;

const FOLDER_MIME = 'application/vnd.google-apps.folder';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';

function extractFolderId(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return 'root';
  const match = trimmed.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (match) return match[1];
  const idParam = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idParam) return idParam[1];
  return trimmed;
}

function safeHref(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\u0000-\u001F\u007F]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
  } catch {
    return null;
  }
  return null;
}

function formatBytes(sizeStr?: string): string {
  if (!sizeStr) return '—';
  const bytes = Number(sizeStr);
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('es-PE', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
}

function shortMimeLabel(mimeType: string): string {
  if (mimeType === FOLDER_MIME) return 'CARPETA';
  if (mimeType === 'application/pdf') return 'PDF';
  if (mimeType === 'application/vnd.google-apps.document') return 'G-DOC';
  if (mimeType === 'application/vnd.google-apps.spreadsheet') return 'G-SHEET';
  if (mimeType === 'application/vnd.google-apps.presentation') return 'G-SLIDE';
  if (mimeType.includes('wordprocessingml')) return 'DOCX';
  if (mimeType.includes('spreadsheetml')) return 'XLSX';
  if (mimeType.includes('presentationml')) return 'PPTX';
  if (mimeType.startsWith('image/')) return mimeType.replace('image/', '').toUpperCase();
  if (mimeType.includes('zip') || mimeType.includes('compressed')) return 'ZIP';
  const parts = mimeType.split('/');
  return (parts[1] || parts[0] || 'FILE').slice(0, 8).toUpperCase();
}

function getExportInfo(mimeType: string): { exportMime: string; ext: string } | null {
  switch (mimeType) {
    case 'application/vnd.google-apps.document':
      return {
        exportMime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        ext: '.docx',
      };
    case 'application/vnd.google-apps.spreadsheet':
      return {
        exportMime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        ext: '.xlsx',
      };
    case 'application/vnd.google-apps.presentation':
      return {
        exportMime: 'application/pdf',
        ext: '.pdf',
      };
    default:
      return null;
  }
}

export default function DrivePortal({ defaultClientId = '' }: { defaultClientId?: string }) {
  const [unlocked, setUnlocked] = useState<boolean>(false);
  const [loginDni, setLoginDni] = useState<string>('');
  const [loginPass, setLoginPass] = useState<string>('');
  const [rememberPc, setRememberPc] = useState<boolean>(true);
  const [loginError, setLoginError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>('free');

  // Persisted configuration
  const [clientId, setClientId] = useState<string>(defaultClientId);
  const [rootFolderInput, setRootFolderInput] = useState<string>('root');
  const [freeDriveUrl, setFreeDriveUrl] = useState<string>('');
  const [uploadFormUrl, setUploadFormUrl] = useState<string>('');
  const [vpsUrl, setVpsUrl] = useState<string>('https://drive.jorgeduenas.me');
  const [showConfig, setShowConfig] = useState<boolean>(false);

  // Auth & Drive state
  const [gisReady, setGisReady] = useState<boolean>(false);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [files, setFiles] = useState<DriveFile[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbItem[]>([{ id: 'root', name: 'Mi Unidad' }]);

  // Upload & folder creation
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [uploadProgress, setUploadProgress] = useState<string | null>(null);
  const [newFolderMode, setNewFolderMode] = useState<boolean>(false);
  const [newFolderName, setNewFolderName] = useState<string>('');
  const [confirmTrashId, setConfirmTrashId] = useState<string | null>(null);

  // VPS embed toggle
  const [showVpsEmbed, setShowVpsEmbed] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const currentFolder = breadcrumbs[breadcrumbs.length - 1];

  // Hydrate auth & settings from #cfg= portable link or storage
  useEffect(() => {
    try {
      const sessionAuth = sessionStorage.getItem(STORAGE_KEYS.authUnlocked);
      const localAuth = localStorage.getItem(STORAGE_KEYS.authUnlocked);
      if (sessionAuth === '1' || localAuth === '1') {
        setUnlocked(true);
      }

      const hash = window.location.hash;
      if (hash.startsWith('#cfg=')) {
        const raw = decodeURIComponent(hash.slice(5));
        const decoded = JSON.parse(atob(raw)) as {
          clientId?: string;
          rootFolder?: string;
          freeDriveUrl?: string;
          uploadFormUrl?: string;
          vpsUrl?: string;
        };
        if (decoded.clientId) localStorage.setItem(STORAGE_KEYS.clientId, decoded.clientId);
        if (decoded.rootFolder) localStorage.setItem(STORAGE_KEYS.rootFolder, decoded.rootFolder);
        if (decoded.freeDriveUrl !== undefined) localStorage.setItem(STORAGE_KEYS.freeDriveUrl, decoded.freeDriveUrl);
        if (decoded.uploadFormUrl !== undefined) localStorage.setItem(STORAGE_KEYS.uploadFormUrl, decoded.uploadFormUrl);
        if (decoded.vpsUrl) localStorage.setItem(STORAGE_KEYS.vpsUrl, decoded.vpsUrl);
        window.history.replaceState(null, '', window.location.pathname);
        setStatusMsg('Configuración importada automáticamente en esta PC.');
      }

      const savedClientId = localStorage.getItem(STORAGE_KEYS.clientId);
      const savedRoot = localStorage.getItem(STORAGE_KEYS.rootFolder);
      const savedFree = localStorage.getItem(STORAGE_KEYS.freeDriveUrl);
      const savedUploadForm = localStorage.getItem(STORAGE_KEYS.uploadFormUrl);
      const savedVps = localStorage.getItem(STORAGE_KEYS.vpsUrl);

      if (savedClientId) setClientId(savedClientId);
      if (savedRoot) {
        setRootFolderInput(savedRoot);
        const extracted = extractFolderId(savedRoot);
        setBreadcrumbs([{ id: extracted, name: extracted === 'root' ? 'Mi Unidad' : 'Carpeta Vinculada' }]);
      }
      if (savedFree) setFreeDriveUrl(savedFree);
      if (savedUploadForm) setUploadFormUrl(savedUploadForm);
      if (savedVps) setVpsUrl(savedVps);
    } catch {
      // Ignore storage or malformed hash errors
    }
  }, []);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    try {
      const [uHash, pHash] = await Promise.all([
        sha256Hex(loginDni.trim()),
        sha256Hex(loginPass.trim()),
      ]);
      if (uHash === AUTH_HASHES.user && pHash === AUTH_HASHES.pass) {
        setUnlocked(true);
        sessionStorage.setItem(STORAGE_KEYS.authUnlocked, '1');
        if (rememberPc) {
          localStorage.setItem(STORAGE_KEYS.authUnlocked, '1');
        }
        setLoginPass('');
      } else {
        setLoginError('DNI o contraseña incorrectos.');
      }
    } catch {
      setLoginError('No se pudo verificar el acceso en este navegador.');
    }
  };

  const handleLock = () => {
    setUnlocked(false);
    sessionStorage.removeItem(STORAGE_KEYS.authUnlocked);
    localStorage.removeItem(STORAGE_KEYS.authUnlocked);
  };

  // Load Google Identity Services script
  useEffect(() => {
    if (window.google?.accounts?.oauth2) {
      setGisReady(true);
      return;
    }
    const existing = document.querySelector('script[data-gis-client="true"]');
    if (existing) {
      existing.addEventListener('load', () => setGisReady(true));
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.dataset.gisClient = 'true';
    script.onload = () => setGisReady(true);
    script.onerror = () => setErrorMsg('No se pudo cargar Google Identity Services.');
    document.head.appendChild(script);
  }, []);

  const saveConfig = () => {
    try {
      localStorage.setItem(STORAGE_KEYS.clientId, clientId.trim());
      localStorage.setItem(STORAGE_KEYS.rootFolder, rootFolderInput.trim() || 'root');
      localStorage.setItem(STORAGE_KEYS.freeDriveUrl, freeDriveUrl.trim());
      localStorage.setItem(STORAGE_KEYS.uploadFormUrl, uploadFormUrl.trim());
      localStorage.setItem(STORAGE_KEYS.vpsUrl, vpsUrl.trim() || 'https://drive.jorgeduenas.me');

      const extracted = extractFolderId(rootFolderInput || 'root');
      setBreadcrumbs([{ id: extracted, name: extracted === 'root' ? 'Mi Unidad' : 'Carpeta Vinculada' }]);
      setShowConfig(false);
      setStatusMsg('Configuración guardada en este navegador.');
    } catch {
      setErrorMsg('No se pudo guardar en localStorage.');
    }
  };

  const copyPortableLink = async () => {
    saveConfig();
    const payload = {
      clientId: clientId.trim(),
      rootFolder: rootFolderInput.trim() || 'root',
      freeDriveUrl: freeDriveUrl.trim(),
      uploadFormUrl: uploadFormUrl.trim(),
      vpsUrl: vpsUrl.trim() || 'https://drive.jorgeduenas.me',
    };
    const encoded = btoa(JSON.stringify(payload));
    const url = `${window.location.origin}/drive/#cfg=${encodeURIComponent(encoded)}`;
    try {
      await navigator.clipboard.writeText(url);
      setStatusMsg('Enlace portátil copiado: ábrelo desde cualquier otra PC para entrar directo.');
    } catch {
      setErrorMsg('No se pudo copiar al portapapeles.');
    }
  };

  const fetchFiles = useCallback(
    async (folderId: string, token: string) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
        const fields = encodeURIComponent('files(id,name,mimeType,size,modifiedTime,webViewLink)');
        const orderBy = encodeURIComponent('folder,name');
        const url = `https://www.googleapis.com/drive/v3/files?q=${q}&fields=${fields}&orderBy=${orderBy}&pageSize=100`;

        const res = await fetch(url, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.status === 401) {
          setAccessToken(null);
          throw new Error('Sesión de Google expirada. Vuelve a iniciar sesión.');
        }
        if (!res.ok) {
          const errBody = await res.text();
          throw new Error(`Error Drive API (${res.status}): ${errBody.slice(0, 160)}`);
        }
        const data = (await res.json()) as { files?: DriveFile[] };
        setFiles(data.files ?? []);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Error al listar archivos.');
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (accessToken && currentFolder) {
      fetchFiles(currentFolder.id, accessToken);
    }
  }, [accessToken, currentFolder, fetchFiles]);

  const handleGoogleLogin = () => {
    setErrorMsg(null);
    const trimmedId = clientId.trim();
    if (!trimmedId) {
      setShowConfig(true);
      setErrorMsg('Configura primero tu Google OAuth Client ID en la sección de ajustes.');
      return;
    }
    if (!gisReady || !window.google?.accounts?.oauth2) {
      setErrorMsg('Google Identity Services aún se está cargando. Intenta en un segundo.');
      return;
    }
    const tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: trimmedId,
      scope: DRIVE_SCOPE,
      callback: (resp: GoogleTokenResponse) => {
        if (resp.error || !resp.access_token) {
          setErrorMsg(resp.error_description || resp.error || 'No se obtuvo token de acceso.');
          return;
        }
        setAccessToken(resp.access_token);
        setStatusMsg('Sesión iniciada con Google Drive.');
      },
    });
    tokenClient.requestAccessToken({ prompt: '' });
  };

  const handleGoogleLogout = () => {
    if (accessToken && window.google?.accounts?.oauth2) {
      window.google.accounts.oauth2.revoke(accessToken, () => {});
    }
    setAccessToken(null);
    setFiles([]);
    setStatusMsg('Sesión cerrada.');
  };

  const handleUploadFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || !accessToken) return;
    const total = fileList.length;
    setErrorMsg(null);

    try {
      for (let i = 0; i < total; i += 1) {
        const file = fileList[i];
        setUploadProgress(`Subiendo (${i + 1}/${total}): ${file.name}`);

        const metadata = {
          name: file.name,
          parents: [currentFolder.id],
        };

        const form = new FormData();
        form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
        form.append('file', file);

        const res = await fetch(
          'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name',
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${accessToken}` },
            body: form,
          }
        );

        if (!res.ok) {
          const text = await res.text();
          throw new Error(`Fallo al subir ${file.name} (${res.status}): ${text.slice(0, 140)}`);
        }
      }
      setStatusMsg(`${total === 1 ? 'Archivo subido' : `${total} archivos subidos`} correctamente.`);
      await fetchFiles(currentFolder.id, accessToken);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error durante la carga.');
    } finally {
      setUploadProgress(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newFolderName.trim();
    if (!name || !accessToken) return;
    setErrorMsg(null);

    try {
      const res = await fetch('https://www.googleapis.com/drive/v3/files?fields=id,name', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name,
          mimeType: FOLDER_MIME,
          parents: [currentFolder.id],
        }),
      });
      if (!res.ok) throw new Error(`Error al crear carpeta (${res.status})`);
      setNewFolderName('');
      setNewFolderMode(false);
      setStatusMsg(`Carpeta "${name}" creada.`);
      await fetchFiles(currentFolder.id, accessToken);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo crear la carpeta.');
    }
  };

  const handleDownload = async (file: DriveFile) => {
    if (!accessToken) return;
    setErrorMsg(null);
    setStatusMsg(`Descargando ${file.name}...`);

    try {
      const exportInfo = getExportInfo(file.mimeType);
      const url = exportInfo
        ? `https://www.googleapis.com/drive/v3/files/${file.id}/export?mimeType=${encodeURIComponent(exportInfo.exportMime)}`
        : `https://www.googleapis.com/drive/v3/files/${file.id}?alt=media`;

      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!res.ok) throw new Error(`Error al descargar (${res.status})`);

      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = exportInfo && !file.name.endsWith(exportInfo.ext) ? `${file.name}${exportInfo.ext}` : file.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(blobUrl);
      setStatusMsg(`Descarga iniciada: ${file.name}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al descargar el archivo.');
    }
  };

  const handleTrash = async (file: DriveFile) => {
    if (!accessToken) return;
    setErrorMsg(null);
    try {
      const res = await fetch(`https://www.googleapis.com/drive/v3/files/${file.id}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ trashed: true }),
      });
      if (!res.ok) throw new Error(`No se pudo mover a papelera (${res.status})`);
      setConfirmTrashId(null);
      setStatusMsg(`"${file.name}" movido a la papelera.`);
      await fetchFiles(currentFolder.id, accessToken);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al eliminar.');
    }
  };

  const filteredFiles = useMemo(() => {
    const q = searchQuery
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toLowerCase();
    if (!q) return files;
    return files.filter((f) =>
      f.name
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .includes(q)
    );
  }, [files, searchQuery]);

  const safeFreeUrl = safeHref(freeDriveUrl);
  const safeUploadFormUrl = safeHref(uploadFormUrl);
  const safeVpsUrl = safeHref(vpsUrl);
  const freeFolderId = freeDriveUrl.trim() ? extractFolderId(freeDriveUrl) : '';
  const hasFreeEmbed = Boolean(freeFolderId && freeFolderId !== 'root');

  if (!unlocked) {
    return (
      <div className="max-w-md mx-auto px-4 py-16">
        <div className="border border-rule-strong bg-surface p-6 sm:p-8 rounded-sm space-y-5">
          <div className="border-b border-rule pb-4">
            <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted">
              Ruta Privada · Acceso Rápido
            </p>
            <h1 className="font-editorial text-2xl sm:text-3xl text-ink mt-1">
              Bóveda Documental
            </h1>
            <p className="text-xs text-ink-secondary mt-1.5">
              Ingresa con tu DNI y clave de acceso rápido desde cualquier PC.
            </p>
          </div>

          <form onSubmit={handleUnlock} className="space-y-4">
            <div>
              <label className="block font-mono text-xs uppercase tracking-wider text-ink-secondary mb-1">
                DNI / Usuario
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={loginDni}
                onChange={(e) => setLoginDni(e.target.value)}
                placeholder="Ingresa tu DNI"
                required
                autoFocus
                className="w-full px-3 py-2 text-sm font-mono border border-rule-strong bg-paper text-ink rounded-xs focus:outline-none focus:border-accent"
              />
            </div>

            <div>
              <label className="block font-mono text-xs uppercase tracking-wider text-ink-secondary mb-1">
                Contraseña
              </label>
              <input
                type="password"
                value={loginPass}
                onChange={(e) => setLoginPass(e.target.value)}
                placeholder="••••"
                required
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
              Mantener sesión iniciada en esta PC
            </label>

            {loginError && (
              <p className="font-mono text-xs text-alert border border-alert bg-paper px-3 py-2 rounded-xs">
                {loginError}
              </p>
            )}

            <button
              type="submit"
              className="w-full py-2.5 text-xs font-mono uppercase tracking-wider bg-accent text-white hover:bg-accent-hover transition-colors rounded-xs cursor-pointer"
            >
              Ingresar a Bóveda
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-6">
      {/* Cabecera de Bóveda Privada */}
      <div className="border-b border-rule pb-6 flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
        <div>
          <p className="font-mono text-xs uppercase tracking-[0.12em] text-ink-muted">
            Ruta Privada · No Indexada · Acceso Directo
          </p>
          <h1 className="font-editorial text-3xl sm:text-4xl text-ink mt-1">
            Bóveda Documental &amp; Drive Personal
          </h1>
          <p className="text-sm text-ink-secondary mt-2 max-w-2xl">
            Espacio privado para cargar, descargar y organizar documentos personales desde{' '}
            <span className="font-mono text-ink">jorgeduenas.me/drive/</span>, conectado a Google Drive (OAuth 2.0) y
            a tu servidor privado VPS.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {safeFreeUrl && (
            <a
              href={safeFreeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-mono uppercase tracking-wider border border-accent bg-accent-soft text-accent hover:bg-accent hover:text-white transition-colors rounded-xs"
            >
              Abrir Drive de Libre Acceso
            </a>
          )}
          <button
            type="button"
            onClick={() => setShowConfig((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-mono uppercase tracking-wider border border-rule-strong bg-surface text-ink hover:bg-surface-subtle transition-colors rounded-xs cursor-pointer"
          >
            {showConfig ? 'Cerrar Ajustes' : 'Configurar Vínculos'}
          </button>
          <button
            type="button"
            onClick={handleLock}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-mono uppercase tracking-wider border border-rule bg-surface text-alert hover:bg-surface-subtle transition-colors rounded-xs cursor-pointer"
          >
            Bloquear
          </button>
        </div>
      </div>

      {/* Panel de configuración */}
      {showConfig && (
        <section className="border border-rule-strong bg-surface p-5 rounded-sm space-y-4">
          <div className="flex items-center justify-between border-b border-rule pb-3">
            <h2 className="font-editorial text-xl text-ink">Configuración de Conexión (Guardada en tu Navegador)</h2>
            <span className="font-mono text-[11px] uppercase tracking-wider text-ink-muted">LocalStorage</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block font-mono text-xs uppercase tracking-wider text-ink-secondary mb-1">
                Google OAuth 2.0 Client ID
              </label>
              <input
                type="text"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                placeholder="123456789-xxxx.apps.googleusercontent.com"
                className="w-full px-3 py-2 text-sm font-mono border border-rule-strong bg-paper text-ink rounded-xs focus:outline-none focus:border-accent"
              />
              <p className="text-xs text-ink-muted mt-1">
                En Google Cloud Console agrega <code className="font-mono">https://jorgeduenas.me</code> como origen
                JavaScript autorizado.
              </p>
            </div>

            <div>
              <label className="block font-mono text-xs uppercase tracking-wider text-ink-secondary mb-1">
                Carpeta Raíz en Google Drive (URL o ID)
              </label>
              <input
                type="text"
                value={rootFolderInput}
                onChange={(e) => setRootFolderInput(e.target.value)}
                placeholder="root (toda Mi Unidad) o pega el enlace de tu carpeta"
                className="w-full px-3 py-2 text-sm font-mono border border-rule-strong bg-paper text-ink rounded-xs focus:outline-none focus:border-accent"
              />
            </div>

            <div>
              <label className="block font-mono text-xs uppercase tracking-wider text-ink-secondary mb-1">
                Enlace Directo · Drive de Libre Acceso
              </label>
              <input
                type="url"
                value={freeDriveUrl}
                onChange={(e) => setFreeDriveUrl(e.target.value)}
                placeholder="https://drive.google.com/drive/folders/..."
                className="w-full px-3 py-2 text-sm font-mono border border-rule-strong bg-paper text-ink rounded-xs focus:outline-none focus:border-accent"
              />
            </div>

            <div>
              <label className="block font-mono text-xs uppercase tracking-wider text-ink-secondary mb-1">
                URL Servidor Privado VPS (FileBrowser)
              </label>
              <input
                type="url"
                value={vpsUrl}
                onChange={(e) => setVpsUrl(e.target.value)}
                placeholder="https://drive.jorgeduenas.me"
                className="w-full px-3 py-2 text-sm font-mono border border-rule-strong bg-paper text-ink rounded-xs focus:outline-none focus:border-accent"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block font-mono text-xs uppercase tracking-wider text-ink-secondary mb-1">
                Enlace de Carga Libre (Google Form / Apps Script opcional)
              </label>
              <input
                type="url"
                value={uploadFormUrl}
                onChange={(e) => setUploadFormUrl(e.target.value)}
                placeholder="https://docs.google.com/forms/d/e/.../viewform"
                className="w-full px-3 py-2 text-sm font-mono border border-rule-strong bg-paper text-ink rounded-xs focus:outline-none focus:border-accent"
              />
              <p className="text-xs text-ink-muted mt-1">
                Opcional: si creas un Google Form con pregunta «Subir archivo» vinculado a tu carpeta, cualquiera podrá subir archivos sin OAuth.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={copyPortableLink}
              className="px-4 py-2 text-xs font-mono uppercase tracking-wider border border-accent bg-accent-soft text-accent hover:bg-accent hover:text-white transition-colors rounded-xs cursor-pointer"
            >
              Copiar Enlace Portátil (Otra PC)
            </button>
            <button
              type="button"
              onClick={saveConfig}
              className="px-4 py-2 text-xs font-mono uppercase tracking-wider bg-accent text-white hover:bg-accent-hover transition-colors rounded-xs cursor-pointer"
            >
              Guardar Configuración
            </button>
          </div>
        </section>
      )}

      {/* Selector de Fuente: Drive Libre Acceso, VPS FileBrowser y Google Drive API */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rule pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('free')}
            className={`px-4 py-2 text-xs font-mono uppercase tracking-wider border rounded-xs transition-colors cursor-pointer ${
              activeTab === 'free'
                ? 'border-accent bg-accent text-white'
                : 'border-rule-strong bg-surface text-ink-secondary hover:text-ink'
            }`}
          >
            Drive Libre Acceso
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('vps')}
            className={`px-4 py-2 text-xs font-mono uppercase tracking-wider border rounded-xs transition-colors cursor-pointer ${
              activeTab === 'vps'
                ? 'border-accent bg-accent text-white'
                : 'border-rule-strong bg-surface text-ink-secondary hover:text-ink'
            }`}
          >
            Servidor Privado VPS
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('gdrive')}
            className={`px-4 py-2 text-xs font-mono uppercase tracking-wider border rounded-xs transition-colors cursor-pointer ${
              activeTab === 'gdrive'
                ? 'border-accent bg-accent text-white'
                : 'border-rule-strong bg-surface text-ink-secondary hover:text-ink'
            }`}
          >
            Google Drive API (OAuth)
          </button>
        </div>

        {statusMsg && (
          <p className="font-mono text-xs text-ok bg-ok-soft px-3 py-1.5 rounded-xs border border-rule">
            {statusMsg}
          </p>
        )}
      </div>

      {errorMsg && (
        <div className="border border-alert bg-surface p-3.5 rounded-xs flex items-start justify-between gap-4">
          <p className="text-sm text-alert font-medium">{errorMsg}</p>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="font-mono text-xs uppercase text-ink-muted hover:text-ink cursor-pointer"
          >
            Cerrar
          </button>
        </div>
      )}

      {/* TAB 0: DRIVE DE LIBRE ACCESO (SIN OAUTH NI VERIFICACIÓN) */}
      {activeTab === 'free' && (
        <div className="space-y-5">
          <div className="border border-rule bg-surface p-6 rounded-sm flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="space-y-1">
              <p className="font-mono text-xs uppercase tracking-wider text-ink-muted">
                Carpeta Compartida · Sin Verificación Google Cloud
              </p>
              <h2 className="font-editorial text-2xl text-ink">Drive de Libre Acceso</h2>
              <p className="text-sm text-ink-secondary max-w-2xl">
                Vincula aquí tu carpeta compartida de Google Drive (&ldquo;Cualquier persona con el enlace&rdquo;).
                Podrás ver y descargar archivos directo desde esta página, o abrir la carpeta para subir documentos al
                instante.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {safeFreeUrl && (
                <a
                  href={safeFreeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-4 py-2 text-xs font-mono uppercase tracking-wider bg-accent text-white hover:bg-accent-hover transition-colors rounded-xs"
                >
                  Abrir Carpeta en Drive
                </a>
              )}
              {safeUploadFormUrl && (
                <a
                  href={safeUploadFormUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-4 py-2 text-xs font-mono uppercase tracking-wider border border-accent bg-accent-soft text-accent hover:bg-accent hover:text-white transition-colors rounded-xs"
                >
                  Subir Archivo (Libre)
                </a>
              )}
              <button
                type="button"
                onClick={() => setShowConfig(true)}
                className="px-4 py-2 text-xs font-mono uppercase tracking-wider border border-rule-strong bg-paper text-ink hover:bg-surface-subtle transition-colors rounded-xs cursor-pointer"
              >
                {safeFreeUrl ? 'Cambiar Enlace' : 'Pegar Enlace de Drive'}
              </button>
            </div>
          </div>

          {hasFreeEmbed ? (
            <div className="border border-rule-strong bg-surface rounded-sm overflow-hidden">
              <iframe
                src={`https://drive.google.com/embeddedfolderview?id=${freeFolderId}#list`}
                title="Carpeta de Google Drive de Libre Acceso"
                className="w-full h-[68vh] bg-white"
              />
            </div>
          ) : (
            <div className="border border-dashed border-rule-strong bg-paper p-8 rounded-sm text-center space-y-3">
              <p className="font-mono text-xs uppercase tracking-wider text-ink-muted">
                Aún no hay carpeta vinculada
              </p>
              <p className="text-sm text-ink-secondary max-w-lg mx-auto">
                Pulsa <strong>Pegar Enlace de Drive</strong> y pega el link de tu carpeta de Google Drive (por ejemplo{' '}
                <code className="font-mono">https://drive.google.com/drive/folders/...</code>) para verla embebida
                aquí mismo.
              </p>
            </div>
          )}
        </div>
      )}

      {/* TAB 1: GOOGLE DRIVE */}
      {activeTab === 'gdrive' && (
        <div className="space-y-5">
          {!accessToken ? (
            <div className="border border-rule bg-surface p-8 rounded-sm text-center space-y-4">
              <p className="font-mono text-xs uppercase tracking-wider text-ink-muted">
                Autenticación Segura OAuth 2.0
              </p>
              <h2 className="font-editorial text-2xl text-ink">Conecta tu cuenta de Google Drive</h2>
              <p className="text-sm text-ink-secondary max-w-xl mx-auto">
                Tus archivos no pasan por ningún servidor intermedio ni se exponen públicamente. Al iniciar sesión con tu
                cuenta Google, podrás subir, descargar y organizar documentos directamente desde aquí.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={handleGoogleLogin}
                  className="px-5 py-2.5 text-sm font-medium bg-accent text-white hover:bg-accent-hover transition-colors rounded-xs cursor-pointer"
                >
                  Iniciar Sesión con Google Drive
                </button>
                <button
                  type="button"
                  onClick={() => setShowConfig(true)}
                  className="px-4 py-2.5 text-sm font-medium border border-rule-strong bg-paper text-ink hover:bg-surface-subtle transition-colors rounded-xs cursor-pointer"
                >
                  Configurar Client ID
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Barra de herramientas */}
              <div className="border border-rule bg-surface p-4 rounded-sm flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                {/* Breadcrumbs */}
                <nav className="flex flex-wrap items-center gap-1.5 font-mono text-xs" aria-label="Ruta de carpetas">
                  {breadcrumbs.map((crumb, idx) => (
                    <React.Fragment key={crumb.id}>
                      {idx > 0 && <span className="text-ink-muted">/</span>}
                      <button
                        type="button"
                        onClick={() => setBreadcrumbs((prev) => prev.slice(0, idx + 1))}
                        className={`px-1.5 py-0.5 rounded-xs cursor-pointer ${
                          idx === breadcrumbs.length - 1
                            ? 'font-semibold text-ink bg-surface-subtle'
                            : 'text-accent hover:underline'
                        }`}
                      >
                        {crumb.name}
                      </button>
                    </React.Fragment>
                  ))}
                </nav>

                {/* Acciones */}
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filtrar archivos..."
                    className="px-3 py-1.5 text-xs font-mono border border-rule-strong bg-paper text-ink rounded-xs focus:outline-none focus:border-accent"
                  />
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    className="hidden"
                    onChange={(e) => handleUploadFiles(e.target.files)}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={Boolean(uploadProgress)}
                    className="px-3 py-1.5 text-xs font-mono uppercase tracking-wider bg-accent text-white hover:bg-accent-hover disabled:opacity-50 transition-colors rounded-xs cursor-pointer"
                  >
                    Subir Archivo
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewFolderMode((v) => !v)}
                    className="px-3 py-1.5 text-xs font-mono uppercase tracking-wider border border-rule-strong bg-paper text-ink hover:bg-surface-subtle transition-colors rounded-xs cursor-pointer"
                  >
                    Nueva Carpeta
                  </button>
                  <button
                    type="button"
                    onClick={() => fetchFiles(currentFolder.id, accessToken)}
                    className="px-3 py-1.5 text-xs font-mono uppercase tracking-wider border border-rule bg-paper text-ink-secondary hover:text-ink transition-colors rounded-xs cursor-pointer"
                  >
                    Actualizar
                  </button>
                  <button
                    type="button"
                    onClick={handleGoogleLogout}
                    className="px-3 py-1.5 text-xs font-mono uppercase tracking-wider border border-rule bg-paper text-alert hover:bg-surface-subtle transition-colors rounded-xs cursor-pointer"
                  >
                    Salir
                  </button>
                </div>
              </div>

              {/* Formulario nueva carpeta */}
              {newFolderMode && (
                <form
                  onSubmit={handleCreateFolder}
                  className="border border-rule-strong bg-surface p-3 rounded-xs flex flex-wrap items-center gap-2"
                >
                  <input
                    type="text"
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    placeholder="Nombre de la nueva carpeta"
                    autoFocus
                    className="flex-1 min-w-[200px] px-3 py-1.5 text-sm border border-rule-strong bg-paper text-ink rounded-xs focus:outline-none focus:border-accent"
                  />
                  <button
                    type="submit"
                    className="px-3.5 py-1.5 text-xs font-mono uppercase bg-accent text-white rounded-xs cursor-pointer"
                  >
                    Crear
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewFolderMode(false)}
                    className="px-3 py-1.5 text-xs font-mono uppercase border border-rule text-ink-secondary rounded-xs cursor-pointer"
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
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  handleUploadFiles(e.dataTransfer.files);
                }}
                className={`border border-dashed p-4 rounded-xs text-center transition-colors ${
                  isDragging ? 'border-accent bg-accent-soft' : 'border-rule-strong bg-paper'
                }`}
              >
                <p className="font-mono text-xs text-ink-secondary">
                  {uploadProgress
                    ? uploadProgress
                    : 'Arrastra y suelta documentos aquí para subirlos directamente a la carpeta actual.'}
                </p>
              </div>

              {/* Tabla técnica de archivos */}
              <div className="border border-rule bg-surface rounded-sm overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-rule bg-surface-subtle font-mono text-[11px] uppercase tracking-wider text-ink-muted">
                      <th className="py-2.5 px-4">Tipo</th>
                      <th className="py-2.5 px-4">Nombre</th>
                      <th className="py-2.5 px-4 text-right">Tamaño</th>
                      <th className="py-2.5 px-4 text-right">Modificado</th>
                      <th className="py-2.5 px-4 text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-rule text-sm">
                    {loading ? (
                      <tr>
                        <td colSpan={5} className="py-8 text-center font-mono text-xs text-ink-muted">
                          Cargando archivos desde Google Drive...
                        </td>
                      </tr>
                    ) : filteredFiles.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-8 text-center font-mono text-xs text-ink-muted">
                          No hay documentos en esta carpeta.
                        </td>
                      </tr>
                    ) : (
                      filteredFiles.map((file) => {
                        const isFolder = file.mimeType === FOLDER_MIME;
                        return (
                          <tr key={file.id} className="hover:bg-surface-subtle/60 transition-colors">
                            <td className="py-2.5 px-4 font-mono text-xs text-ink-muted whitespace-nowrap">
                              <span
                                className={`inline-block px-1.5 py-0.5 border rounded-xs ${
                                  isFolder
                                    ? 'border-accent bg-accent-soft text-accent'
                                    : 'border-rule bg-paper text-ink-secondary'
                                }`}
                              >
                                {shortMimeLabel(file.mimeType)}
                              </span>
                            </td>
                            <td className="py-2.5 px-4 font-medium text-ink">
                              {isFolder ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setBreadcrumbs((prev) => [...prev, { id: file.id, name: file.name }])
                                  }
                                  className="text-accent hover:underline text-left cursor-pointer"
                                >
                                  {file.name}
                                </button>
                              ) : (
                                <span>{file.name}</span>
                              )}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono text-xs text-ink-secondary tabular-nums whitespace-nowrap">
                              {isFolder ? '—' : formatBytes(file.size)}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono text-xs text-ink-muted tabular-nums whitespace-nowrap">
                              {formatDate(file.modifiedTime)}
                            </td>
                            <td className="py-2.5 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-2 font-mono text-xs">
                                {!isFolder && (
                                  <button
                                    type="button"
                                    onClick={() => handleDownload(file)}
                                    className="text-accent hover:underline cursor-pointer"
                                  >
                                    Descargar
                                  </button>
                                )}
                                {file.webViewLink && (
                                  <a
                                    href={file.webViewLink}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-ink-secondary hover:text-ink hover:underline"
                                  >
                                    Abrir
                                  </a>
                                )}
                                {confirmTrashId === file.id ? (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => handleTrash(file)}
                                      className="text-alert font-semibold hover:underline cursor-pointer"
                                    >
                                      Confirmar
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmTrashId(null)}
                                      className="text-ink-muted hover:underline cursor-pointer"
                                    >
                                      No
                                    </button>
                                  </>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmTrashId(file.id)}
                                    className="text-ink-muted hover:text-alert cursor-pointer"
                                  >
                                    Eliminar
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 2: SERVIDOR PRIVADO VPS */}
      {activeTab === 'vps' && (
        <div className="space-y-5">
          <div className="border border-rule bg-surface p-6 rounded-sm flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div className="space-y-1">
              <p className="font-mono text-xs uppercase tracking-wider text-ink-muted">
                Almacenamiento Propio · VPS Hostinger
              </p>
              <h2 className="font-editorial text-2xl text-ink">FileBrowser Privado ({safeVpsUrl ?? vpsUrl})</h2>
              <p className="text-sm text-ink-secondary max-w-2xl">
                Gestor de archivos independiente alojado en tu propio servidor Docker con usuario y contraseña propios,
                sin límites de cuota externa.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {safeVpsUrl && (
                <a
                  href={safeVpsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-4 py-2 text-xs font-mono uppercase tracking-wider bg-accent text-white hover:bg-accent-hover transition-colors rounded-xs"
                >
                  Abrir Servidor Privado
                </a>
              )}
              <button
                type="button"
                onClick={() => setShowVpsEmbed((v) => !v)}
                className="px-4 py-2 text-xs font-mono uppercase tracking-wider border border-rule-strong bg-paper text-ink hover:bg-surface-subtle transition-colors rounded-xs cursor-pointer"
              >
                {showVpsEmbed ? 'Ocultar Vista Integrada' : 'Vista Integrada'}
              </button>
            </div>
          </div>

          {showVpsEmbed && safeVpsUrl && (
            <div className="border border-rule-strong bg-surface rounded-sm overflow-hidden">
              <iframe
                src={safeVpsUrl}
                title="FileBrowser Privado VPS"
                className="w-full h-[72vh] bg-white"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
