import type {
  DriveErrorCode,
  DrivePatchAction,
  DriveResource,
  DriveSearchItem,
  DriveStoredAuth,
  DriveWriteRawOptions,
  UploadProgressCallback,
} from './types.ts';

export const DRIVE_SOURCE = 'files';
export const DEFAULT_DRIVE_API_URL = 'https://drive.jorgeduenas.me';
export const FALLBACK_DRIVE_API_URL = 'https://drive.34-45-106-192.sslip.io';
export const KEEPALIVE_MAX_BYTES = 60 * 1024; // 60 KB safe ceiling for fetch keepalive

export const DRIVE_STORAGE_KEYS = {
  token: 'jd_fb_token_v1',
  url: 'jd_fb_url_v1',
  remember: 'jd_fb_remember_v1',
  notesCache: 'jd_notes_cache_v1',
} as const;

export interface DriveRequestOptions {
  fetchFn?: typeof fetch;
  signal?: AbortSignal;
}

export interface DriveUploadOptions {
  xhrFactory?: () => XMLHttpRequest;
  signal?: AbortSignal;
}

export class DriveApiError extends Error {
  readonly status: number;
  readonly code: DriveErrorCode;
  readonly details?: string;

  constructor(
    message: string,
    opts: { status: number; code: DriveErrorCode; details?: string },
  ) {
    super(message);
    this.name = 'DriveApiError';
    this.status = opts.status;
    this.code = opts.code;
    this.details = opts.details;
  }
}

export function normalizeBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\u0000-\u001F\u007F]/.test(trimmed)) {
    throw new DriveApiError('URL del servidor inválida.', {
      status: 0,
      code: 'NETWORK',
    });
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new DriveApiError('URL del servidor inválida.', {
      status: 0,
      code: 'NETWORK',
    });
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new DriveApiError('El servidor debe usar protocolo http o https.', {
      status: 0,
      code: 'NETWORK',
    });
  }
  return parsed.origin + parsed.pathname.replace(/\/+$/, '');
}

export function normalizeDrivePath(rawPath: string): string {
  const cleaned = rawPath.replace(/\\/g, '/').trim();
  if (!cleaned || cleaned === '/') {
    return '/';
  }
  const segments = cleaned
    .split('/')
    .filter((seg) => seg.length > 0 && seg !== '.');
  const resolved: string[] = [];
  for (const seg of segments) {
    if (seg === '..') {
      resolved.pop();
    } else {
      resolved.push(seg);
    }
  }
  return resolved.length === 0 ? '/' : `/${resolved.join('/')}`;
}

export function joinDrivePath(parentPath: string, childName: string): string {
  const base = normalizeDrivePath(parentPath);
  const cleanChild = childName.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!cleanChild) {
    return base;
  }
  return normalizeDrivePath(base === '/' ? `/${cleanChild}` : `${base}/${cleanChild}`);
}

export function getParentDrivePath(rawPath: string): string {
  const norm = normalizeDrivePath(rawPath);
  if (norm === '/') {
    return '/';
  }
  const idx = norm.lastIndexOf('/');
  return idx <= 0 ? '/' : norm.slice(0, idx);
}

