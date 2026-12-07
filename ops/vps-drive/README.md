# FileBrowser Quantum en Google Cloud VM (`inkaia-n8n-vm` · `34.45.106.192`)

Despliegue activo de **FileBrowser Quantum** (`gtstef/filebrowser:latest`) detrás de `inkaia-caddy` con CORS habilitado para `https://jorgeduenas.me/drive/`.

## Endpoints HTTPS
- **Inmediato (activo sin tocar DNS):** `https://drive.34-45-106-192.sslip.io`
- **Dominio propio (al agregar registro DNS `A` en Namecheap):** `https://drive.jorgeduenas.me` (`drive` → `34.45.106.192`)

## Estructura en la VM (`/opt/stacks/jorgeduenas-drive/`)
- `compose.yaml`: contenedor `jorgeduenas-drive` en red `inkaia-n8n_default`
- `data/`: almacenamiento de archivos (`/srv`)
- `quantum/config.yaml` y `quantum/database.sqlite`: configuración y base SQLite de FileBrowser Quantum
