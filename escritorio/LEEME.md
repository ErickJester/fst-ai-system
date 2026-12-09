# Sistema FST: aplicación de escritorio (opción C, sin Docker)

Un solo instalador de Windows (`FST-Escritorio-X.Y.Z.exe`) que trae todo lo que el sistema necesita: **se abre en su propia ventana, sin navegador, y el laboratorio no instala ni ve Docker**. Sigue sirviendo a las otras PCs de la red (hasta 4 usuarios, RNF-13): la PC del laboratorio es el servidor y las demás se conectan a ella.

El paquete con Docker (`portable\`, `docker-compose.yml`) **no se tocó** y sigue funcionando; esta opción corre en paralelo.

## Qué lleva

| Pieza | Docker (hoy) | Aplicación de escritorio |
|---|---|---|
| Base de datos | contenedor `postgres:16.15-alpine` | PostgreSQL 16.15 portable (binarios de EDB), en `C:\ProgramData\FST\pgdata`, con la misma colación `C` que la imagen alpine |
| Backend | contenedor Spring Boot | el mismo `.jar` con un JRE 21 reducido (`jlink`) |
| Página y `/api` | nginx | **el propio backend** (`FiltroEscritorio`): sirve la página compilada, reenvía `/api/...` sin el prefijo y devuelve `index.html` para las rutas de la página. Solo existe si `WEB_DIR` tiene valor: con Docker no hace nada |
| Worker | contenedor Python 3.12 + torch CPU | Python 3.12.10 embebido, las mismas bibliotecas con versión exacta y `torch 2.14.1+cpu` |
| ffmpeg / ffprobe | dentro de las imágenes | `runtime\ffmpeg` |
| Orquestación | `iniciar.bat`, `detener.bat`, reinicios de Docker | el supervisor (`app\supervisor.js`) dentro de la ventana |
| Ventana | navegador | Electron (`app\main.js`) |

## Carpetas

- `app\` — la ventana y el supervisor (Electron). `supervisor.js` arranca la base, el backend y el worker en orden, espera `/api/health`, reinicia lo que se caiga (con espera creciente) y apaga todo limpio. `headless.js` es el mismo supervisor sin ventana.
- `construir.ps1` — arma `salida\FST` (ver abajo).
- `instalador\` — `FST.iss` (Inno Setup 6), los textos del asistente y `servidor_sin_ventana.cmd`.
- `migrar_desde_docker.ps1` — pasa los datos del sistema con Docker a este.
- `salida\`, `descargas\` — lo que se genera y lo que se descarga (no van al repositorio).

Datos del laboratorio (no se borran al actualizar ni al desinstalar): `C:\ProgramData\FST` → `config.env`, `pgdata\`, `archivos\` (videos y reportes), `respaldos\` (pg_dump diario), `logs\`.

## Construir el instalador

Hace falta: Node y npm, JDK 21, Python 3.12 de 64 bits, ffmpeg en el `PATH`, el modelo en `modelos\fst_cnn_seg.pt`, Inno Setup 6 e internet la primera vez (PostgreSQL ≈ 330 MB, torch ≈ 125 MB, Electron ≈ 110 MB; quedan en `descargas\`).

```powershell
powershell -ExecutionPolicy Bypass -File escritorio\construir.ps1
& "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe" /DVersion=1.22.0 escritorio\instalador\FST.iss
```

Sale `escritorio\salida\FST-Escritorio-1.22.0.exe` (≈ 0.8 GB comprimido, ≈ 2 GB instalado). `construir.ps1` acepta `-OmitirWeb`, `-OmitirBackend`, `-OmitirJre`, `-OmitirPg`, `-OmitirPython` y `-SinElectron` para rehacer solo una parte.

## Uso

1. **Instalar** (pide administrador: instala en `Program Files`, abre el firewall para la red privada del laboratorio y, si se marca, crea la tarea que prende el servidor al encender la PC).
2. **Primera vez**: la ventana pregunta si esta PC es el **servidor** (llena la cuenta del administrador; la contraseña es temporal) o un **cliente** (escribe `http://PC-LAB:8088`).
3. Cerrar la ventana **no** apaga el servidor: sigue en la bandeja. Para detenerlo: clic derecho en el icono → *Salir*.
4. Otras PCs: instalan lo mismo y eligen *cliente*, o abren la dirección del servidor en un navegador.

Apagado desde fuera: crear el archivo `C:\ProgramData\FST\detener.flag` apaga el programa (y los servicios, si los llevaba él o el servidor sin ventana).

## Migrar los datos desde Docker

Con Docker Desktop abierto y la aplicación de escritorio instalada (sin abrir), en PowerShell como administrador:

```powershell
powershell -ExecutionPolicy Bypass -File escritorio\migrar_desde_docker.ps1 -EnvDocker C:\FST\portable\.env
```

Hace `pg_dump` de la base del contenedor, copia los videos y reportes del volumen y reutiliza la configuración del `.env`. **No borra nada de Docker.**

## Lo que se probó (en esta PC, sin Docker corriendo)

- `FiltroEscritorioTest`: 7 pruebas (quita `/api`, sirve la página, ruta de la página → `index.html`, caché de `/assets/`, 404, nada sale de `WEB_DIR`, solo GET/HEAD fuera de `/api`).
- Arranque desde cero con `headless.js` y con `FST.exe`: crea la base, aplica el esquema, arranca backend y worker, `/api/health` = 200, la página y el login responden, el respaldo diario con `pg_dump` funciona.
- Un análisis real de punta a punta: experimento, video del Día 2 de 90 s (1920×1080) subido por la API, análisis completado (4 especímenes, nivel agrupado) en unos 2 min y medio.
- La ventana: formulario de primera vez, arranque de servicios, cerrar a la bandeja, conectarse a un servidor ya corriendo (no arranca otro), apagado con `detener.flag`.
- `--importar`: restaura un `pg_dump -Fc` en una instalación nueva (1 experimento y 1 análisis recuperados).
- El instalador compila (`ISCC`, 0.76 GB).

## Lo que NO se probó todavía

- **Instalación en una PC limpia, sin las herramientas de desarrollo** (la prueba que falta y la más importante), ni la regla del firewall, ni la tarea del servidor al encender la PC, ni desinstalar.
- **Equivalencia con el sistema en Docker**: no se corrió el mismo video en los dos para comparar segundo a segundo. torch es la misma versión, pero el sistema operativo es otro.
- Videos de 5 minutos completos, varios análisis seguidos, la pausa «no se ve» y la revisión segundo a segundo, y el acceso desde otra PC de la red.
- `migrar_desde_docker.ps1` completo (Docker estaba apagado): solo se probó la parte de `--importar`.

## Diferencias y riesgos conocidos

- **Avance del análisis.** `vigilancia.py` lee `/proc/<pid>/fdinfo` para saber por dónde va el video, y eso no existe en Windows. El worker usa su alternativa (marcadores del log y tiempo), que funcionó en la prueba pero cuyos umbrales se calibraron con la lectura directa: hay que recalibrarlos para decidir cuándo un análisis está atorado.
- **Memoria.** Docker limitaba al worker a 5 GB y al backend a 1.5 GB; aquí solo está el `-Xmx1152m` del backend. Un análisis usa hasta ~3.5 GB.
- **Python 3.12.10**, no 3.12.16 (la imagen de Docker usa una versión que solo existe para Linux; después de la 3.12.10 ya no hay binarios para Windows).
- **Procesos huérfanos.** Si la ventana se cierra de golpe (se mata el proceso), los servicios siguen corriendo; la siguiente vez que se abra se conecta a ellos en lugar de arrancar otros.
- **Sin firma digital**: Windows SmartScreen avisará al instalar y al abrir; hay que elegir *Más información → Ejecutar de todas formas*.
- **ffmpeg**: se copia el que tenga el `PATH` de la PC que construye (una versión *full*, GPL). Para redistribuir hay que revisar su licencia.
- El instalador incluye `vc_redist.x64.exe` y lo instala si falta (lo piden PostgreSQL, Python y torch).
- Documento: el capítulo 5 y el guion siguen diciendo que cada componente corre en un contenedor Docker. No se tocaron.
