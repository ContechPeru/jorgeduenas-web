import React, { useEffect, useMemo, useState } from 'react';

export interface GuiaItem {
  codigo: string;
  numero: number | string;
  curso: string;
  cursoCodigo: string;
  modulo: string;
  titulo: string;
  normaPrincipal: string;
  normas?: string[];
  fechaVersion: string;
  semestre: string;
  paginas: number;
  duracion: string;
  tamanoBytes: number;
  tamanoLegible: string;
  pdf: string;
  docx?: string;
  resumen: string;
  estado: string;
}

export interface GrupoEnlace {
  grupo: string;
  url: string;
}

export interface TareaItem {
  id: string;
  curso: string;
  cursoCodigo: string;
  titulo: string;
  guiaCodigo: string | null;
  indicaciones: string;
  fechaLimite?: string;
  fechaLimiteTexto: string;
  estado: string;
  urlEntrega: string;
  etiquetaBoton?: string;
  enlacesPorGrupo?: GrupoEnlace[];
}

interface Props {
  guias: GuiaItem[];
  tareas: TareaItem[];
  semestre: string;
  actualizado: string;
}

type TipoFiltro = 'todos' | 'tomos' | 'guias';
type VistaModo = 'tabla' | 'tarjetas';
type EstadoTareaFiltro = 'todas' | 'abierta' | 'proxima' | 'cerrada';

function normalizeText(value: unknown): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

function safeHref(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\u0000-\u001F\u007F]/.test(trimmed)) return null;
  if (/^(?:\/\/|\\\\|\/\\|\\\/)/.test(trimmed)) return null;
  if (/^(?:pdf\/|docx\/|\.\/|\/|#)/.test(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed, typeof window !== 'undefined' ? window.location.href : 'https://jorgeduenas.me');
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
  } catch {
    return null;
  }
  return null;
}

function resolveGuiasAsset(relPath: string): string {
  if (relPath.startsWith('/') || relPath.startsWith('http')) return relPath;
  return `/guias/${relPath.replace(/^\.\//, '')}`;
}

function getCourseBadgeStyle(cursoCodigo: string): string {
  if (cursoCodigo === 'IC151') {
    return 'bg-course-m01-bg text-course-m01 border-course-m01-border';
  }
  if (cursoCodigo === 'IC152') {
    return 'bg-course-m02-bg text-course-m02 border-course-m02-border';
  }
  return 'bg-course-ci-bg text-course-ci border-course-ci-border';
}

function getTaskStatusStyle(estadoNorm: string): { label: string; cls: string } {
  if (estadoNorm === 'abierta') {
    return { label: 'Abierta', cls: 'bg-ok-soft text-ok border-course-ci-border' };
  }
  if (estadoNorm === 'proxima') {
    return { label: 'Próxima', cls: 'bg-alert-soft text-alert border-course-m01-border' };
  }
  return { label: 'Cerrada', cls: 'bg-surface-subtle text-ink-muted border-rule' };
}