export function buildDirectAuthUrl(
  baseUrl: string,
  filePath: string,
  token: string,
  options?: {
    endpoint?: 'download' | 'view' | 'preview';
    inline?: boolean;
    viewToken?: string;
    size?: 'small' | 'large';
  },
): string {
  const base = normalizeBaseUrl(baseUrl);
  const normPath = normalizeDrivePath(filePath);
  const endpoint = options?.endpoint ?? 'download';

  if (endpoint === 'preview') {
    const size = options?.size ?? 'large';
    return (
      `${base}/api/resources/preview?source=${DRIVE_SOURCE}` +
      `&path=${encodeURIComponent(normPath)}` +
      `&size=${encodeURIComponent(size)}` +
      `&auth=${encodeURIComponent(token)}`
    );
  }

  if (endpoint === 'view') {
    const vt = options?.viewToken
      ? `&viewToken=${encodeURIComponent(options.viewToken)}`
      : '';
    return (
      `${base}/api/resources/view?source=${DRIVE_SOURCE}` +
      `&file=${encodeURIComponent(normPath)}` +
      vt +
      `&auth=${encodeURIComponent(token)}`
    );
  }

  const inline = options?.inline ? 'true' : 'false';
  return (
    `${base}/api/resources/download?source=${DRIVE_SOURCE}` +
    `&file=${encodeURIComponent(normPath)}` +
    `&inline=${inline}` +
    `&auth=${encodeURIComponent(token)}`
  );
}

function getSafeStorage(kind: 'session' | 'local'): Storage | null {
  try {
    if (typeof globalThis === 'undefined') return null;
    const storage =
      kind === 'session' ? globalThis.sessionStorage : globalThis.localStorage;
    return storage ?? null;
  } catch {
    return null;
  }
}

export function readStoredAuth(): DriveStoredAuth | null {
  const session = getSafeStorage('session');
  const local = getSafeStorage('local');

  const localToken = local?.getItem(DRIVE_STORAGE_KEYS.token)?.trim() ?? '';
  const localUrl = local?.getItem(DRIVE_STORAGE_KEYS.url)?.trim() ?? '';
  const localRemember = local?.getItem(DRIVE_STORAGE_KEYS.remember) === '1';

  if (localToken) {
    return {
      token: localToken,
      baseUrl: localUrl || DEFAULT_DRIVE_API_URL,
      remember: localRemember || true,
    };
  }

  const sessionToken = session?.getItem(DRIVE_STORAGE_KEYS.token)?.trim() ?? '';
  const sessionUrl = session?.getItem(DRIVE_STORAGE_KEYS.url)?.trim() ?? '';
  if (sessionToken) {
    return {
      token: sessionToken,
      baseUrl: sessionUrl || DEFAULT_DRIVE_API_URL,
      remember: false,
    };
  }

  return null;
}

export function readStoredBaseUrl(fallback = DEFAULT_DRIVE_API_URL): string {
  const session = getSafeStorage('session');
  const local = getSafeStorage('local');
  const url =
    session?.getItem(DRIVE_STORAGE_KEYS.url)?.trim() ||
    local?.getItem(DRIVE_STORAGE_KEYS.url)?.trim();
  return url || fallback;
}

export function saveStoredAuth(auth: DriveStoredAuth): void {
  const session = getSafeStorage('session');
  const local = getSafeStorage('local');
  const normalizedUrl = normalizeBaseUrl(auth.baseUrl);

  try {
    session?.setItem(DRIVE_STORAGE_KEYS.token, auth.token);
    session?.setItem(DRIVE_STORAGE_KEYS.url, normalizedUrl);
    session?.setItem(DRIVE_STORAGE_KEYS.remember, auth.remember ? '1' : '0');
  } catch {
    // Ignore storage quota / private mode restrictions
  }

  try {
    if (auth.remember) {
      local?.setItem(DRIVE_STORAGE_KEYS.token, auth.token);
      local?.setItem(DRIVE_STORAGE_KEYS.url, normalizedUrl);
      local?.setItem(DRIVE_STORAGE_KEYS.remember, '1');
    } else {
      local?.removeItem(DRIVE_STORAGE_KEYS.token);
      local?.removeItem(DRIVE_STORAGE_KEYS.url);
      local?.removeItem(DRIVE_STORAGE_KEYS.remember);
      local?.removeItem(DRIVE_STORAGE_KEYS.notesCache);
    }
  } catch {
    // Ignore storage restrictions
  }
}

