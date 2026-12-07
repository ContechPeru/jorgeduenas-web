import {
  DRIVE_STORAGE_KEYS,
  DriveApiError,
  createFolder,
  downloadText,
  writeRawFile,
} from './client.ts';
import type {
  HighlightColor,
  NoteChecklistItem,
  NoteDateGroup,
  NoteFolder,
  NoteLinkedDoc,
  NoteSourceTag,
  NotesSyncStatus,
  NotesWorkspaceV1,
  WorkspaceNote,
} from './types.ts';

export const NOTES_DIR_PATH = '/_notas';
export const NOTES_WORKSPACE_PATH = '/_notas/workspace.json';
export const NOTES_CACHE_KEY = DRIVE_STORAGE_KEYS.notesCache;
export const LIMA_TIMEZONE = 'America/Lima';

export const HIGHLIGHT_CYCLE: readonly HighlightColor[] = [
  'none',
  'amber',
  'blue',
  'terracotta',
];

export const DEFAULT_NOTE_FOLDERS: readonly NoteFolder[] = [
  { id: 'tramites', name: 'Trámites', createdAt: '2026-01-01T00:00:00.000Z' },
  { id: 'impresiones', name: 'Impresiones', createdAt: '2026-01-01T00:00:00.000Z' },
  { id: 'unsaac', name: 'UNSAAC', createdAt: '2026-01-01T00:00:00.000Z' },
  { id: 'personal', name: 'Personal', createdAt: '2026-01-01T00:00:00.000Z' },
];

export function createId(prefix = 'id'): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `${prefix}_${globalThis.crypto.randomUUID()}`;
  }
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function createDefaultWorkspace(
  nowIso = new Date().toISOString(),
): NotesWorkspaceV1 {
  return {
    version: 1,
    updatedAt: nowIso,
    folders: DEFAULT_NOTE_FOLDERS.map((folder) => ({ ...folder })),
    notes: [],
    deletedNoteIds: {},
    deletedFolderIds: {},
  };
}

