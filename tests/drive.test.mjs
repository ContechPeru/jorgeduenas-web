import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { register, stripTypeScriptTypes } from 'node:module';

// Allow running via plain `node --test tests/drive.test.mjs` as well as
// `node --experimental-strip-types --test tests/drive.test.mjs` on Node 22.16+.
if (!process.execArgv.includes('--experimental-strip-types')) {
  const loaderSource = `
    import { readFile } from 'node:fs/promises';
    import { stripTypeScriptTypes } from 'node:module';
    import { fileURLToPath } from 'node:url';

    export async function load(url, context, nextLoad) {
      if (url.endsWith('.ts') && !url.includes('/node_modules/')) {
        const source = await readFile(fileURLToPath(url), 'utf8');
        const stripped = stripTypeScriptTypes(source, { mode: 'strip', sourceUrl: url });
        return { format: 'module', shortCircuit: true, source: stripped };
      }
      return nextLoad(url, context);
    }
  `;
  register(`data:text/javascript;base64,${Buffer.from(loaderSource).toString('base64')}`);
}
// Keep stripTypeScriptTypes referenced to verify availability
assert.equal(typeof stripTypeScriptTypes, 'function');

const client = await import('../src/lib/drive/client.ts');
const notes = await import('../src/lib/drive/notes.ts');
const preview = await import('../src/lib/drive/preview.ts');

function createMockStorage() {
  const map = new Map();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    key(i) {
      return Array.from(map.keys())[i] ?? null;
    },
    removeItem(key) {
      map.delete(key);
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
  };
}

function mockFetchResponse({ status = 200, body = '', headers = {} } = {}) {
  const textBody = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    async text() {
      return textBody;
    },
    async json() {
      return typeof body === 'string' ? JSON.parse(body) : body;
    },
    async blob() {
      return new Blob([textBody]);
    },
    async arrayBuffer() {
      return new TextEncoder().encode(textBody).buffer;
    },
  };
}