export function clearAllDriveStorage(): void {
  const session = getSafeStorage('session');
  const local = getSafeStorage('local');
  for (const key of Object.values(DRIVE_STORAGE_KEYS)) {
    try {
      session?.removeItem(key);
    } catch {
      // Ignore
    }
    try {
      local?.removeItem(key);
    } catch {
      // Ignore
    }
  }
}

function getFetch(opts?: DriveRequestOptions): typeof fetch {
  const fn = opts?.fetchFn ?? globalThis.fetch;
  if (typeof fn !== 'function') {
    throw new DriveApiError('Fetch API no disponible en este entorno.', {
      status: 0,
      code: 'NETWORK',
    });
  }
  return fn;
}

async function mapHttpError(res: Response, contextMessage?: string): Promise<DriveApiError> {
  let details = '';
  try {
    details = (await res.text()).trim();
  } catch {
    details = '';
  }

  if (res.status === 401) {
    return new DriveApiError(
      contextMessage ?? 'Sesión expirada o credenciales inválidas.',
      { status: 401, code: 'UNAUTHORIZED', details },
    );
  }
  if (res.status === 403) {
    return new DriveApiError(contextMessage ?? 'Acceso denegado.', {
      status: 403,
      code: 'FORBIDDEN',
      details,
    });
  }
  if (res.status === 429) {
    return new DriveApiError(
      'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.',
      { status: 429, code: 'RATE_LIMITED', details },
    );
  }
  if (res.status === 404) {
    return new DriveApiError('Recurso no encontrado.', {
      status: 404,
      code: 'NOT_FOUND',
      details,
    });
  }
  if (res.status === 409) {
    return new DriveApiError('El recurso ya existe.', {
      status: 409,
      code: 'CONFLICT',
      details,
    });
  }

  return new DriveApiError(
    `Error del servidor (${res.status})${details ? `: ${details}` : '.'}`,
    { status: res.status, code: 'HTTP_ERROR', details },
  );
}

async function safeFetch(
  fetchFn: typeof fetch,
  input: string,
  init: RequestInit,
): Promise<Response> {
  try {
    return await fetchFn(input, init);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new DriveApiError('Operación cancelada.', {
        status: 0,
        code: 'ABORTED',
      });
    }
    throw new DriveApiError(
      'No se pudo conectar con el servidor de archivos. Verifica CORS, TLS o tu conexión.',
      {
        status: 0,
        code: 'NETWORK',
        details: err instanceof Error ? err.message : String(err),
      },
    );
  }
}

export async function login(
  baseUrl: string,
  password: string,
  opts?: DriveRequestOptions & { username?: string },
): Promise<string> {
  const base = normalizeBaseUrl(baseUrl);
  const username = opts?.username ?? 'admin';
  const url = `${base}/api/auth/login?username=${encodeURIComponent(username)}`;
  const res = await safeFetch(getFetch(opts), url, {
    method: 'POST',
    headers: {
      'X-Password': encodeURIComponent(password),
    },
    signal: opts?.signal,
  });

  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      throw await mapHttpError(res, 'Contraseña incorrecta.');
    }
    throw await mapHttpError(res);
  }

  const token = (await res.text()).trim();
  if (!token) {
    throw new DriveApiError('El servidor no devolvió un token de sesión.', {
      status: res.status,
      code: 'HTTP_ERROR',
    });
  }
  return token;
}

/**
 * Attempts login against `primaryUrl`, falling back automatically to
 * `FALLBACK_DRIVE_API_URL` when the default custom domain fails with a network/DNS error.
 */
export async function loginWithFallback(
  primaryUrl: string,
  password: string,
  opts?: DriveRequestOptions & { username?: string; fallbackUrl?: string },
): Promise<{ baseUrl: string; token: string }> {
  const base = normalizeBaseUrl(primaryUrl);
  const fallback = normalizeBaseUrl(opts?.fallbackUrl ?? FALLBACK_DRIVE_API_URL);

  try {
    const token = await login(base, password, opts);
    return { baseUrl: base, token };
  } catch (err) {
    if (
      base === DEFAULT_DRIVE_API_URL &&
      fallback !== base &&
      err instanceof DriveApiError &&
      err.code === 'NETWORK'
    ) {
      const token = await login(fallback, password, opts);
      return { baseUrl: fallback, token };
    }
    throw err;
  }
}