function toDate(input: Date | string): Date {
  if (input instanceof Date) {
    return Number.isNaN(input.getTime()) ? new Date() : input;
  }
  const parsed = new Date(input);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

export function formatLimaDateKey(input: Date | string = new Date()): string {
  const d = toDate(input);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: LIMA_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

export function formatLimaTime(input: Date | string): string {
  const d = toDate(input);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: LIMA_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d);
  const hour = parts.find((p) => p.type === 'hour')?.value ?? '00';
  const minute = parts.find((p) => p.type === 'minute')?.value ?? '00';
  return `${hour === '24' ? '00' : hour}:${minute}`;
}

export function formatLimaDateTime(input: Date | string): string {
  const d = toDate(input);
  return `${formatLimaDateKey(d)} ${formatLimaTime(d)}`;
}

function previousDateKey(dateKey: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return dateKey;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const prev = new Date(Date.UTC(y, m - 1, d - 1));
  const yy = String(prev.getUTCFullYear()).padStart(4, '0');
  const mm = String(prev.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(prev.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function groupNotesByDate(
  notes: readonly WorkspaceNote[],
  referenceNow: Date | string = new Date(),
): NoteDateGroup[] {
  const todayKey = formatLimaDateKey(referenceNow);
  const yesterdayKey = previousDateKey(todayKey);

  const buckets = new Map<string, WorkspaceNote[]>();
  for (const note of notes) {
    const key =
      note.dateKey || formatLimaDateKey(note.updatedAt || note.createdAt);
    const list = buckets.get(key);
    if (list) {
      list.push(note);
    } else {
      buckets.set(key, [note]);
    }
  }

  const keys = Array.from(buckets.keys()).sort((a, b) => b.localeCompare(a));
  return keys.map((dateKey) => {
    const groupNotes = (buckets.get(dateKey) ?? []).slice().sort((a, b) => {
      const tb = Date.parse(b.updatedAt || b.createdAt) || 0;
      const ta = Date.parse(a.updatedAt || a.createdAt) || 0;
      return tb - ta;
    });
    const label =
      dateKey === todayKey
        ? 'Hoy'
        : dateKey === yesterdayKey
          ? 'Ayer'
          : dateKey;
    return {
      dateKey,
      label,
      notes: groupNotes,
    };
  });
}

export interface ParsedAiNoteResult {
  title: string;
  bodyMarkdown: string;
  items: NoteChecklistItem[];
  highlight: HighlightColor;
}

function detectHighlightFromText(text: string): {
  cleanText: string;
  highlight: HighlightColor;
} {
  let highlight: HighlightColor = 'none';
  let clean = text.trim();

  const hasUrgentMarker =
    /\[!\]/i.test(clean) ||
    /\b(URGENTE|CRÍTICO|CRITICO|PRIORIDAD|OBLIGATORIO)\b/i.test(clean);
  const hasImportantMarker =
    /==[^=]+==/.test(clean) ||
    /\*\*[^*]+\*\*/.test(clean) ||
    /\b(IMPORTANTE|ATENCIÓN|ATENCION)\b/i.test(clean);

  if (hasUrgentMarker) {
    highlight = 'terracotta';
  } else if (hasImportantMarker) {
    highlight = 'amber';
  }

  clean = clean
    .replace(/^\s*\[!\]\s*/i, '')
    .replace(/\s*\[!\]\s*/gi, ' ')
    .replace(/==([^=]+)==/g, '$1')
    .trim();

  return { cleanText: clean, highlight };
}

export function parseAiNoteInput(
  rawText: string,
  defaultTitle?: string,
  nowIso = new Date().toISOString(),
): ParsedAiNoteResult {
  const lines = rawText.replace(/\r\n?/g, '\n').split('\n');
  let title = '';
  const bodyLines: string[] = [];
  const items: NoteChecklistItem[] = [];
  let inFencedCode = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^```/.test(trimmed)) {
      inFencedCode = !inFencedCode;
      bodyLines.push(line);
      continue;
    }

    if (!inFencedCode && !title) {
      const h1Match = /^#\s+(.+)$/.exec(trimmed);
      if (h1Match) {
        title = h1Match[1].trim();
        continue;
      }
    }

    if (!inFencedCode) {
      const taskMatch = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+(.+)$/.exec(line);
      if (taskMatch) {
        const completed = taskMatch[1].toLowerCase() === 'x';
        const { cleanText, highlight } = detectHighlightFromText(taskMatch[2]);
        if (cleanText) {
          items.push({
            id: createId('item'),
            text: cleanText,
            completed,
            completedAt: completed ? nowIso : undefined,
            highlight,
          });
        }
        continue;
      }

      const bulletOrOrderedMatch = /^\s*(?:[-*+]|\d+[.)])\s+(.+)$/.exec(line);
      if (bulletOrOrderedMatch) {
        const { cleanText, highlight } = detectHighlightFromText(
          bulletOrOrderedMatch[1],
        );
        if (cleanText) {
          items.push({
            id: createId('item'),
            text: cleanText,
            completed: false,
            highlight,
          });
        }
        continue;
      }
    }

    bodyLines.push(line);
  }

  const bodyMarkdown = bodyLines.join('\n').trim();
  const resolvedTitle =
    title ||
    (defaultTitle && defaultTitle.trim()) ||
    'Nota importada';

  let noteHighlight: HighlightColor = 'none';
  if (items.some((item) => item.highlight === 'terracotta')) {
    noteHighlight = 'terracotta';
  } else if (items.some((item) => item.highlight === 'amber')) {
    noteHighlight = 'amber';
  }

  return {
    title: resolvedTitle,
    bodyMarkdown,
    items,
    highlight: noteHighlight,
  };
}

export interface CreateNoteInput {
  folderId: string;
  title: string;
  bodyMarkdown?: string;
  items?: NoteChecklistItem[];
  linkedDocs?: NoteLinkedDoc[];
  highlight?: HighlightColor;
  sourceTag?: NoteSourceTag;
  dateKey?: string;
  nowIso?: string;
}

export function createNote(
  workspace: NotesWorkspaceV1,
  input: CreateNoteInput,
): { workspace: NotesWorkspaceV1; note: WorkspaceNote } {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const folderExists = workspace.folders.some((f) => f.id === input.folderId);
  const folderId = folderExists
    ? input.folderId
    : workspace.folders[0]?.id ?? 'personal';

  const note: WorkspaceNote = {
    id: createId('note'),
    folderId,
    title: input.title.trim() || 'Nota sin título',
    dateKey: input.dateKey ?? formatLimaDateKey(nowIso),
    createdAt: nowIso,
    updatedAt: nowIso,
    bodyMarkdown: input.bodyMarkdown ?? '',
    items: (input.items ?? []).map((item) => ({ ...item })),
    linkedDocs: (input.linkedDocs ?? []).map((doc) => ({ ...doc })),
    highlight: input.highlight ?? 'none',
    sourceTag: input.sourceTag ?? 'manual',
  };

  return {
    note,
    workspace: {
      ...workspace,
      updatedAt: nowIso,
      notes: [note, ...workspace.notes],
    },
  };
}

export function updateNote(
  workspace: NotesWorkspaceV1,
  noteId: string,
  patch: Partial<
    Pick<
      WorkspaceNote,
      | 'folderId'
      | 'title'
      | 'dateKey'
      | 'bodyMarkdown'
      | 'items'
      | 'linkedDocs'
      | 'highlight'
      | 'sourceTag'
    >
  >,
  nowIso = new Date().toISOString(),
): NotesWorkspaceV1 {
  let changed = false;
  const notes = workspace.notes.map((note) => {
    if (note.id !== noteId) return note;
    changed = true;
    return {
      ...note,
      ...patch,
      updatedAt: nowIso,
    };
  });
  if (!changed) return workspace;
  return {
    ...workspace,
    updatedAt: nowIso,
    notes,
  };
}

export function deleteNote(
  workspace: NotesWorkspaceV1,
  noteId: string,
  nowIso = new Date().toISOString(),
): NotesWorkspaceV1 {
  const exists = workspace.notes.some((n) => n.id === noteId);
  if (!exists && workspace.deletedNoteIds?.[noteId]) {
    return workspace;
  }
  return {
    ...workspace,
    updatedAt: nowIso,
    notes: workspace.notes.filter((n) => n.id !== noteId),
    deletedNoteIds: {
      ...(workspace.deletedNoteIds ?? {}),
      [noteId]: nowIso,
    },
  };
}

function slugifyFolderName(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || 'carpeta';
}

export function createFolderInWorkspace(
  workspace: NotesWorkspaceV1,
  name: string,
  nowIso = new Date().toISOString(),
): { workspace: NotesWorkspaceV1; folder: NoteFolder } {
  const cleanName = name.trim() || 'Nueva carpeta';
  const baseSlug = slugifyFolderName(cleanName);
  const usedIds = new Set([
    ...workspace.folders.map((f) => f.id),
    ...Object.keys(workspace.deletedFolderIds ?? {}),
  ]);
  let id = baseSlug;
  let suffix = 2;
  while (usedIds.has(id)) {
    id = `${baseSlug}-${suffix++}`;
  }

  const folder: NoteFolder = {
    id,
    name: cleanName,
    createdAt: nowIso,
  };

  return {
    folder,
    workspace: {
      ...workspace,
      updatedAt: nowIso,
      folders: [...workspace.folders, folder],
    },
  };
}

export function renameFolderInWorkspace(
  workspace: NotesWorkspaceV1,
  folderId: string,
  newName: string,
  nowIso = new Date().toISOString(),
): NotesWorkspaceV1 {
  const cleanName = newName.trim();
  if (!cleanName) return workspace;
  let changed = false;
  const folders = workspace.folders.map((f) => {
    if (f.id !== folderId) return f;
    changed = true;
    return { ...f, name: cleanName };
  });
  if (!changed) return workspace;
  return {
    ...workspace,
    updatedAt: nowIso,
    folders,
  };
}

export function deleteFolderInWorkspace(
  workspace: NotesWorkspaceV1,
  folderId: string,
  fallbackFolderId?: string,
  nowIso = new Date().toISOString(),
): NotesWorkspaceV1 {
  const remainingFolders = workspace.folders.filter((f) => f.id !== folderId);
  const targetFallback =
    (fallbackFolderId &&
      remainingFolders.some((f) => f.id === fallbackFolderId) &&
      fallbackFolderId) ||
    remainingFolders[0]?.id ||
    '';

  const notes = workspace.notes.map((note) =>
    note.folderId === folderId
      ? { ...note, folderId: targetFallback, updatedAt: nowIso }
      : note,
  );

  return {
    ...workspace,
    updatedAt: nowIso,
    folders: remainingFolders,
    notes,
    deletedFolderIds: {
      ...(workspace.deletedFolderIds ?? {}),
      [folderId]: nowIso,
    },
  };
}

export function toggleChecklistItem(
  workspace: NotesWorkspaceV1,
  noteId: string,
  itemId: string,
  nowIso = new Date().toISOString(),
): NotesWorkspaceV1 {
  let changed = false;
  const notes = workspace.notes.map((note) => {
    if (note.id !== noteId) return note;
    const items = note.items.map((item) => {
      if (item.id !== itemId) return item;
      changed = true;
      const nextCompleted = !item.completed;
      return {
        ...item,
        completed: nextCompleted,
        completedAt: nextCompleted ? nowIso : undefined,
      };
    });
    return changed ? { ...note, items, updatedAt: nowIso } : note;
  });
  return changed ? { ...workspace, updatedAt: nowIso, notes } : workspace;
}

export function addChecklistItem(
  workspace: NotesWorkspaceV1,
  noteId: string,
  text: string,
  opts?: { highlight?: HighlightColor; linkedDocPath?: string; nowIso?: string },
): NotesWorkspaceV1 {
  const cleanText = text.trim();
  if (!cleanText) return workspace;
  const nowIso = opts?.nowIso ?? new Date().toISOString();
  const newItem: NoteChecklistItem = {
    id: createId('item'),
    text: cleanText,
    completed: false,
    highlight: opts?.highlight ?? 'none',
    linkedDocPath: opts?.linkedDocPath,
  };
  return updateNote(
    workspace,
    noteId,
    {
      items: [
        ...(workspace.notes.find((n) => n.id === noteId)?.items ?? []),
        newItem,
      ],
    },
    nowIso,
  );
}

export function updateChecklistItem(
  workspace: NotesWorkspaceV1,
  noteId: string,
  itemId: string,
  patch: Partial<Omit<NoteChecklistItem, 'id'>>,
  nowIso = new Date().toISOString(),
): NotesWorkspaceV1 {
  const note = workspace.notes.find((n) => n.id === noteId);
  if (!note) return workspace;
  let changed = false;
  const items = note.items.map((item) => {
    if (item.id !== itemId) return item;
    changed = true;
    return { ...item, ...patch };
  });
  return changed ? updateNote(workspace, noteId, { items }, nowIso) : workspace;
}

export function removeChecklistItem(
  workspace: NotesWorkspaceV1,
  noteId: string,
  itemId: string,
  nowIso = new Date().toISOString(),
): NotesWorkspaceV1 {
  const note = workspace.notes.find((n) => n.id === noteId);
  if (!note) return workspace;
  const items = note.items.filter((item) => item.id !== itemId);
  if (items.length === note.items.length) return workspace;
  return updateNote(workspace, noteId, { items }, nowIso);
}

export function cycleChecklistHighlight(
  workspace: NotesWorkspaceV1,
  noteId: string,
  itemId: string,
  nowIso = new Date().toISOString(),
): NotesWorkspaceV1 {
  const note = workspace.notes.find((n) => n.id === noteId);
  const item = note?.items.find((i) => i.id === itemId);
  if (!item) return workspace;
  const currentIdx = HIGHLIGHT_CYCLE.indexOf(item.highlight);
  const nextHighlight =
    HIGHLIGHT_CYCLE[(currentIdx + 1) % HIGHLIGHT_CYCLE.length];
  return updateChecklistItem(
    workspace,
    noteId,
    itemId,
    { highlight: nextHighlight },
    nowIso,
  );
}

export function setChecklistHighlight(
  workspace: NotesWorkspaceV1,
  noteId: string,
  itemId: string,
  highlight: HighlightColor,
  nowIso = new Date().toISOString(),
): NotesWorkspaceV1 {
  return updateChecklistItem(workspace, noteId, itemId, { highlight }, nowIso);
}

export function setNoteHighlight(
  workspace: NotesWorkspaceV1,
  noteId: string,
  highlight: HighlightColor,
  nowIso = new Date().toISOString(),
): NotesWorkspaceV1 {
  return updateNote(workspace, noteId, { highlight }, nowIso);
}

export function reorderChecklistItem(
  workspace: NotesWorkspaceV1,
  noteId: string,
  itemId: string,
  direction: 'up' | 'down',
  nowIso = new Date().toISOString(),
): NotesWorkspaceV1 {
  const note = workspace.notes.find((n) => n.id === noteId);
  if (!note) return workspace;
  const idx = note.items.findIndex((i) => i.id === itemId);
  if (idx < 0) return workspace;
  const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= note.items.length) return workspace;

  const items = note.items.slice();
  const [moved] = items.splice(idx, 1);
  items.splice(targetIdx, 0, moved);
  return updateNote(workspace, noteId, { items }, nowIso);
}

export function attachLinkedDoc(
  workspace: NotesWorkspaceV1,
  noteId: string,
  doc: Omit<NoteLinkedDoc, 'id'> & { id?: string },
  nowIso = new Date().toISOString(),
): NotesWorkspaceV1 {
  const note = workspace.notes.find((n) => n.id === noteId);
  if (!note) return workspace;
  const existing = note.linkedDocs.find((d) => d.path === doc.path);
  let linkedDocs: NoteLinkedDoc[];
  if (existing) {
    linkedDocs = note.linkedDocs.map((d) =>
      d.path === doc.path
        ? { ...d, name: doc.name, label: doc.label ?? d.label }
        : d,
    );
  } else {
    linkedDocs = [
      ...note.linkedDocs,
      {
        id: doc.id ?? createId('doc'),
        path: doc.path,
        name: doc.name,
        label: doc.label,
      },
    ];
  }
  return updateNote(workspace, noteId, { linkedDocs }, nowIso);
}

export function removeLinkedDoc(
  workspace: NotesWorkspaceV1,
  noteId: string,
  docIdOrPath: string,
  nowIso = new Date().toISOString(),
): NotesWorkspaceV1 {
  const note = workspace.notes.find((n) => n.id === noteId);
  if (!note) return workspace;
  const linkedDocs = note.linkedDocs.filter(
    (d) => d.id !== docIdOrPath && d.path !== docIdOrPath,
  );
  if (linkedDocs.length === note.linkedDocs.length) return workspace;
  return updateNote(workspace, noteId, { linkedDocs }, nowIso);
}

function parseTs(iso?: string): number {
  if (!iso) return 0;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : 0;
}

function mergeTombstones(
  a?: Record<string, string>,
  b?: Record<string, string>,
): Record<string, string> {
  const merged: Record<string, string> = {};
  const entries = [
    ...Object.entries(a ?? {}),
    ...Object.entries(b ?? {}),
  ];
  for (const [id, deletedAt] of entries) {
    const prev = merged[id];
    if (!prev || parseTs(deletedAt) >= parseTs(prev)) {
      merged[id] = deletedAt;
    }
  }
  return merged;
}

export function mergeWorkspaces(
  local: NotesWorkspaceV1,
  remote: NotesWorkspaceV1,
): NotesWorkspaceV1 {
  const deletedNoteIds = mergeTombstones(
    local.deletedNoteIds,
    remote.deletedNoteIds,
  );
  const deletedFolderIds = mergeTombstones(
    local.deletedFolderIds,
    remote.deletedFolderIds,
  );

  const folderMap = new Map<string, NoteFolder>();
  for (const folder of local.folders) {
    folderMap.set(folder.id, folder);
  }
  for (const folder of remote.folders) {
    const existing = folderMap.get(folder.id);
    if (!existing || parseTs(folder.createdAt) >= parseTs(existing.createdAt)) {
      folderMap.set(folder.id, folder);
    }
  }

  const folders: NoteFolder[] = [];
  for (const folder of folderMap.values()) {
    const deletedAt = deletedFolderIds[folder.id];
    if (deletedAt && parseTs(deletedAt) > parseTs(folder.createdAt)) {
      continue;
    }
    folders.push(folder);
  }

  const noteMap = new Map<string, WorkspaceNote>();
  for (const note of local.notes) {
    noteMap.set(note.id, note);
  }
  for (const note of remote.notes) {
    const existing = noteMap.get(note.id);
    if (!existing || parseTs(note.updatedAt) >= parseTs(existing.updatedAt)) {
      noteMap.set(note.id, note);
    }
  }

  const notes: WorkspaceNote[] = [];
  for (const note of noteMap.values()) {
    const deletedAt = deletedNoteIds[note.id];
    if (deletedAt && parseTs(deletedAt) > parseTs(note.updatedAt)) {
      continue;
    }
    notes.push(note);
  }

  notes.sort((a, b) => parseTs(b.updatedAt) - parseTs(a.updatedAt));

  const updatedAt =
    parseTs(remote.updatedAt) >= parseTs(local.updatedAt)
      ? remote.updatedAt
      : local.updatedAt;

  return {
    version: 1,
    updatedAt: updatedAt || new Date().toISOString(),
    folders,
    notes,
    deletedNoteIds,
    deletedFolderIds,
  };
}

function getStorage(kind: 'session' | 'local'): Storage | null {
  try {
    if (typeof globalThis === 'undefined') return null;
    return kind === 'session'
      ? globalThis.sessionStorage ?? null
      : globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function isValidNotesWorkspace(raw: unknown): raw is NotesWorkspaceV1 {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Record<string, unknown>;
  return (
    obj.version === 1 &&
    Array.isArray(obj.folders) &&
    Array.isArray(obj.notes)
  );
}

export function readNotesCache(remember: boolean): NotesWorkspaceV1 | null {
  const primary = getStorage(remember ? 'local' : 'session');
  const fallback = remember ? getStorage('session') : null;

  for (const store of [primary, fallback]) {
    if (!store) continue;
    try {
      const raw = store.getItem(NOTES_CACHE_KEY);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as unknown;
      if (isValidNotesWorkspace(parsed)) {
        return parsed;
      }
    } catch {
      // Ignore corrupt cache
    }
  }
  return null;
}

export function writeNotesCache(
  workspace: NotesWorkspaceV1,
  remember: boolean,
): void {
  const session = getStorage('session');
  const local = getStorage('local');
  const serialized = JSON.stringify(workspace);

  try {
    if (remember) {
      local?.setItem(NOTES_CACHE_KEY, serialized);
      session?.removeItem(NOTES_CACHE_KEY);
    } else {
      session?.setItem(NOTES_CACHE_KEY, serialized);
      local?.removeItem(NOTES_CACHE_KEY);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function clearNotesCache(): void {
  try {
    getStorage('session')?.removeItem(NOTES_CACHE_KEY);
  } catch {
    // Ignore
  }
  try {
    getStorage('local')?.removeItem(NOTES_CACHE_KEY);
  } catch {
    // Ignore
  }
}

export interface NotesSyncQueueOptions {
  baseUrl: string;
  token: string;
  remember?: boolean;
  debounceMs?: number;
  fetchFn?: typeof fetch;
  onStatusChange?: (status: NotesSyncStatus, errorMessage?: string) => void;
}

export class NotesSyncQueue {
  private baseUrl: string;
  private token: string;
  private remember: boolean;
  private debounceMs: number;
  private fetchFn?: typeof fetch;
  private onStatusChange?: (status: NotesSyncStatus, errorMessage?: string) => void;

  private dirEnsured = false;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private inFlightPromise: Promise<void> | null = null;
  private queuedWorkspace: NotesWorkspaceV1 | null = null;
  private dirtyWorkspace: NotesWorkspaceV1 | null = null;
  private waiters: Array<{
    resolve: () => void;
    reject: (err: unknown) => void;
  }> = [];

  constructor(options: NotesSyncQueueOptions) {
    this.baseUrl = options.baseUrl;
    this.token = options.token;
    this.remember = options.remember ?? false;
    this.debounceMs = options.debounceMs ?? 400;
    this.fetchFn = options.fetchFn;
    this.onStatusChange = options.onStatusChange;
  }

  get isDirty(): boolean {
    return this.dirtyWorkspace !== null;
  }

  updateAuth(baseUrl: string, token: string, remember: boolean): void {
    this.baseUrl = baseUrl;
    this.token = token;
    this.remember = remember;
  }

  async ensureNotesDir(): Promise<void> {
    if (this.dirEnsured) return;
    await createFolder(this.baseUrl, this.token, NOTES_DIR_PATH, {
      ignoreConflict: true,
      fetchFn: this.fetchFn,
    });
    this.dirEnsured = true;
  }

  async loadFromRemote(): Promise<NotesWorkspaceV1> {
    this.onStatusChange?.('loading');
    const cached = readNotesCache(this.remember);
    try {
      const raw = await downloadText(
        this.baseUrl,
        this.token,
        NOTES_WORKSPACE_PATH,
        { fetchFn: this.fetchFn },
      );
      const parsed = JSON.parse(raw) as unknown;
      if (!isValidNotesWorkspace(parsed)) {
        throw new Error('Formato inválido en workspace.json');
      }
      const merged = cached ? mergeWorkspaces(cached, parsed) : parsed;
      writeNotesCache(merged, this.remember);
      this.onStatusChange?.('saved');
      return merged;
    } catch (err) {
      if (err instanceof DriveApiError && err.status === 404) {
        const baseWorkspace = cached ?? createDefaultWorkspace();
        writeNotesCache(baseWorkspace, this.remember);
        this.onStatusChange?.('saved');
        return baseWorkspace;
      }
      this.onStatusChange?.(
        'error',
        err instanceof Error ? err.message : 'No se pudieron cargar las notas.',
      );
      throw err;
    }
  }

  scheduleSave(workspace: NotesWorkspaceV1): void {
    this.dirtyWorkspace = workspace;
    writeNotesCache(workspace, this.remember);

    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }

    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      if (this.dirtyWorkspace) {
        void this.enqueueSave(this.dirtyWorkspace).catch(() => {
          // Status callback already notified
        });
      }
    }, this.debounceMs);
  }

  enqueueSave(workspace: NotesWorkspaceV1): Promise<void> {
    this.dirtyWorkspace = workspace;
    this.queuedWorkspace = workspace;
    writeNotesCache(workspace, this.remember);

    return new Promise<void>((resolve, reject) => {
      this.waiters.push({ resolve, reject });
      if (!this.inFlightPromise) {
        this.inFlightPromise = this.drainQueue();
      }
    });
  }

  private async drainQueue(): Promise<void> {
    try {
      while (this.queuedWorkspace !== null) {
        const target = this.queuedWorkspace;
        const batchWaiters = this.waiters.splice(0, this.waiters.length);
        this.queuedWorkspace = null;

        this.onStatusChange?.('saving');
        try {
          await this.writeWorkspaceWithDir(target);
          if (this.dirtyWorkspace === target && this.queuedWorkspace === null) {
            this.dirtyWorkspace = null;
          }
          if (this.queuedWorkspace === null) {
            this.onStatusChange?.('saved');
          }
          for (const w of batchWaiters) w.resolve();
        } catch (err) {
          this.onStatusChange?.(
            'error',
            err instanceof Error
              ? err.message
              : 'Error al guardar las notas en el servidor.',
          );
          for (const w of batchWaiters) w.reject(err);
        }
      }
    } finally {
      this.inFlightPromise = null;
    }
  }

  private async writeWorkspaceWithDir(
    workspace: NotesWorkspaceV1,
    keepalive = false,
  ): Promise<void> {
    const payload = JSON.stringify(workspace);
    await this.ensureNotesDir();
    try {
      await writeRawFile(
        this.baseUrl,
        this.token,
        NOTES_WORKSPACE_PATH,
        payload,
        {
          keepalive,
          contentType: 'application/json; charset=utf-8',
          override: true,
          fetchFn: this.fetchFn,
        },
      );
    } catch (err) {
      if (err instanceof DriveApiError && err.status === 404) {
        this.dirEnsured = false;
        await this.ensureNotesDir();
        await writeRawFile(
          this.baseUrl,
          this.token,
          NOTES_WORKSPACE_PATH,
          payload,
          {
            keepalive,
            contentType: 'application/json; charset=utf-8',
            override: true,
            fetchFn: this.fetchFn,
          },
        );
        return;
      }
      throw err;
    }
  }

  async flushNow(): Promise<void> {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.dirtyWorkspace) {
      await this.enqueueSave(this.dirtyWorkspace);
    } else if (this.inFlightPromise) {
      await this.inFlightPromise;
    }
  }

  flushKeepalive(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    const pending = this.dirtyWorkspace ?? this.queuedWorkspace;
    if (!pending) return;

    writeNotesCache(pending, this.remember);
    const payload = JSON.stringify(pending);
    this.dirtyWorkspace = null;
    this.queuedWorkspace = null;

    const write = () =>
      writeRawFile(this.baseUrl, this.token, NOTES_WORKSPACE_PATH, payload, {
        keepalive: true,
        contentType: 'application/json; charset=utf-8',
        override: true,
        fetchFn: this.fetchFn,
      });

    const chain = this.dirEnsured
      ? write()
      : this.ensureNotesDir().then(() => write());

    void chain.catch(() => {
      // Best-effort exit flush; local cache already updated
    });
  }

  dispose(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }
}