describe('FileBrowser Quantum client (client.ts)', () => {
  let prevSession;
  let prevLocal;

  beforeEach(() => {
    prevSession = globalThis.sessionStorage;
    prevLocal = globalThis.localStorage;
    Object.defineProperty(globalThis, 'sessionStorage', {
      value: createMockStorage(),
      configurable: true,
    });
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMockStorage(),
      configurable: true,
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'sessionStorage', {
      value: prevSession,
      configurable: true,
    });
    Object.defineProperty(globalThis, 'localStorage', {
      value: prevLocal,
      configurable: true,
    });
  });

  it('normalizes and joins Drive paths safely', () => {
    assert.equal(client.normalizeDrivePath(''), '/');
    assert.equal(client.normalizeDrivePath('///'), '/');
    assert.equal(client.normalizeDrivePath('tramites\\doc.pdf/'), '/tramites/doc.pdf');
    assert.equal(client.normalizeDrivePath('/a/b/../c/./d'), '/a/c/d');
    assert.equal(client.joinDrivePath('/', 'tramites'), '/tramites');
    assert.equal(client.joinDrivePath('/tramites/', '/solicitud 01.pdf'), '/tramites/solicitud 01.pdf');
    assert.equal(client.getParentDrivePath('/tramites/solicitud.pdf'), '/tramites');
    assert.equal(client.getParentDrivePath('/tramites'), '/');
    assert.equal(client.getParentDrivePath('/'), '/');
  });

  it('rejects unsafe base URLs and builds direct auth URLs', () => {
    assert.throws(() => client.normalizeBaseUrl('javascript:alert(1)'));
    assert.equal(
      client.normalizeBaseUrl('https://drive.jorgeduenas.me/'),
      'https://drive.jorgeduenas.me',
    );

    const dlUrl = client.buildDirectAuthUrl(
      'https://drive.jorgeduenas.me',
      '/tramites/solicitud #1.pdf',
      'jwt-123',
      { inline: true },
    );
    assert.equal(
      dlUrl,
      'https://drive.jorgeduenas.me/api/resources/download?source=files&file=%2Ftramites%2Fsolicitud%20%231.pdf&inline=true&auth=jwt-123',
    );
  });

  it('sends login POST with X-Password encoded header and handles 401/429/network', async () => {
    const calls = [];
    const fetchMock = async (url, init) => {
      calls.push({ url, init });
      return mockFetchResponse({ status: 200, body: 'jwt.token.abc\n' });
    };

    const token = await client.login(
      'https://drive.jorgeduenas.me/',
      '111111#%',
      { fetchFn: fetchMock },
    );
    assert.equal(token, 'jwt.token.abc');
    assert.equal(calls.length, 1);
    assert.equal(
      calls[0].url,
      'https://drive.jorgeduenas.me/api/auth/login?username=admin',
    );
    assert.equal(calls[0].init.method, 'POST');
    assert.equal(calls[0].init.headers['X-Password'], encodeURIComponent('111111#%'));
    assert.equal(calls[0].init.body, undefined);

    await assert.rejects(
      () =>
        client.login('https://drive.jorgeduenas.me', 'wrong', {
          fetchFn: async () => mockFetchResponse({ status: 401, body: 'unauthorized' }),
        }),
      (err) => err instanceof client.DriveApiError && err.code === 'UNAUTHORIZED' && err.message === 'Contraseña incorrecta.',
    );

    await assert.rejects(
      () =>
        client.login('https://drive.jorgeduenas.me', 'wrong', {
          fetchFn: async () => mockFetchResponse({ status: 429, body: 'too many' }),
        }),
      (err) => err instanceof client.DriveApiError && err.code === 'RATE_LIMITED',
    );

    await assert.rejects(
      () =>
        client.login('https://drive.jorgeduenas.me', '111111', {
          fetchFn: async () => {
            throw new TypeError('Failed to fetch');
          },
        }),
      (err) => err instanceof client.DriveApiError && err.code === 'NETWORK',
    );
  });

  it('performs renewToken, logout, listDirectory, createFolder, renameOrMove, deleteResource, searchFiles', async () => {
    const calls = [];
    const fetchMock = async (url, init) => {
      calls.push({ url, init });
      if (url.includes('/api/auth/renew')) {
        return mockFetchResponse({ status: 200, body: 'jwt.renewed' });
      }
      if (url.includes('/api/resources?source=files&path=%2Ftramites&isDir=true')) {
        return mockFetchResponse({ status: 409, body: 'exists' });
      }
      if (url.includes('/api/resources?source=files&path=%2Ftramites')) {
        return mockFetchResponse({
          status: 200,
          body: {
            name: 'tramites',
            path: '/tramites',
            size: 0,
            type: 'directory',
            modified: '2026-12-07T12:00:00Z',
            hasPreview: false,
            folders: [],
            files: [{ name: 'acta.pdf', size: 1200, modified: '2026-12-07T12:00:00Z', type: 'application/pdf' }],
          },
        });
      }
      if (url.includes('/api/tools/search')) {
        return mockFetchResponse({
          status: 200,
          body: [{ path: '/tramites/acta.pdf', type: 'application/pdf', size: 1200 }],
        });
      }
      return mockFetchResponse({ status: 200, body: '' });
    };

    const renewed = await client.renewToken('https://drive.jorgeduenas.me', 'jwt-1', { fetchFn: fetchMock });
    assert.equal(renewed, 'jwt.renewed');

    const listing = await client.listDirectory('https://drive.jorgeduenas.me', 'jwt-1', '/tramites', { fetchFn: fetchMock });
    assert.equal(listing.files?.length, 1);
    assert.equal(listing.files?.[0].name, 'acta.pdf');

    await assert.rejects(
      () => client.createFolder('https://drive.jorgeduenas.me', 'jwt-1', '/tramites', { fetchFn: fetchMock }),
      (err) => err instanceof client.DriveApiError && err.status === 409,
    );

    await client.createFolder('https://drive.jorgeduenas.me', 'jwt-1', '/tramites', {
      ignoreConflict: true,
      fetchFn: fetchMock,
    });

    await client.renameOrMove('https://drive.jorgeduenas.me', 'jwt-1', '/a.pdf', '/b.pdf', 'rename', {
      fetchFn: fetchMock,
    });
    const patchCall = calls.find((c) => c.init.method === 'PATCH');
    assert.ok(patchCall);
    assert.deepEqual(JSON.parse(patchCall.init.body), {
      action: 'rename',
      items: [{ fromSource: 'files', fromPath: '/a.pdf', toSource: 'files', toPath: '/b.pdf' }],
      overwrite: false,
      rename: false,
    });

    await client.deleteResource('https://drive.jorgeduenas.me', 'jwt-1', '/b.pdf', { fetchFn: fetchMock });
    const searchRes = await client.searchFiles('https://drive.jorgeduenas.me', 'jwt-1', 'acta', { fetchFn: fetchMock });
    assert.equal(searchRes.length, 1);

    await client.logout('https://drive.jorgeduenas.me', 'jwt-1', { fetchFn: fetchMock });
  });

  it('enforces 60 KB ceiling on writeRawFile keepalive and uploads raw bytes via XHR', async () => {
    const calls = [];
    const fetchMock = async (url, init) => {
      calls.push({ url, init });
      return mockFetchResponse({ status: 200 });
    };

    await client.writeRawFile('https://drive.jorgeduenas.me', 'jwt-1', '/_notas/workspace.json', '{"a":1}', {
      keepalive: true,
      fetchFn: fetchMock,
    });
    assert.equal(calls[0].init.keepalive, true);

    const largePayload = 'x'.repeat(65 * 1024);
    await client.writeRawFile('https://drive.jorgeduenas.me', 'jwt-1', '/_notas/big.json', largePayload, {
      keepalive: true,
      fetchFn: fetchMock,
    });
    assert.equal(calls[1].init.keepalive, false);

    // Mock XMLHttpRequest for uploadFile
    const progressEvents = [];
    let sentBody = null;
    let openedArgs = null;
    const headers = {};
    const mockXhr = {
      upload: {},
      status: 200,
      responseText: '',
      open(method, url, asyncFlag) {
        openedArgs = { method, url, asyncFlag };
      },
      setRequestHeader(k, v) {
        headers[k] = v;
      },
      send(body) {
        sentBody = body;
        mockXhr.upload.onprogress?.({ lengthComputable: true, loaded: 5, total: 10 });
        mockXhr.onload?.();
      },
      abort() {},
    };

    const blob = new Blob(['0123456789'], { type: 'application/pdf' });
    await client.uploadFile(
      'https://drive.jorgeduenas.me',
      'jwt-1',
      '/tramites/archivo.pdf',
      blob,
      (p) => progressEvents.push(p),
      { xhrFactory: () => mockXhr },
    );

    assert.equal(openedArgs.method, 'POST');
    assert.equal(
      openedArgs.url,
      'https://drive.jorgeduenas.me/api/resources?source=files&path=%2Ftramites%2Farchivo.pdf&override=true',
    );
    assert.equal(headers.Authorization, 'Bearer jwt-1');
    assert.equal(sentBody, blob);
    assert.equal(progressEvents[0].percent, 50);
    assert.equal(progressEvents[1].percent, 100);
  });

  it('scopes token storage by remember-me and clears both storages on lock', () => {
    client.saveStoredAuth({
      baseUrl: 'https://drive.jorgeduenas.me/',
      token: 'tok-session',
      remember: false,
    });
    assert.equal(globalThis.sessionStorage.getItem(client.DRIVE_STORAGE_KEYS.token), 'tok-session');
    assert.equal(globalThis.localStorage.getItem(client.DRIVE_STORAGE_KEYS.token), null);
    assert.deepEqual(client.readStoredAuth(), {
      baseUrl: 'https://drive.jorgeduenas.me',
      token: 'tok-session',
      remember: false,
    });

    client.saveStoredAuth({
      baseUrl: 'https://drive.jorgeduenas.me',
      token: 'tok-local',
      remember: true,
    });
    assert.equal(globalThis.localStorage.getItem(client.DRIVE_STORAGE_KEYS.token), 'tok-local');
    notes.writeNotesCache(notes.createDefaultWorkspace('2026-12-07T10:00:00Z'), true);
    assert.ok(globalThis.localStorage.getItem(client.DRIVE_STORAGE_KEYS.notesCache));

    client.clearAllDriveStorage();
    assert.equal(globalThis.sessionStorage.getItem(client.DRIVE_STORAGE_KEYS.token), null);
    assert.equal(globalThis.localStorage.getItem(client.DRIVE_STORAGE_KEYS.token), null);
    assert.equal(globalThis.localStorage.getItem(client.DRIVE_STORAGE_KEYS.notesCache), null);
    assert.equal(globalThis.sessionStorage.getItem(client.DRIVE_STORAGE_KEYS.notesCache), null);
  });

  it('falls back to sslip.io HTTPS on NETWORK error for default URL, but not on 401', async () => {
    const visited = [];
    const fetchNetworkFallback = async (url) => {
      visited.push(url);
      if (url.startsWith(client.DEFAULT_DRIVE_API_URL)) {
        throw new TypeError('Failed to fetch');
      }
      return mockFetchResponse({ status: 200, body: 'jwt-fallback' });
    };

    const ok = await client.loginWithFallback(client.DEFAULT_DRIVE_API_URL, '111111', {
      fetchFn: fetchNetworkFallback,
    });
    assert.equal(ok.baseUrl, client.FALLBACK_DRIVE_API_URL);
    assert.equal(ok.token, 'jwt-fallback');
    assert.equal(visited.length, 2);

    const visited401 = [];
    const fetchWrongPass = async (url) => {
      visited401.push(url);
      return mockFetchResponse({ status: 401, body: 'unauthorized' });
    };
    await assert.rejects(
      () => client.loginWithFallback(client.DEFAULT_DRIVE_API_URL, 'wrong', { fetchFn: fetchWrongPass }),
      (err) => err instanceof client.DriveApiError && err.code === 'UNAUTHORIZED',
    );
    assert.equal(visited401.length, 1);
  });
});