export async function renewToken(
  baseUrl: string,
  token: string,
  opts?: DriveRequestOptions,
): Promise<string> {
  const base = normalizeBaseUrl(baseUrl);
  const res = await safeFetch(getFetch(opts), `${base}/api/auth/renew`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
    },
    signal: opts?.signal,
  });

  if (!res.ok) {
    throw await mapHttpError(res);
  }

  const renewed = (await res.text()).trim();
  return renewed || token;
}

export async function logout(
  baseUrl: string,
  token: string,
  opts?: DriveRequestOptions & { bestEffort?: boolean },
): Promise<void> {
  const base = normalizeBaseUrl(baseUrl);
  try {
    const res = await safeFetch(getFetch(opts), `${base}/api/auth/logout`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
      },
      signal: opts?.signal,
    });
    if (!res.ok && res.status !== 401 && res.status !== 204) {
      if (opts?.bestEffort === false) {
        throw await mapHttpError(res);
      }
    }
  } catch (err) {
    if (opts?.bestEffort === false) {
      throw err;
    }
  }
}

export async function listDirectory(
  baseUrl: string,
  token: string,
  path = '/',
  opts?: DriveRequestOptions & { content?: boolean },
): Promise<DriveResource> {
  const base = normalizeBaseUrl(baseUrl);
  const normPath = normalizeDrivePath(path);
  const contentParam = opts?.content ? '&content=true' : '';
  const url = `${base}/api/resources?source=${DRIVE_SOURCE}&path=${encodeURIComponent(normPath)}${contentParam}`;

  const res = await safeFetch(getFetch(opts), url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
    },
    signal: opts?.signal,
  });

  if (!res.ok) {
    throw await mapHttpError(res);
  }

  return (await res.json()) as DriveResource;
}

export async function createFolder(
  baseUrl: string,
  token: string,
  path: string,
  opts?: DriveRequestOptions & { ignoreConflict?: boolean },
): Promise<void> {
  const base = normalizeBaseUrl(baseUrl);
  const normPath = normalizeDrivePath(path);
  const url = `${base}/api/resources?source=${DRIVE_SOURCE}&path=${encodeURIComponent(normPath)}&isDir=true`;

  const res = await safeFetch(getFetch(opts), url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
    },
    signal: opts?.signal,
  });

  if (res.status === 409 && opts?.ignoreConflict) {
    return;
  }
  if (!res.ok) {
    throw await mapHttpError(res);
  }
}

