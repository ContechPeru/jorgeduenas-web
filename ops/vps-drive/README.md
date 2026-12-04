# Despliegue de FileBrowser Privado en VPS Hostinger (`2.24.87.5`)

Este servicio provee un gestor de documentos privado con carga/descarga ilimitada sobre el disco del VPS, accesible vía HTTPS para vincularse con `https://jorgeduenas.me/drive/`.

## 1. DNS
En tu proveedor DNS de `jorgeduenas.me`, crea un registro `A`:
- **Host / Nombre:** `drive`
- **Valor:** `2.24.87.5`

## 2. Despliegue en el VPS
```bash
mkdir -p /opt/jorgeduenas-drive/data /opt/jorgeduenas-drive/config
touch /opt/jorgeduenas-drive/config/filebrowser.db
cat << 'EOF' > /opt/jorgeduenas-drive/config/settings.json
{
  "port": 80,
  "baseURL": "",
  "address": "",
  "log": "stdout",
  "database": "/database/filebrowser.db",
  "root": "/srv"
}
EOF
chown -R 1000:1000 /opt/jorgeduenas-drive
```

Copia `docker-compose.yml` a `/opt/jorgeduenas-drive/docker-compose.yml` y levanta el contenedor:
```bash
cd /opt/jorgeduenas-drive && docker compose up -d
```

Agrega el bloque de `Caddyfile` a tu configuración de Caddy y recárgalo (`systemctl reload caddy` o `docker exec caddy caddy reload --config /etc/caddy/Caddyfile`).

> **Nota de seguridad:** Cambia la contraseña inicial (`admin` / `admin`) inmediatamente después del primer inicio de sesión en `https://drive.jorgeduenas.me`.