describe('Notes store, AI parser, Lima dates & sync queue (notes.ts)', () => {
  let prevSession;
  let prevLocal;

  beforeEach(() => {
    prevSession = globalThis.sessionStorage;
    prevLocal = globalThis.localStorage;
    Object.defineProperty(globalThis, 'sessionStorage', {
      value: createMockStorage(),
      configurable: true,
    });
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMockStorage(),
      configurable: true,
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'sessionStorage', {
      value: prevSession,
      configurable: true,
    });
    Object.defineProperty(globalThis, 'localStorage', {
      value: prevLocal,
      configurable: true,
    });
  });

  it('formats America/Lima dates/times accurately across UTC midnight boundaries', () => {
    // 2026-12-07T04:30:00Z is 2026-12-06 23:30 in America/Lima (UTC-5)
    const utcIso = '2026-12-07T04:30:00.000Z';
    assert.equal(notes.formatLimaDateKey(utcIso), '2026-12-06');
    assert.equal(notes.formatLimaTime(utcIso), '23:30');
    assert.equal(notes.formatLimaDateTime(utcIso), '2026-12-06 23:30');
  });

  it('groups notes by Hoy, Ayer, and YYYY-MM-DD newest first', () => {
    const ws = notes.createDefaultWorkspace('2026-12-07T15:00:00.000Z');
    const r1 = notes.createNote(ws, {
      folderId: 'tramites',
      title: 'Antigua',
      dateKey: '2026-12-01',
      nowIso: '2026-12-01T15:00:00.000Z',
    });
    const r2 = notes.createNote(r1.workspace, {
      folderId: 'impresiones',
      title: 'Ayer',
      dateKey: '2026-12-06',
      nowIso: '2026-12-06T16:00:00.000Z',
    });
    const r3 = notes.createNote(r2.workspace, {
      folderId: 'unsaac',
      title: 'Hoy mañana',
      dateKey: '2026-12-07',
      nowIso: '2026-12-07T13:00:00.000Z',
    });
    const r4 = notes.createNote(r3.workspace, {
      folderId: 'unsaac',
      title: 'Hoy tarde',
      dateKey: '2026-12-07',
      nowIso: '2026-12-07T18:00:00.000Z',
    });

    const groups = notes.groupNotesByDate(r4.workspace.notes, '2026-12-07T19:00:00.000Z');
    assert.deepEqual(
      groups.map((g) => g.label),
      ['Hoy', 'Ayer', '2026-12-01'],
    );
    assert.deepEqual(
      groups[0].notes.map((n) => n.title),
      ['Hoy tarde', 'Hoy mañana'],
    );
  });

  it('parses AI Markdown/checklist input into structured title, items, highlights, and prose', () => {
    const raw = [
      '# Trámite de Legalización UNSAAC',
      '',
      'Resumen generado por NotebookLM para mesa de partes.',
      '',
      '- [x] Descargar formato F-01',
      '- [ ] [!] Pagar tasa en caja URGENTE antes de las 13:00',
      '* ==Imprimir 2 juegos a color==',
      '1. Adjuntar copia de DNI',
      '',
      '## Observaciones',
      'Presentar en pabellón central.',
    ].join('\n');

    const parsed = notes.parseAiNoteInput(raw, 'Fallback', '2026-12-07T14:00:00.000Z');
    assert.equal(parsed.title, 'Trámite de Legalización UNSAAC');
    assert.equal(parsed.items.length, 4);
    assert.equal(parsed.items[0].completed, true);
    assert.equal(parsed.items[0].completedAt, '2026-12-07T14:00:00.000Z');
    assert.equal(parsed.items[1].completed, false);
    assert.equal(parsed.items[1].highlight, 'terracotta');
    assert.equal(parsed.items[1].text, 'Pagar tasa en caja URGENTE antes de las 13:00');
    assert.equal(parsed.items[2].highlight, 'amber');
    assert.equal(parsed.items[2].text, 'Imprimir 2 juegos a color');
    assert.equal(parsed.items[3].highlight, 'none');
    assert.equal(parsed.highlight, 'terracotta');
    assert.ok(parsed.bodyMarkdown.includes('Resumen generado por NotebookLM'));
    assert.ok(parsed.bodyMarkdown.includes('## Observaciones'));
  });

  it('mutates checklist strikethrough, highlights, reorder, linked docs, and tombstones', () => {
    let ws = notes.createDefaultWorkspace('2026-12-07T10:00:00.000Z');
    const created = notes.createNote(ws, {
      folderId: 'tramites',
      title: 'Expediente',
      items: [
        { id: 'i1', text: 'Paso 1', completed: false, highlight: 'none' },
        { id: 'i2', text: 'Paso 2', completed: false, highlight: 'none' },
      ],
      nowIso: '2026-12-07T10:00:00.000Z',
    });
    ws = created.workspace;
    const noteId = created.note.id;

    // Toggle strikethrough
    ws = notes.toggleChecklistItem(ws, noteId, 'i1', '2026-12-07T10:05:00.000Z');
    assert.equal(ws.notes[0].items[0].completed, true);
    assert.equal(ws.notes[0].items[0].completedAt, '2026-12-07T10:05:00.000Z');

    ws = notes.toggleChecklistItem(ws, noteId, 'i1', '2026-12-07T10:06:00.000Z');
    assert.equal(ws.notes[0].items[0].completed, false);
    assert.equal(ws.notes[0].items[0].completedAt, undefined);

    // Cycle highlight: none -> amber -> blue -> terracotta -> none
    ws = notes.cycleChecklistHighlight(ws, noteId, 'i1');
    assert.equal(ws.notes[0].items[0].highlight, 'amber');
    ws = notes.cycleChecklistHighlight(ws, noteId, 'i1');
    assert.equal(ws.notes[0].items[0].highlight, 'blue');
    ws = notes.cycleChecklistHighlight(ws, noteId, 'i1');
    assert.equal(ws.notes[0].items[0].highlight, 'terracotta');
    ws = notes.cycleChecklistHighlight(ws, noteId, 'i1');
    assert.equal(ws.notes[0].items[0].highlight, 'none');

    // Reorder
    ws = notes.reorderChecklistItem(ws, noteId, 'i2', 'up');
    assert.deepEqual(ws.notes[0].items.map((i) => i.id), ['i2', 'i1']);

    // Attach / remove linked doc
    ws = notes.attachLinkedDoc(ws, noteId, {
      path: '/tramites/solicitud.pdf',
      name: 'solicitud.pdf',
      label: '2 juegos',
    });
    assert.equal(ws.notes[0].linkedDocs.length, 1);
    ws = notes.removeLinkedDoc(ws, noteId, '/tramites/solicitud.pdf');
    assert.equal(ws.notes[0].linkedDocs.length, 0);

    // Tombstones on delete
    ws = notes.deleteNote(ws, noteId, '2026-12-07T11:00:00.000Z');
    assert.equal(ws.notes.length, 0);
    assert.equal(ws.deletedNoteIds?.[noteId], '2026-12-07T11:00:00.000Z');
  });

  it('merges local and remote workspaces deterministically with tombstones', () => {
    const local = {
      version: 1,
      updatedAt: '2026-12-07T12:00:00.000Z',
      folders: [
        ...notes.DEFAULT_NOTE_FOLDERS,
        { id: 'local-folder', name: 'Local', createdAt: '2026-12-07T09:00:00.000Z' },
      ],
      notes: [
        {
          id: 'n-shared',
          folderId: 'tramites',
          title: 'Local old',
          dateKey: '2026-12-07',
          createdAt: '2026-12-07T08:00:00.000Z',
          updatedAt: '2026-12-07T10:00:00.000Z',
          bodyMarkdown: '',
          items: [],
          linkedDocs: [],
          highlight: 'none',
        },
        {
          id: 'n-deleted-remotely',
          folderId: 'personal',
          title: 'Should disappear',
          dateKey: '2026-12-07',
          createdAt: '2026-12-07T08:00:00.000Z',
          updatedAt: '2026-12-07T09:00:00.000Z',
          bodyMarkdown: '',
          items: [],
          linkedDocs: [],
          highlight: 'none',
        },
      ],
      deletedNoteIds: {},
      deletedFolderIds: {},
    };

    const remote = {
      version: 1,
      updatedAt: '2026-12-07T12:30:00.000Z',
      folders: [...notes.DEFAULT_NOTE_FOLDERS],
      notes: [
        {
          id: 'n-shared',
          folderId: 'tramites',
          title: 'Remote newer',
          dateKey: '2026-12-07',
          createdAt: '2026-12-07T08:00:00.000Z',
          updatedAt: '2026-12-07T11:30:00.000Z',
          bodyMarkdown: '',
          items: [],
          linkedDocs: [],
          highlight: 'amber',
        },
        {
          id: 'n-remote-only',
          folderId: 'unsaac',
          title: 'Only remote',
          dateKey: '2026-12-07',
          createdAt: '2026-12-07T12:00:00.000Z',
          updatedAt: '2026-12-07T12:00:00.000Z',
          bodyMarkdown: '',
          items: [],
          linkedDocs: [],
          highlight: 'none',
        },
      ],
      deletedNoteIds: {
        'n-deleted-remotely': '2026-12-07T11:00:00.000Z',
      },
      deletedFolderIds: {},
    };

    const merged = notes.mergeWorkspaces(local, remote);
    assert.equal(merged.folders.some((f) => f.id === 'local-folder'), true);
    assert.equal(merged.notes.some((n) => n.id === 'n-deleted-remotely'), false);
    assert.equal(merged.notes.find((n) => n.id === 'n-shared')?.title, 'Remote newer');
    assert.equal(merged.notes.some((n) => n.id === 'n-remote-only'), true);
  });

  it('serializes writes via NotesSyncQueue, treats 409 dir as success, and flushes keepalive', async () => {
    const writes = [];
    let dirCalls = 0;
    const fetchMock = async (url, init) => {
      if (url.includes('isDir=true')) {
        dirCalls++;
        return mockFetchResponse({ status: 409 });
      }
      if (init.method === 'POST' && url.includes('workspace.json')) {
        await new Promise((r) => setTimeout(r, 15));
        writes.push({ body: JSON.parse(init.body), keepalive: init.keepalive });
        return mockFetchResponse({ status: 200 });
      }
      if (init.method === 'GET' && url.includes('workspace.json')) {
        return mockFetchResponse({ status: 404 });
      }
      return mockFetchResponse({ status: 200 });
    };

    const statuses = [];
    const queue = new notes.NotesSyncQueue({
      baseUrl: 'https://drive.jorgeduenas.me',
      token: 'jwt-1',
      remember: false,
      debounceMs: 20,
      fetchFn: fetchMock,
      onStatusChange: (s) => statuses.push(s),
    });

    const loaded = await queue.loadFromRemote();
    assert.equal(loaded.version, 1);
    assert.equal(loaded.folders.length, 4);

    const w1 = { ...loaded, updatedAt: '2026-12-07T12:01:00.000Z' };
    const w2 = { ...loaded, updatedAt: '2026-12-07T12:02:00.000Z' };
    const w3 = { ...loaded, updatedAt: '2026-12-07T12:03:00.000Z' };

    await Promise.all([
      queue.enqueueSave(w1),
      queue.enqueueSave(w2),
      queue.enqueueSave(w3),
    ]);

    assert.equal(dirCalls, 1);
    // w2 and w3 coalesce while w1 is in-flight -> final write must be w3!
    assert.equal(writes.at(-1).body.updatedAt, '2026-12-07T12:03:00.000Z');
    assert.equal(statuses.includes('saving'), true);
    assert.equal(statuses.at(-1), 'saved');

    const w4 = { ...loaded, updatedAt: '2026-12-07T12:04:00.000Z' };
    queue.scheduleSave(w4);
    queue.flushKeepalive();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(writes.at(-1).keepalive, true);
    assert.equal(writes.at(-1).body.updatedAt, '2026-12-07T12:04:00.000Z');
    queue.dispose();
  });
});