export default function GuiasPortal({ guias, tareas, semestre, actualizado }: Props) {
  const [cursoActivo, setCursoActivo] = useState<string>('Todos');
  const [tipoFiltro, setTipoFiltro] = useState<TipoFiltro>('todos');
  const [vista, setVista] = useState<VistaModo>('tabla');
  const [busqueda, setBusqueda] = useState<string>('');
  const [estadoTarea, setEstadoTarea] = useState<EstadoTareaFiltro>('todas');
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [previewGuia, setPreviewGuia] = useState<GuiaItem | null>(null);
  const [isDesktop, setIsDesktop] = useState<boolean>(false);

  useEffect(() => {
    const mql = window.matchMedia('(min-width: 1024px)');
    const sync = () => {
      setIsDesktop(mql.matches);
      if (!mql.matches) {
        setPreviewGuia(null);
      }
    };
    sync();
    mql.addEventListener('change', sync);
    return () => mql.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    if (!previewGuia) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPreviewGuia(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewGuia]);

  const courseCounts = useMemo(() => {
    const counts: Record<string, number> = {
      Todos: guias.length,
      IC151: 0,
      IC152: 0,
      IC161CCI: 0,
    };
    guias.forEach((g) => {
      if (counts[g.cursoCodigo] !== undefined) {
        counts[g.cursoCodigo] += 1;
      }
    });
    return counts;
  }, [guias]);

  const activeTasksByGuide = useMemo(() => {
    const map = new Map<string, TareaItem[]>();
    tareas.forEach((t) => {
      if (t.guiaCodigo && normalizeText(t.estado) === 'abierta') {
        const list = map.get(t.guiaCodigo) ?? [];
        list.push(t);
        map.set(t.guiaCodigo, list);
      }
    });
    return map;
  }, [tareas]);

  const guiasFiltradas = useMemo(() => {
    const q = normalizeText(busqueda);
    return guias.filter((g) => {
      if (cursoActivo !== 'Todos' && g.cursoCodigo !== cursoActivo) return false;
      const isTomo = g.codigo.startsWith('TOMO-');
      if (tipoFiltro === 'tomos' && !isTomo) return false;
      if (tipoFiltro === 'guias' && isTomo) return false;
      if (!q) return true;
      const haystack = normalizeText([
        g.codigo,
        g.titulo,
        g.curso,
        g.cursoCodigo,
        g.normaPrincipal,
        ...(g.normas ?? []),
        g.resumen,
      ].join(' '));
      return haystack.includes(q);
    });
  }, [guias, cursoActivo, tipoFiltro, busqueda]);

  const tareasFiltradas = useMemo(() => {
    return tareas.filter((t) => {
      if (estadoTarea === 'todas') return true;
      return normalizeText(t.estado) === estadoTarea;
    });
  }, [tareas, estadoTarea]);

  const handleCopy = async (guia: GuiaItem) => {
    const rel = resolveGuiasAsset(guia.pdf);
    const fullUrl = new URL(rel, window.location.origin).href;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedCode(guia.codigo);
      window.setTimeout(() => {
        setCopiedCode((prev) => (prev === guia.codigo ? null : prev));
      }, 2000);
    } catch {
      // Clipboard blocked gracefully
    }
  };

  const courseTabs = [
    { id: 'Todos', label: 'Todos', shortLabel: 'Todos', count: courseCounts.Todos },
    { id: 'IC151', label: 'IC151 · Tecnología de Materiales', shortLabel: 'IC151 · Materiales', count: courseCounts.IC151 },
    { id: 'IC152', label: 'IC152 · Tecnología del Concreto', shortLabel: 'IC152 · Concreto', count: courseCounts.IC152 },
    { id: 'IC161CCI', label: 'IC161CCI · Construcciones I', shortLabel: 'IC161CCI · Construcciones', count: courseCounts.IC161CCI },
  ];

  return (
    <div className="space-y-16">
      {/* Catálogo de Documentos */}
      <section id="catalogo" className="space-y-5">
        {/* Tabs por asignatura + meta */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-rule pb-4">
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2" role="tablist" aria-label="Filtrar por asignatura">
            {courseTabs.map((tab) => {
              const active = cursoActivo === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setCursoActivo(tab.id)}
                  className={`px-2.5 sm:px-3 py-1.5 text-xs font-mono rounded-sm border transition-colors cursor-pointer ${
                    active
                      ? 'bg-accent text-white border-accent'
                      : 'bg-surface text-ink-secondary border-rule hover:border-rule-strong hover:text-ink'
                  }`}
                >
                  <span className="sm:hidden">{tab.shortLabel}</span>
                  <span className="hidden sm:inline">{tab.label}</span>{' '}
                  <span className="tabular-nums opacity-80">({tab.count})</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 self-start lg:self-auto">
            <span className="font-mono text-[11px] uppercase tracking-wider text-ink-muted mr-1">Vista:</span>
            <button
              type="button"
              onClick={() => setVista('tabla')}
              aria-pressed={vista === 'tabla'}
              className={`px-3 py-1 text-xs font-mono rounded-xs border transition-colors cursor-pointer ${
                vista === 'tabla'
                  ? 'bg-ink text-white border-ink'
                  : 'bg-surface text-ink-secondary border-rule hover:border-rule-strong'
              }`}
            >
              Tabla
            </button>
            <button
              type="button"
              onClick={() => setVista('tarjetas')}
              aria-pressed={vista === 'tarjetas'}
              className={`px-3 py-1 text-xs font-mono rounded-xs border transition-colors cursor-pointer ${
                vista === 'tarjetas'
                  ? 'bg-ink text-white border-ink'
                  : 'bg-surface text-ink-secondary border-rule hover:border-rule-strong'
              }`}
            >
              Tarjetas
            </button>
          </div>
        </div>

        {/* Barra de tipo + buscador */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filtrar por tipo de documento">
            {[
              { id: 'todos', label: 'Todos los documentos' },
              ...(guias.some((g) => g.codigo.startsWith('TOMO-'))
                ? [{ id: 'tomos', label: 'Tomos completos' }]
                : []),
              { id: 'guias', label: 'Guías de práctica' },
            ].map((item) => {
              const active = tipoFiltro === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTipoFiltro(item.id as TipoFiltro)}
                  aria-pressed={active}
                  className={`px-2.5 py-1 text-xs font-medium rounded-xs border transition-colors cursor-pointer ${
                    active
                      ? 'bg-surface-subtle text-ink border-rule-strong'
                      : 'bg-transparent text-ink-muted border-transparent hover:text-ink'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          <div className="w-full md:w-80">
            <label htmlFor="buscador-guias" className="sr-only">
              Buscar guías por código, título o norma técnica
            </label>
            <input
              id="buscador-guias"
              type="search"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Buscar código, ensayo o norma NTP/ASTM..."
              className="w-full px-3 py-2 text-sm bg-surface border border-rule-strong rounded-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
            />
          </div>
        </div>

        {/* Contador */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-ink-muted tabular-nums">
          <p>
            Mostrando <strong className="text-ink">{guiasFiltradas.length}</strong> de {guias.length} documentos · Semestre {semestre}
          </p>
          <p>Actualizado: {actualizado}</p>
        </div>

        {/* Estado vacío */}
        {guiasFiltradas.length === 0 ? (
          <div className="border border-rule bg-surface p-8 text-center rounded-sm space-y-3">
            <p className="text-sm text-ink-secondary">
              No hay documentos que coincidan con el filtro o término de búsqueda.
            </p>
            <button
              type="button"
              onClick={() => {
                setCursoActivo('Todos');
                setTipoFiltro('todos');
                setBusqueda('');
              }}
              className="px-3.5 py-1.5 text-xs font-mono uppercase tracking-wider border border-rule-strong bg-surface-subtle text-ink rounded-xs hover:border-accent cursor-pointer"
            >
              Restablecer filtros
            </button>
          </div>
        ) : vista === 'tabla' ? (
          /* Vista Tabla Técnica Compacta (Default) */
          <div className="border border-rule bg-surface rounded-sm overflow-x-auto shadow-(--shadow-sheet)">
            <table className="swiss-table text-sm">
              <thead>
                <tr>
                  <th className="px-3 py-2.5 w-24 sm:w-28">Código</th>
                  <th className="px-3.5 py-2.5 w-28 hidden sm:table-cell">Curso</th>
                  <th className="px-3 py-2.5">Título del Documento</th>
                  <th className="px-3.5 py-2.5 hidden xl:table-cell">Normativa Principal</th>
                  <th className="px-3.5 py-2.5 w-32 text-right hidden md:table-cell">Págs. / Peso</th>
                  <th className="px-3 py-2.5 text-right sm:w-64">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {guiasFiltradas.map((guia) => {
                  const pdfUrl = safeHref(resolveGuiasAsset(guia.pdf)) ?? '#';
                  const docxUrl = guia.docx ? safeHref(resolveGuiasAsset(guia.docx)) : null;
                  const activeTasks = activeTasksByGuide.get(guia.codigo) ?? [];
                  const isPreviewing = isDesktop && previewGuia?.codigo === guia.codigo;

                  return (
                    <tr key={guia.codigo} className={isPreviewing ? 'bg-accent-soft/60' : ''}>
                      <td className="px-3 py-3 font-mono text-xs font-semibold text-ink whitespace-nowrap tabular-nums">
                        <div>{guia.codigo}</div>
                        <span
                          className={`mt-1 inline-block sm:hidden font-mono text-[10px] font-medium px-1.5 py-0.5 border rounded-xs ${getCourseBadgeStyle(
                            guia.cursoCodigo
                          )}`}
                        >
                          {guia.cursoCodigo}
                        </span>
                      </td>
                      <td className="px-3.5 py-3 whitespace-nowrap hidden sm:table-cell">
                        <span
                          className={`inline-block font-mono text-[11px] font-medium px-2 py-0.5 border rounded-xs ${getCourseBadgeStyle(
                            guia.cursoCodigo
                          )}`}
                        >
                          {guia.cursoCodigo}
                        </span>
                      </td>
                      <td className="px-3 py-3 min-w-[160px] sm:min-w-[220px]">
                        <div className="space-y-0.5">
                          <button
                            type="button"
                            onClick={() => {
                              if (isDesktop) {
                                setPreviewGuia(guia);
                              } else {
                                window.open(pdfUrl, '_blank', 'noopener');
                              }
                            }}
                            className="text-left text-xs sm:text-sm font-medium text-ink hover:text-accent transition-colors cursor-pointer"
                          >
                            {guia.titulo}
                          </button>
                          <p className="font-mono text-[11px] text-ink-muted xl:hidden">{guia.normaPrincipal}</p>
                          <p className="font-mono text-[11px] text-ink-muted md:hidden tabular-nums">
                            {guia.paginas} págs · {guia.tamanoLegible}
                          </p>
                          {activeTasks.length > 0 && (
                            <div className="pt-1">
                              {activeTasks.map((task) => {
                                const taskUrl = safeHref(task.urlEntrega);
                                if (!taskUrl) return null;
                                return (
                                  <a
                                    key={task.id}
                                    href={taskUrl}
                                    target="_blank"
                                    rel="noopener"
                                    className="inline-block font-mono text-[11px] font-medium text-ok hover:underline"
                                  >
                                    Entrega activa ({task.fechaLimiteTexto})
                                  </a>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="px-3.5 py-3 hidden xl:table-cell font-mono text-xs text-ink-secondary max-w-xs">
                        {guia.normaPrincipal}
                      </td>
                      <td className="px-3.5 py-3 text-right font-mono text-xs text-ink-muted whitespace-nowrap tabular-nums hidden md:table-cell">
                        {guia.paginas} págs · {guia.tamanoLegible}
                      </td>
                      <td className="px-3 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          {isDesktop ? (
                            <button
                              type="button"
                              onClick={() => setPreviewGuia(guia)}
                              className={`hidden lg:inline-flex items-center px-2.5 py-1 text-xs font-mono border rounded-xs transition-colors cursor-pointer ${
                                isPreviewing
                                  ? 'bg-accent text-white border-accent'
                                  : 'bg-surface text-accent border-accent/40 hover:bg-accent-soft'
                              }`}
                            >
                              {isPreviewing ? 'En visor' : 'Vista previa'}
                            </button>
                          ) : null}
                          <a
                            href={pdfUrl}
                            target="_blank"
                            rel="noopener"
                            className="inline-flex items-center px-2.5 py-1 text-xs font-mono border border-rule-strong bg-surface text-ink rounded-xs hover:border-accent hover:text-accent transition-colors"
                          >
                            Ver PDF
                          </a>
                          <a
                            href={pdfUrl}
                            download
                            className="hidden sm:inline-flex items-center px-2.5 py-1 text-xs font-mono border border-rule bg-surface-subtle text-ink-secondary rounded-xs hover:border-rule-strong hover:text-ink transition-colors"
                          >
                            PDF
                          </a>
                          {docxUrl && (
                            <a
                              href={docxUrl}
                              download
                              className="inline-flex items-center px-2.5 py-1 text-xs font-mono border border-rule bg-surface-subtle text-ink-secondary rounded-xs hover:border-rule-strong hover:text-ink transition-colors"
                            >
                              DOCX
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => handleCopy(guia)}
                            className="hidden sm:inline-flex items-center px-2 py-1 text-xs font-mono border border-rule bg-transparent text-ink-muted rounded-xs hover:border-rule-strong hover:text-ink transition-colors cursor-pointer"
                            title="Copiar enlace directo al PDF"
                          >
                            {copiedCode === guia.codigo ? 'Copiado' : 'Copiar'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          /* Vista Tarjetas Modulares */
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {guiasFiltradas.map((guia) => {
              const pdfUrl = safeHref(resolveGuiasAsset(guia.pdf)) ?? '#';
              const docxUrl = guia.docx ? safeHref(resolveGuiasAsset(guia.docx)) : null;
              const activeTasks = activeTasksByGuide.get(guia.codigo) ?? [];

              return (
                <article
                  key={guia.codigo}
                  className="border border-rule bg-surface p-5 rounded-sm flex flex-col justify-between gap-4 shadow-(--shadow-sheet)"
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`font-mono text-[11px] font-medium px-2 py-0.5 border rounded-xs ${getCourseBadgeStyle(
                          guia.cursoCodigo
                        )}`}
                      >
                        {guia.codigo} · {guia.cursoCodigo}
                      </span>
                      <span className="font-mono text-xs text-ink-muted tabular-nums">
                        {guia.paginas} págs · {guia.tamanoLegible}
                      </span>
                    </div>

                    <div>
                      <h3 className="text-lg font-semibold text-ink leading-snug">{guia.titulo}</h3>
                      <p className="text-xs font-mono text-accent mt-1">{guia.normaPrincipal}</p>
                    </div>

                    <p className="text-sm text-ink-secondary leading-relaxed">{guia.resumen}</p>
                  </div>

                  <div className="pt-3 border-t border-rule flex flex-wrap items-center gap-2">
                    {isDesktop && (
                      <button
                        type="button"
                        onClick={() => setPreviewGuia(guia)}
                        className="hidden lg:inline-flex items-center px-3 py-1.5 text-xs font-mono bg-accent text-white rounded-xs hover:bg-accent-hover transition-colors cursor-pointer"
                      >
                        Vista previa
                      </button>
                    )}
                    <a
                      href={pdfUrl}
                      target="_blank"
                      rel="noopener"
                      className="inline-flex items-center px-3 py-1.5 text-xs font-mono border border-rule-strong bg-surface text-ink rounded-xs hover:border-accent transition-colors"
                    >
                      Ver PDF
                    </a>
                    <a
                      href={pdfUrl}
                      download
                      className="inline-flex items-center px-3 py-1.5 text-xs font-mono border border-rule bg-surface-subtle text-ink-secondary rounded-xs hover:text-ink transition-colors"
                    >
                      Descargar PDF
                    </a>
                    {docxUrl && (
                      <a
                        href={docxUrl}
                        download
                        className="inline-flex items-center px-3 py-1.5 text-xs font-mono border border-rule bg-surface-subtle text-ink-secondary rounded-xs hover:text-ink transition-colors"
                      >
                        Descargar DOCX
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => handleCopy(guia)}
                      className="inline-flex items-center px-3 py-1.5 text-xs font-mono border border-rule bg-transparent text-ink-muted rounded-xs hover:text-ink transition-colors cursor-pointer"
                    >
                      {copiedCode === guia.codigo ? 'Copiado' : 'Copiar enlace'}
                    </button>

                    {activeTasks.map((task) => {
                      const taskUrl = safeHref(task.urlEntrega);
                      if (!taskUrl) return null;
                      return (
                        <a
                          key={task.id}
                          href={taskUrl}
                          target="_blank"
                          rel="noopener"
                          className="ml-auto inline-flex items-center px-3 py-1.5 text-xs font-mono bg-ok text-white rounded-xs hover:opacity-90 transition-opacity"
                        >
                          {task.etiquetaBoton || 'Entregar'}
                        </a>
                      );
                    })}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Sección Tareas y Entregas */}
      <section id="tareas" className="border-t border-rule pt-12 space-y-6">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <span className="font-mono text-xs uppercase tracking-[0.12em] text-ink-muted">Evaluación Continua</span>
            <h2 className="font-editorial text-3xl text-ink mt-1">Tareas y Entregas en Classroom</h2>
            <p className="text-sm text-ink-secondary mt-1">
              Informes de prácticas de laboratorio y trabajos encargados independientes.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filtrar tareas por estado">
            {[
              { id: 'todas', label: 'Todas' },
              { id: 'abierta', label: 'Abiertas' },
              { id: 'proxima', label: 'Próximas' },
              { id: 'cerrada', label: 'Cerradas' },
            ].map((item) => {
              const active = estadoTarea === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setEstadoTarea(item.id as EstadoTareaFiltro)}
                  aria-pressed={active}
                  className={`px-3 py-1 text-xs font-mono rounded-xs border transition-colors cursor-pointer ${
                    active
                      ? 'bg-accent text-white border-accent'
                      : 'bg-surface text-ink-secondary border-rule hover:border-rule-strong'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {tareasFiltradas.map((tarea) => {
            const st = getTaskStatusStyle(normalizeText(tarea.estado));
            const mainUrl = safeHref(tarea.urlEntrega);
            return (
              <article
                key={tarea.id}
                className="border border-rule bg-surface p-5 rounded-sm flex flex-col justify-between gap-4 shadow-(--shadow-sheet)"
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`font-mono text-[11px] font-medium px-2 py-0.5 border rounded-xs ${getCourseBadgeStyle(
                          tarea.cursoCodigo
                        )}`}
                      >
                        {tarea.cursoCodigo}
                      </span>
                      <span className="font-mono text-[11px] px-2 py-0.5 border border-rule bg-surface-subtle text-ink-secondary rounded-xs">
                        {tarea.guiaCodigo ? `Guía ${tarea.guiaCodigo}` : 'Trabajo independiente'}
                      </span>
                    </div>
                    <span className={`font-mono text-[11px] font-medium px-2 py-0.5 border rounded-xs ${st.cls}`}>
                      {st.label}
                    </span>
                  </div>

                  <div>
                    <h3 className="text-base font-semibold text-ink leading-snug">{tarea.titulo}</h3>
                    <p className="font-mono text-xs text-ink-muted tabular-nums mt-1">
                      Fecha límite: {tarea.fechaLimiteTexto}
                    </p>
                  </div>

                  <p className="text-sm text-ink-secondary leading-relaxed">{tarea.indicaciones}</p>
                </div>

                <div className="pt-3 border-t border-rule flex flex-wrap items-center gap-2">
                  {mainUrl && (
                    <a
                      href={mainUrl}
                      target="_blank"
                      rel="noopener"
                      className="inline-flex items-center px-3.5 py-1.5 text-xs font-mono bg-accent text-white rounded-xs hover:bg-accent-hover transition-colors"
                    >
                      {tarea.etiquetaBoton || 'Ir a Classroom'}
                    </a>
                  )}
                  {Array.isArray(tarea.enlacesPorGrupo) &&
                    tarea.enlacesPorGrupo.map((grp) => {
                      const grpUrl = safeHref(grp.url);
                      if (!grpUrl) return null;
                      return (
                        <a
                          key={grp.grupo}
                          href={grpUrl}
                          target="_blank"
                          rel="noopener"
                          className="inline-flex items-center px-2.5 py-1.5 text-xs font-mono border border-rule-strong bg-surface-subtle text-ink rounded-xs hover:border-accent transition-colors"
                        >
                          {grp.grupo}
                        </a>
                      );
                    })}
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Visor PDF Lateral — ESTRICTAMENTE solo Desktop >= 1024px */}
      {isDesktop && previewGuia && (
        <div
          className="fixed inset-0 z-50 hidden lg:flex justify-end bg-ink/25"
          role="dialog"
          aria-modal="true"
          aria-label={`Vista previa de ${previewGuia.titulo}`}
          onClick={(e) => {
            if (e.target === e.currentTarget) setPreviewGuia(null);
          }}
        >
          <aside className="w-[min(700px,48vw)] h-full bg-surface border-l border-rule-strong shadow-(--shadow-drawer) flex flex-col">
            <div className="p-4 border-b border-rule flex items-start justify-between gap-4 bg-surface-subtle">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-accent">{previewGuia.codigo}</span>
                  <span className="font-mono text-xs text-ink-muted tabular-nums">
                    {previewGuia.paginas} págs · {previewGuia.tamanoLegible}
                  </span>
                </div>
                <h3 className="text-base font-semibold text-ink truncate">{previewGuia.titulo}</h3>
                <p className="font-mono text-[11px] text-ink-muted truncate">{previewGuia.normaPrincipal}</p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewGuia(null)}
                className="px-2.5 py-1 text-xs font-mono border border-rule-strong bg-surface text-ink rounded-xs hover:border-accent cursor-pointer shrink-0"
              >
                Cerrar
              </button>
            </div>

            <div className="px-4 py-2.5 border-b border-rule bg-surface flex flex-wrap items-center gap-2">
              <a
                href={safeHref(resolveGuiasAsset(previewGuia.pdf)) ?? '#'}
                target="_blank"
                rel="noopener"
                className="px-3 py-1 text-xs font-mono bg-accent text-white rounded-xs hover:bg-accent-hover transition-colors"
              >
                Abrir en pestaña
              </a>
              <a
                href={safeHref(resolveGuiasAsset(previewGuia.pdf)) ?? '#'}
                download
                className="px-3 py-1 text-xs font-mono border border-rule-strong bg-surface-subtle text-ink rounded-xs hover:border-accent transition-colors"
              >
                Descargar PDF
              </a>
              {previewGuia.docx && (
                <a
                  href={safeHref(resolveGuiasAsset(previewGuia.docx)) ?? '#'}
                  download
                  className="px-3 py-1 text-xs font-mono border border-rule-strong bg-surface-subtle text-ink rounded-xs hover:border-accent transition-colors"
                >
                  Descargar DOCX
                </a>
              )}
              <button
                type="button"
                onClick={() => handleCopy(previewGuia)}
                className="px-3 py-1 text-xs font-mono border border-rule bg-surface text-ink-secondary rounded-xs hover:border-rule-strong cursor-pointer"
              >
                {copiedCode === previewGuia.codigo ? 'Copiado' : 'Copiar enlace'}
              </button>
            </div>

            <iframe
              src={safeHref(resolveGuiasAsset(previewGuia.pdf)) ?? ''}
              title={previewGuia.titulo}
              className="w-full flex-1 border-0 bg-paper"
            />
          </aside>
        </div>
      )}
    </div>
  );
}