export function uploadFile(
  baseUrl: string,
  token: string,
  fullPath: string,
  fileOrBlob: Blob,
  onProgress?: UploadProgressCallback,
  opts?: DriveUploadOptions,
): Promise<void> {
  const base = normalizeBaseUrl(baseUrl);
  const normPath = normalizeDrivePath(fullPath);
  const url = `${base}/api/resources?source=${DRIVE_SOURCE}&path=${encodeURIComponent(normPath)}&override=true`;

  return new Promise((resolve, reject) => {
    const xhr = opts?.xhrFactory ? opts.xhrFactory() : new XMLHttpRequest();
    let settled = false;

    const cleanupAbort = () => {
      if (opts?.signal) {
        opts.signal.removeEventListener('abort', handleAbort);
      }
    };

    const fail = (err: DriveApiError) => {
      if (settled) return;
      settled = true;
      cleanupAbort();
      reject(err);
    };

    const succeed = () => {
      if (settled) return;
      settled = true;
      cleanupAbort();
      resolve();
    };

    const handleAbort = () => {
      try {
        xhr.abort();
      } catch {
        // Ignore
      }
      fail(new DriveApiError('Subida cancelada.', { status: 0, code: 'ABORTED' }));
    };

    if (opts?.signal) {
      if (opts.signal.aborted) {
        handleAbort();
        return;
      }
      opts.signal.addEventListener('abort', handleAbort, { once: true });
    }

    xhr.open('POST', url, true);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    if (fileOrBlob.type) {
      xhr.setRequestHeader('Content-Type', fileOrBlob.type);
    }

    if (xhr.upload && onProgress) {
      xhr.upload.onprogress = (ev: ProgressEvent) => {
        const total = ev.lengthComputable && ev.total > 0 ? ev.total : fileOrBlob.size;
        const percent = total > 0 ? Math.min(100, Math.round((ev.loaded / total) * 100)) : 0;
        onProgress({
          loaded: ev.loaded,
          total,
          percent,
        });
      };
    }

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        if (onProgress) {
          onProgress({
            loaded: fileOrBlob.size,
            total: fileOrBlob.size,
            percent: 100,
          });
        }
        succeed();
        return;
      }

      const details = (xhr.responseText || '').trim();
      if (xhr.status === 401) {
        fail(
          new DriveApiError('Sesión expirada. Vuelve a iniciar sesión.', {
            status: 401,
            code: 'UNAUTHORIZED',
            details,
          }),
        );
      } else if (xhr.status === 403) {
        fail(
          new DriveApiError('Permisos insuficientes para subir este archivo.', {
            status: 403,
            code: 'FORBIDDEN',
            details,
          }),
        );
      } else if (xhr.status === 429) {
        fail(
          new DriveApiError(
            'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.',
            { status: 429, code: 'RATE_LIMITED', details },
          ),
        );
      } else {
        fail(
          new DriveApiError(`Error al subir archivo (${xhr.status}).`, {
            status: xhr.status,
            code: 'HTTP_ERROR',
            details,
          }),
        );
      }
    };

    xhr.onerror = () => {
      fail(
        new DriveApiError('Error de red al subir el archivo.', {
          status: 0,
          code: 'NETWORK',
        }),
      );
    };

    xhr.onabort = () => {
      fail(
        new DriveApiError('Subida cancelada.', {
          status: 0,
          code: 'ABORTED',
        }),
      );
    };

    xhr.send(fileOrBlob);
  });
}

function measurePayloadBytes(content: string | Blob | ArrayBuffer | Uint8Array): number {
  if (typeof content === 'string') {
    return new TextEncoder().encode(content).byteLength;
  }
  if (typeof Blob !== 'undefined' && content instanceof Blob) {
    return content.size;
  }
  return content.byteLength;
}

export async function writeRawFile(
  baseUrl: string,
  token: string,
  fullPath: string,
  content: string | Blob | ArrayBuffer | Uint8Array,
  options?: DriveWriteRawOptions & DriveRequestOptions,
): Promise<void> {
  const base = normalizeBaseUrl(baseUrl);
  const normPath = normalizeDrivePath(fullPath);
  const override = options?.override ?? true;
  const url = `${base}/api/resources?source=${DRIVE_SOURCE}&path=${encodeURIComponent(normPath)}&override=${override ? 'true' : 'false'}`;

  const byteLength = measurePayloadBytes(content);
  const useKeepalive = Boolean(options?.keepalive && byteLength <= KEEPALIVE_MAX_BYTES);

  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (options?.contentType) {
    headers['Content-Type'] = options.contentType;
  } else if (typeof content === 'string') {
    headers['Content-Type'] = 'text/plain; charset=utf-8';
  }

  const res = await safeFetch(getFetch(options), url, {
    method: 'POST',
    headers,
    body: content as BodyInit,
    keepalive: useKeepalive,
    signal: options?.signal,
  });

  if (!res.ok) {
    throw await mapHttpError(res);
  }
}