describe('Preview classification, CSV, Markdown XSS & execution sheet (preview.ts)', () => {
  it('classifies file types and short Swiss badges without emojis', () => {
    assert.equal(preview.classifyPreviewKind('solicitud.PDF'), 'pdf');
    assert.equal(preview.classifyPreviewKind('plano.png'), 'image');
    assert.equal(preview.classifyPreviewKind('logo.svg'), 'image');
    assert.equal(preview.classifyPreviewKind('guia.md'), 'markdown');
    assert.equal(preview.classifyPreviewKind('informe.docx'), 'docx');
    assert.equal(preview.classifyPreviewKind('metrados.csv'), 'csv');
    assert.equal(preview.classifyPreviewKind('notas.txt'), 'text');
    assert.equal(preview.classifyPreviewKind('config.json'), 'text');
    assert.equal(preview.classifyPreviewKind('modelo.dwg'), 'unsupported');

    assert.equal(preview.shortFileTypeLabel('carpeta', true), 'CARPETA');
    assert.equal(preview.shortFileTypeLabel('solicitud.pdf'), 'PDF');
    assert.equal(preview.shortFileTypeLabel('informe.docx'), 'DOCX');
    assert.equal(preview.shortFileTypeLabel('datos.csv'), 'CSV');
  });

  it('parses RFC-4180 CSV with quoted commas, escaped quotes, newlines, and BOM', () => {
    const csv = '\uFEFF"Código","Descripción, detalle","Observación"\r\n1,"Concreto ""f\'c=210""",Linea 1\n2,"Mortero\n1:4",OK';
    const rows = preview.parseCsvRows(csv);
    assert.deepEqual(rows, [
      ['Código', 'Descripción, detalle', 'Observación'],
      ['1', 'Concreto "f\'c=210"', 'Linea 1'],
      ['2', 'Mortero\n1:4', 'OK'],
    ]);

    const tsv = 'A\tB\n1\t2';
    assert.deepEqual(preview.parseCsvRows(tsv, '\t'), [
      ['A', 'B'],
      ['1', '2'],
    ]);
  });

  it('renders Markdown safely and strips script/XSS vectors', () => {
    const html = preview.renderMarkdownSafe(
      '# Título\n\nTexto **negrita** <script>alert(1)</script> <img src=x onerror="alert(2)">',
    );
    assert.ok(html.includes('<h1>Título</h1>'));
    assert.ok(html.includes('<strong>negrita</strong>'));
    assert.equal(html.includes('<script'), false);
    assert.equal(html.includes('onerror'), false);
  });

  it('builds a clean Swiss-Grid printable execution sheet HTML', () => {
    const note = {
      id: 'n1',
      folderId: 'impresiones',
      title: 'Impresión <Urgente> & Copias',
      dateKey: '2026-12-07',
      createdAt: '2026-12-07T13:00:00.000Z',
      updatedAt: '2026-12-07T14:00:00.000Z',
      bodyMarkdown: 'Entregar en **mesa de partes**.',
      items: [
        {
          id: 'i1',
          text: 'Imprimir 2 juegos',
          completed: true,
          completedAt: '2026-12-07T13:30:00.000Z',
          highlight: 'none',
        },
        {
          id: 'i2',
          text: 'Firmar cargo',
          completed: false,
          highlight: 'terracotta',
          linkedDocPath: '/tramites/cargo.pdf',
        },
      ],
      linkedDocs: [
        {
          id: 'd1',
          path: '/tramites/cargo.pdf',
          name: 'cargo.pdf',
          label: 'Original + copia',
        },
      ],
      highlight: 'terracotta',
    };

    const sheet = preview.buildExecutionSheetHtml(note, notes.DEFAULT_NOTE_FOLDERS);
    assert.ok(sheet.includes('Impresiones'));
    assert.ok(sheet.includes('Impresión &lt;Urgente&gt; &amp; Copias'));
    assert.ok(sheet.includes('cargo.pdf'));
    assert.ok(sheet.includes('chk-done'));
    assert.ok(sheet.includes('hl-terracotta'));
    assert.ok(sheet.includes('[x]'));
    assert.ok(sheet.includes('[ ]'));
    assert.ok(sheet.includes('<strong>mesa de partes</strong>'));
  });
});
