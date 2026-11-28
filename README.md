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

## Publicación existente y cambios futuros

El sitio ya está publicado en <https://llanderalarteaga.github.io/vr-monitor/>. Para un cambio posterior, trabaja en el repositorio existente de `LlanderalArteaga`, confirma el remoto configurado, revisa `git status`, ejecuta `node --test tests/*.test.mjs`, inspecciona el diff y publica mediante el flujo de GitHub Pages ya configurado. No crees un repositorio duplicado ni agregues secretos.

## Validación confirmada

El usuario confirmó que API y RDS estuvieron disponibles, WSS conectó y el dashboard recibió cambios en tiempo real desde el aula. La tabla histórica y los eventos se contrastaron con información real.

### Prueba de desconexión y recuperación de red aprobada

El usuario desconectó Internet en la computadora mientras el dashboard de GitHub Pages permanecía abierto. API REST y base de datos mostraron «No disponible», y WSS «Sin red». Al restaurar Internet, WSS indicó temporalmente «Reconectando» en naranja y después los tres indicadores volvieron automáticamente a verde, sin recargar la página.

Chrome DevTools confirmó una nueva conexión WebSocket con HTTP 101. Después de reconectar, las consultas GET `health`, `ready`, `ultimos`, `dashboard` y `eventos` respondieron HTTP 200; el histórico del intento #15 se conservó. Queda aprobada la detección de pérdida de conexión, la reconexión automática WSS y la recuperación de datos mediante REST. Esta es evidencia confirmada por el usuario, no una prueba ejecutada desde este entorno.

La validación final reflejó el intento #14 `FINALIZADO` (20 aciertos, 1 error, 95.24%, 06:20, 21 eventos) y el intento #15 `CANCELADO` (2 aciertos, 0 errores, 100%, 00:40, 2 eventos). El usuario confirmó persistencia al recargar y verificación en MySQL Workbench/procedimientos almacenados. Se usó el emulador WebXR de Chrome; esto no confirma una prueba con Meta Quest 3 físico.

La API REST usa `https://vr-proxy-five.vercel.app/api`; el WSS se conecta directamente a `wss://vr-practica33.duckdns.org/ws/monitor`, nunca a Vercel. Salud/readiness están en `https://vr-practica33.duckdns.org/api/health` y `/api/ready`. La validación en hardware Meta Quest 3 sigue pendiente.
