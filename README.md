# Dashboard remoto · Práctica 3.3

Sitio estático de solo lectura, creado con HTML5, CSS, Bootstrap 5 y módulos JavaScript ES. No necesita servidor de aplicación ni proceso de build. Obtiene REST desde Vercel y abre WSS directamente a EC2/Nginx.

## URLs públicas configuradas

- API REST por Vercel: `https://vr-proxy-five.vercel.app/api`
- WSS directo a EC2: `wss://vr-practica33.duckdns.org/ws/monitor`
- Swagger del backend: `https://vr-practica33.duckdns.org/docs`
- Origen GitHub Pages autorizado por el backend (confirmado por el propietario): `https://llanderalarteaga.github.io`

Las URL públicas se centralizan en `config.mjs`. No hay credenciales ni token en el navegador. Las solicitudes REST usan `cache: "no-store"`; el frontend nunca realiza escrituras.

## Funciones

- Estado real de `/api/health`, `/api/ready` y WSS; el estado de base de datos proviene de la prueba de readiness.
- Snapshot y cambios confirmados por WebSocket, filtrados por secuencia por conexión. Reiniciar la conexión acepta un snapshot con secuencia nueva y REST se descarta si llega después de datos WSS más recientes.
- Reconexión exponencial con jitter, `ping` JSON cada 20 segundos y seguimiento de `heartbeat`/`pong`. El indicador de última actividad VR solo cambia con eventos de intento o clasificación; el heartbeat se muestra por separado.
- Intento más reciente, estado, aciertos, errores, precisión, progreso, duración y cuatro contenedores con tiempo de finalización.
- Tabla del histórico ordenada por fecha de inicio e ID descendente, limitada visualmente a diez filas. Seleccionar un intento carga por REST su dashboard y sus eventos de clasificación.
- Los IDs de intento reemplazan sus filas; los eventos se deduplican por `id_evento` o `clave_evento`. El HTML de datos recibidos se crea con nodos y `textContent`.
- Estados vacíos, errores de red, estados visuales `EN_CURSO`, `FINALIZADO` y `CANCELADO`, accesibilidad móvil y Bootstrap 5.3.9 con Subresource Integrity.

La comprobación de salud se repite cada 45 segundos para reflejar el estado de REST/RDS; no reemplaza el flujo de datos en tiempo real, que llega por WSS. El intento abierto no se finaliza ni cancela desde este dashboard.

## Uso local

Para servir archivos ES modules desde HTTP, abre PowerShell en esta carpeta y ejecuta:

```powershell
python -m http.server 5500
```

Abre `http://localhost:5500/`. La vista estática carga, pero las llamadas al API/WSS pueden ser rechazadas por CORS y la validación de Origin porque el backend solo permite el origen GitHub Pages confirmado. No se cambió la configuración del backend para autorizar `localhost`. La prueba funcional real debe hacerse desde GitHub Pages; no abras el HTML con `file://`.

## Pruebas locales automatizadas

Las pruebas unitarias no necesitan servidor, paquetes ni conexión a AWS. Usan fixtures sintéticos solo dentro de `tests/` y Node.js como ejecutor de pruebas, nunca como backend:

```powershell
node --test tests/*.test.mjs
```

Verifican snapshots, heartbeat, secuencias duplicadas/antiguas y reiniciadas al reconectar, deduplicación de eventos, orden/límite del histórico, prioridad WSS sobre una respuesta REST tardía y ciclo de reconexión. No simulan ni afirman disponibilidad real de AWS.

## Publicación manual en GitHub Pages

El repositorio local `vr-monitor` ya existe. No ejecutes `git init`. Cuando vayas a publicar:

1. Crea en la organización `LlanderalArteaga` un repositorio público vacío llamado `vr-monitor`, sin generar README, licencia ni `.gitignore` desde GitHub.
2. En esta carpeta comprueba la rama y el estado local. Agrega el remoto solo si no hay uno configurado:

   ```powershell
   git branch --show-current
   git remote -v
   git remote add origin https://github.com/LlanderalArteaga/vr-monitor.git
   git status --short
   ```

   Si `origin` ya existe, no lo dupliques; comprueba que apunte al repositorio correcto. Revisa que no haya `.env`, tokens ni claves antes del commit.

3. Guarda los archivos de esta fase en un commit local. Después publica la rama que indique `git branch --show-current`:

   ```powershell
   git add .gitignore .nojekyll README.md index.html config.mjs api.mjs state.mjs websocket.mjs app.mjs styles.css tests
   git commit -m "Implement remote monitoring dashboard"
   git push -u origin NOMBRE_DE_RAMA
   ```

4. En GitHub abre **Settings → Pages**. Elige **Deploy from a branch**, selecciona `main` y la carpeta `/(root)`, y guarda. Si el repositorio usa otra rama publicada, selecciona esa rama.
5. Cuando Pages indique el sitio listo, abre `https://llanderalarteaga.github.io/vr-monitor/`. Los recursos locales usan rutas relativas (`./`), por lo que funcionan bajo el prefijo `/vr-monitor/`.

No se realizó commit, push ni despliegue durante esta fase.

## Comprobación posterior a publicación

Abre DevTools → **Network** y verifica:

1. `GET https://vr-proxy-five.vercel.app/api/health` y `/ready` responden 200; la interfaz muestra API y base de datos disponibles.
2. `wss://vr-practica33.duckdns.org/ws/monitor` establece conexión y entrega primero `snapshot`; después llegan `heartbeat` y, durante cambios confirmados, los eventos del backend.
3. En `https://vr-proxy-five.vercel.app/api/intentos/ultimos` se ven los últimos registros; al seleccionar una fila se consultan `/api/intentos/{id}/dashboard` y `/api/intentos/{id}/eventos`.
4. El histórico y los indicadores cambian sin recargar la página. Si no existen intentos o eventos, se muestra un estado vacío en vez de inventar datos.

Las pruebas del propietario informadas el 27 de noviembre de 2026 confirman el proxy, CORS preflight/GET, `no-store`, `X-Vercel-Cache: MISS` y origen permitido. Esos resultados son antecedentes de infraestructura; no son una prueba de este dashboard publicado, que aún no existe.
