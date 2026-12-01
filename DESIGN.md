# DESIGN.md — Sistema de Diseño Editorial Técnico / Swiss Grid (`jorgeduenas.me`)

> **Versión:** 2.0.0-alpha (Fase 1 — Base de Diseño)  
> **Rama de trabajo:** `feat/astro-editorial-v2`  
> **Stack objetivo:** Astro (Static Site Generation) + Tailwind CSS v4 (`@theme`) + Islas React puntuales  
> **Dominio en producción:** `https://jorgeduenas.me` (GitHub Pages)

---

## 1. Manifiesto Visual y Anti-Patrones Prohibidos

Este proyecto no es una landing page comercial de marketing ni un portafolio genérico oscuro. Es un **portal técnico académico de alta densidad** para docencia universitaria e ingeniería civil (UNSAAC: *Tecnología de Materiales*, *Tecnología del Concreto* y *Construcciones I*), diseñado bajo los principios de **Editorial Técnico / Swiss Grid**:

- **Claridad documental sobre adorno:** fondo claro tipo papel técnico de altísima legibilidad (`#F8F7F4`), grilla estricta de líneas estructurales de `1px`, jerarquía tipográfica marcada y datos numéricos alineados con `tabular-nums`.
- **Cero estética genérica de IA (Regla de Cero Absoluto):**
  - **Prohibidos** los fondos oscuros genéricos (`#050505` / slate-950), gradientes neón, brillos cian/púrpura y *glassmorphism* decorativo.
  - **Prohibidas** las tipografías por defecto: `Inter`, `Roboto`, `Arial`, `Open Sans`, `Helvetica`.
  - **Prohibidos** los emojis en botones, badges o encabezados (`📄`, `🚀`, `⬇️`, `📋`). Los controles usan texto preciso e iconografía lineal de trazo fino (`1.25px`–`1.5px`).
  - **Prohibidas** las sombras pesadas y bordes redondeados tipo burbuja (`rounded-2xl` / `shadow-lg`). Se usan radios arquitectónicos precisos (`2px`, `4px`, `6px`) y elevación sutil tipo lámina técnica.

---

## 2. Tipografía

| Rol | Familia | Uso obligatorio | Notas técnicas |
| :--- | :--- | :--- | :--- |
| **Display / Editorial** | `Newsreader` | Títulos principales (`h1`, `h2`), títulos de sección, cabecera académica | Variable serif de alto contraste editorial (`opsz`), tracking `-0.02em` en títulos grandes |
| **Interfaz / Lectura** | `IBM Plex Sans` | Navegación, cuerpo de texto, descripciones, celdas de tabla, botones | Excelente legibilidad en alta densidad y tablas técnicas |
| **Código / Normativa** | `IBM Plex Mono` | Códigos (`G-TC-08`, `G-TM-11`, `G-CI-SC`), asignaturas (`IC151`, `IC152`, `IC161CCI`), normas (`NTP 400.019:2020`, `ASTM C131`), tamaños y páginas | Siempre con `font-variant-numeric: tabular-nums` |

---

## 3. Paleta de Color y Tokens Semánticos

Todos los valores viven como fuente única de verdad en [`src/styles/globals.css`](src/styles/globals.css) dentro de `@theme`.

### 3.1 Superficies, Tintas y Líneas Estructurales

| Token CSS | Hex | Rol |
| :--- | :--- | :--- |
| `--color-paper` | `#F8F7F4` | Fondo general de página (papel técnico cálido) |
| `--color-surface` | `#FFFFFF` | Superficie de tablas, tarjetas y drawer lateral |
| `--color-surface-subtle` | `#F1EFEA` | Encabezados de tabla, filas alternas y estados hover |
| `--color-ink` | `#141413` | Tinta carbón principal (títulos y datos primarios) |
| `--color-ink-secondary` | `#4A4A46` | Tinta secundaria (resúmenes e indicaciones) |
| `--color-ink-muted` | `#73726C` | Metadatos auxiliares y etiquetas |
| `--color-rule` | `#DCD9D0` | Líneas divisorias estructurales (`1px`) |
| `--color-rule-strong` | `#B8B4A8` | Bordes de controles interactivos y divisores principales |

### 3.2 Acento Principal y Estados

| Token CSS | Hex | Rol |
| :--- | :--- | :--- |
| `--color-accent` | `#1B365D` | Azul plano / *blueprint* Prusia (acciones primarias, enlaces activos) |
| `--color-accent-hover` | `#122643` | Hover de acción primaria |
| `--color-accent-soft` | `#EBF0F7` | Fondo sutil de foco o selección activa |
| `--color-alert` | `#B83A1B` | Terracota estructural (fechas límite próximas, avisos críticos) |
| `--color-ok` | `#1E5631` | Verde óxido técnico (tareas abiertas, estado vigente) |

### 3.3 Codificación Sobria por Asignatura

| Asignatura | Texto (`--color-course-*`) | Fondo (`--color-course-*-bg`) | Borde (`--color-course-*-border`) |
| :--- | :--- | :--- | :--- |
| `IC151` Tecnología de Materiales (M01) | `#7C3A16` | `#FAF1EB` | `#E6CFC1` |
| `IC152` Tecnología del Concreto (M02) | `#1B365D` | `#EEF3F9` | `#C7D6EA` |
| `IC161CCI` Construcciones I (CI-C) | `#234B38` | `#EDF5F0` | `#C3DCCD` |