async function fetchDownloadResponse(
  baseUrl: string,
  token: string,
  filePath: string,
  inline: boolean,
  opts?: DriveRequestOptions,
): Promise<Response> {
  const base = normalizeBaseUrl(baseUrl);
  const normPath = normalizeDrivePath(filePath);
  const url =
    `${base}/api/resources/download?source=${DRIVE_SOURCE}` +
    `&file=${encodeURIComponent(normPath)}` +
    `&inline=${inline ? 'true' : 'false'}`;

  const res = await safeFetch(getFetch(opts), url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
    },
    signal: opts?.signal,
  });

  if (!res.ok) {
    throw await mapHttpError(res);
  }
  return res;
}

export async function downloadRawBlob(
  baseUrl: string,
  token: string,
  filePath: string,
  inline = false,
  opts?: DriveRequestOptions,
): Promise<Blob> {
  const res = await fetchDownloadResponse(baseUrl, token, filePath, inline, opts);
  return await res.blob();
}

export async function downloadText(
  baseUrl: string,
  token: string,
  filePath: string,
  opts?: DriveRequestOptions,
): Promise<string> {
  const res = await fetchDownloadResponse(baseUrl, token, filePath, true, opts);
  return await res.text();
}

export async function downloadArrayBuffer(
  baseUrl: string,
  token: string,
  filePath: string,
  opts?: DriveRequestOptions,
): Promise<ArrayBuffer> {
  const res = await fetchDownloadResponse(baseUrl, token, filePath, false, opts);
  return await res.arrayBuffer();
}

export async function renameOrMove(
  baseUrl: string,
  token: string,
  fromPath: string,
  toPath: string,
  action: DrivePatchAction,
  opts?: DriveRequestOptions & { overwrite?: boolean; rename?: boolean },
): Promise<void> {
  const base = normalizeBaseUrl(baseUrl);
  const body = JSON.stringify({
    action,
    items: [
      {
        fromSource: DRIVE_SOURCE,
        fromPath: normalizeDrivePath(fromPath),
        toSource: DRIVE_SOURCE,
        toPath: normalizeDrivePath(toPath),
      },
    ],
    overwrite: opts?.overwrite ?? false,
    rename: opts?.rename ?? false,
  });

  const res = await safeFetch(getFetch(opts), `${base}/api/resources`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body,
    signal: opts?.signal,
  });

  if (!res.ok) {
    throw await mapHttpError(res);
  }
}

export async function deleteResource(
  baseUrl: string,
  token: string,
  path: string,
  opts?: DriveRequestOptions,
): Promise<void> {
  const base = normalizeBaseUrl(baseUrl);
  const normPath = normalizeDrivePath(path);
  const url = `${base}/api/resources?source=${DRIVE_SOURCE}&path=${encodeURIComponent(normPath)}`;

  const res = await safeFetch(getFetch(opts), url, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
    },
    signal: opts?.signal,
  });

  if (!res.ok) {
    throw await mapHttpError(res);
  }
}

export async function searchFiles(
  baseUrl: string,
  token: string,
  query: string,
  opts?: DriveRequestOptions,
): Promise<DriveSearchItem[]> {
  const base = normalizeBaseUrl(baseUrl);
  const url = `${base}/api/tools/search?sources=${DRIVE_SOURCE}&query=${encodeURIComponent(query.trim())}`;

  const res = await safeFetch(getFetch(opts), url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
    },
    signal: opts?.signal,
  });

  if (!res.ok) {
    throw await mapHttpError(res);
  }

  const data = (await res.json()) as unknown;
  if (Array.isArray(data)) {
    return data as DriveSearchItem[];
  }
  if (
    data &&
    typeof data === 'object' &&
    'items' in data &&
    Array.isArray((data as { items: unknown }).items)
  ) {
    return (data as { items: DriveSearchItem[] }).items;
  }
  return [];
}
