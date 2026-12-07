/**
 * Shared TypeScript contracts for FileBrowser Quantum REST API
 * and the NotebookLM/Notion/OneNote-style Notes & Execution workspace.
 */

export type DriveResourceType = 'directory' | (string & {});

export interface DriveFolderItem {
  name: string;
  size: number;
  modified: string;
  type: 'directory';
  hidden?: boolean;
  hasPreview?: boolean;
  path?: string;
}

export interface DriveFileItem {
  name: string;
  size: number;
  modified: string;
  type: string;
  hidden?: boolean;
  hasPreview?: boolean;
  viewToken?: string;
  path?: string;
}

export interface DriveResource {
  name: string;
  path: string;
  size: number;
  type: DriveResourceType;
  modified: string;
  hasPreview: boolean;
  viewToken?: string;
  content?: string;
  folders?: DriveFolderItem[];
  files?: DriveFileItem[];
}

export interface DriveSearchItem {
  path: string;
  name?: string;
  type: DriveResourceType;
  size: number;
  modified?: string;
  source?: string;
}

export interface UploadProgressEvent {
  loaded: number;
  total: number;
  percent: number;
}

export type UploadProgressCallback = (progress: UploadProgressEvent) => void;

export type DrivePatchAction = 'rename' | 'move' | 'copy';

export interface DrivePatchItem {
  fromSource: string;
  fromPath: string;
  toSource: string;
  toPath: string;
}

export interface DriveStoredAuth {
  baseUrl: string;
  token: string;
  remember: boolean;
}

export type DriveErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'RATE_LIMITED'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'NETWORK'
  | 'ABORTED'
  | 'HTTP_ERROR';

export interface DriveWriteRawOptions {
  keepalive?: boolean;
  contentType?: string;
  override?: boolean;
  signal?: AbortSignal;
}

export type HighlightColor = 'none' | 'amber' | 'blue' | 'terracotta';

export interface NoteLinkedDoc {
  id: string;
  path: string;
  name: string;
  label?: string;
}

export interface NoteChecklistItem {
  id: string;
  text: string;
  completed: boolean;
  completedAt?: string;
  highlight: HighlightColor;
  linkedDocPath?: string;
}

export interface NoteFolder {
  id: string;
  name: string;
  createdAt: string;
}

export type NoteSourceTag = 'manual' | 'ai-import' | 'file-import';

export interface WorkspaceNote {
  id: string;
  folderId: string;
  title: string;
  dateKey: string; // "YYYY-MM-DD" in America/Lima
  createdAt: string;
  updatedAt: string;
  bodyMarkdown: string;
  items: NoteChecklistItem[];
  linkedDocs: NoteLinkedDoc[];
  highlight: HighlightColor;
  sourceTag?: NoteSourceTag;
}

export interface NotesWorkspaceV1 {
  version: 1;
  updatedAt: string;
  folders: NoteFolder[];
  notes: WorkspaceNote[];
  deletedNoteIds?: Record<string, string>;
  deletedFolderIds?: Record<string, string>;
}

export interface NoteDateGroup {
  dateKey: string;
  label: string;
  notes: WorkspaceNote[];
}

export type NotesSyncStatus = 'idle' | 'loading' | 'saving' | 'saved' | 'error';

export type PreviewKind =
  | 'pdf'
  | 'image'
  | 'markdown'
  | 'docx'
  | 'csv'
  | 'text'
  | 'unsupported';