---

## 4. Arquitectura de Información y UX de Alta Densidad (27+ Documentos)

### 4.1 Navegación y Secciones del Portal
1. **Cabecera fija limpia (sin relleno excesivo):** marca (`Ing. Jorge Luis Dueñas Ttito · UNSAAC`), enlaces a Portafolio (`/`), Repositorio de Guías (`/guias/`), Tareas y Entregas (`/guias/#tareas`), CivilLab (`https://inkaia.tech/civillab/`) y Laboratorio 3D (`https://inkaia.tech/laboratorio-unsaac/`).
2. **Barra de control por asignatura:** pestañas rápidas `Todos (27)`, `IC151 · Tecnología de Materiales (13)`, `IC152 · Tecnología del Concreto (13)`, `IC161CCI · Construcciones I (1)`, más filtro de tipo (`Todos`, `Tomos completos`, `Guías de práctica`) y buscador instantáneo insensible a acentos (por código, título o norma NTP/ASTM/RNE).

### 4.2 Vista Dual de Documentos
- **Vista Tabla Técnica Compacta (por defecto):** pensada para escaneo en < 2 segundos de las 27 guías y manuales. Columnas estrictas: `Código` (mono), `Asignatura` (badge mono), `Título de la Práctica / Manual`, `Normativa Principal` (mono), `Págs. / Tamaño` (`tabular-nums`) y `Acciones` (`Vista previa` en desktop / `Abrir`, `PDF`, `DOCX` si existe, `Copiar enlace`).
- **Vista Tarjetas Modulares (alternable):** grilla Swiss de 2 columnas en desktop (`1` columna en móvil) con resumen técnico y normativa expandida, pensada para exploración detallada.

### 4.3 Visor PDF Lateral (Split-Drawer Responsivo)
- **Escritorio (`>= 1024px`):** al pulsar **Vista previa** o hacer clic en el título de una guía, se despliega un panel lateral derecho fijo (`50%` del viewport o `min(680px, 48vw)`) con `<iframe src="/guias/pdf/..." />`, barra superior con título, norma principal, botón de **Abrir en pestaña nueva** y **Descargar**. Permite revisar cualquier guía sin perder la posición en la tabla.
- **Móvil y Tableta (`< 1024px`):** **prohibido renderizar `<iframe>` embebido de PDF** (previene fallos conocidos de renderizado/scroll en iOS Safari y navegadores móviles). En estos viewports, la acción primaria abre directamente el archivo nativo (`target="_blank"`) o inicia la descarga directa (`download`).

### 4.4 Tareas y Entregas
- Integrado con `public/guias/tareas.json`: soporta entregas vinculadas a una guía (`guiaCodigo`) y trabajos independientes (`guiaCodigo: null`), mostrando curso, título, indicaciones, fecha límite, estado (`abierta` / `proxima` / `cerrada`) y enlace externo validado con `safeHref()` hacia Google Classroom.

---

## 5. Stack Astro + Tailwind v4 y Contrato Estricto de Rutas

- **Framework:** Astro (generación estática pura `output: 'static'`) + `@tailwindcss/vite` (Tailwind CSS v4) + `@astrojs/react` únicamente para la isla interactiva del catálogo/tabla/drawer (`client:load`).
- **Preservación de URLs vivas (Regla Inquebrantable):**
  El build final publicado en GitHub Pages (`dist/`) **DEBE conservar intactas el 100% de las rutas actuales** registradas en `ENLACES_WEB_GUIAS_Y_MANUALES_PDF.md`:
  - `/CNAME` (`jorgeduenas.me`)
  - `/.nojekyll`
  - `/guias/pdf/*.pdf` (los 27 PDFs actuales con idénticos nombres ASCII)
  - `/guias/docx/*.docx` (`Guia_Estructura_Informe_Salida_de_Campo_CI-C.docx`)
  - `/guias/guias.json` y `/guias/tareas.json` (servidos en `/public/guias/` como fuente de datos estática y pública).
- **Seguridad:** Prohibido incluir credenciales, `.secrets/`, tokens o códigos `?cjc=` en el repositorio público.

---

## 6. Hoja de Ruta Orquestada

| Fase | Alcance | Estado |
| :--- | :--- | :--- |
| **Fase 1** | Rama local `feat/astro-editorial-v2`, `DESIGN.md` y tokens Tailwind v4 en `src/styles/globals.css` | **Completada (pendiente revisión del usuario)** |
| **Fase 2** | Inicialización de proyecto Astro + Tailwind CSS v4 + isla React (`package.json`, `astro.config.mjs`, layouts, tipografías) | Pendiente de autorización |
| **Fase 3** | Migración de los 27 documentos a `public/guias/`, implementación de portada editorial (`/`), catálogo dual tabla/tarjetas + drawer desktop (`/guias/`) y sección de Tareas y Entregas | Pendiente |
| **Fase 4** | Build estático, verificación de preservación de las 28 rutas (`/guias/pdf/*` + `/guias/docx/*`), auditoría visual con capturas Playwright (Desktop `1440px` y Mobile `390px`), y despliegue vía GitHub Actions / Pages a `main` | Pendiente |
