<#
  Pasa los datos del Sistema FST de la version con Docker (paquete portable, proyecto "fst-portable") a la aplicacion de escritorio.
  Copia la base de datos y los videos y reportes, y reutiliza la configuracion (cuenta del administrador, correo, puerto...).
  NO borra nada de Docker: los volumenes fst-portable_pgdata y fst-portable_videos_reportes quedan como estaban, por si hay que volver.

  Antes de correrlo:
    - Instala la aplicacion de escritorio (FST-Escritorio-X.Y.Z.exe) y NO la abras todavia (o cierrala con Salir).
    - Docker Desktop debe estar abierto y el sistema anterior, instalado (aunque este apagado: este script lo prende solo lo necesario).
  Uso (PowerShell como administrador, desde cualquier carpeta):
    powershell -ExecutionPolicy Bypass -File migrar_desde_docker.ps1 [-EnvDocker C:\FST\portable\.env] [-Programa "C:\Program Files\Sistema FST"]
#>
param(
  [string]$EnvDocker = 'C:\FST\portable\.env',
  [string]$Programa = (Join-Path $env:ProgramFiles 'Sistema FST'),
  [string]$Datos = (Join-Path $env:ProgramData 'FST'),
  [string]$Proyecto = 'fst-portable'
)
$ErrorActionPreference = 'Stop'

function Paso($t) { Write-Host ''; Write-Host "== $t" -ForegroundColor Cyan }
function Fallar($t) { Write-Host "[ERROR] $t" -ForegroundColor Red; exit 1 }

$exe = Join-Path $Programa 'FST.exe'
if (-not (Test-Path $exe)) { Fallar "No encuentro la aplicacion de escritorio en $Programa. Instalala primero o usa -Programa." }
if (-not (Test-Path $EnvDocker)) { Fallar "No encuentro la configuracion del sistema anterior ($EnvDocker). Usa -EnvDocker con la ruta de su archivo .env." }
docker info *> $null
if ($LASTEXITCODE) { Fallar 'Docker no responde. Abre Docker Desktop y vuelve a correr este script.' }
if (Test-Path (Join-Path $Datos 'pgdata\PG_VERSION')) {
  Write-Host "Ya hay datos de la aplicacion de escritorio en $Datos." -ForegroundColor Yellow
  Write-Host 'Migrar REEMPLAZA la base de datos de la aplicacion de escritorio por la de Docker.' -ForegroundColor Yellow
  if ((Read-Host 'Escribe SI para continuar') -ne 'SI') { exit 2 }
}

Paso 'Buscando el sistema anterior en Docker'
function Contenedor($servicio) {
  (docker ps -a -q --filter "label=com.docker.compose.project=$Proyecto" --filter "label=com.docker.compose.service=$servicio" | Select-Object -First 1)
}
$db = Contenedor 'db'
if (-not $db) { Fallar "No hay contenedores del proyecto $Proyecto. Corre antes el sistema con Docker al menos una vez." }
$api = Contenedor 'api'
$imagen = if ($api) { (docker inspect --format '{{.Config.Image}}' $api) } else { $null }
if (-not $imagen) { Fallar 'No pude saber la imagen del backend (la necesito para copiar los videos).' }
Write-Host "   base: $db   imagen del backend: $imagen"

Paso 'Apagando la web, el backend y el worker (la base sigue prendida para sacar el respaldo)'
foreach ($s in 'web', 'worker', 'api') { $c = Contenedor $s; if ($c) { docker stop $c | Out-Null } }
docker start $db | Out-Null
for ($i = 0; $i -lt 30; $i++) { docker exec $db pg_isready -q 2>$null; if ($LASTEXITCODE -eq 0) { break }; Start-Sleep 2 }

Paso 'Respaldo de la base de datos'
New-Item -ItemType Directory -Force $Datos | Out-Null
$dump = Join-Path $Datos 'migracion.dump'
docker exec $db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -f /tmp/fst-migracion.dump'
if ($LASTEXITCODE) { Fallar 'pg_dump fallo dentro del contenedor.' }
docker cp "${db}:/tmp/fst-migracion.dump" $dump
if ($LASTEXITCODE) { Fallar 'No se pudo copiar el respaldo fuera del contenedor.' }
docker exec $db rm -f /tmp/fst-migracion.dump | Out-Null
Write-Host ("   {0:N1} MB en {1}" -f ((Get-Item $dump).Length / 1MB), $dump)

Paso 'Copiando los videos y reportes (puede tardar)'
$archivos = Join-Path $Datos 'archivos'
New-Item -ItemType Directory -Force $archivos | Out-Null
docker run --rm --entrypoint sh -v "${Proyecto}_videos_reportes:/data:ro" -v "${archivos}:/destino" $imagen -c 'cp -a /data/. /destino/'
if ($LASTEXITCODE) { Fallar 'No se pudieron copiar los videos y reportes.' }
Write-Host ("   {0:N2} GB copiados" -f ((Get-ChildItem $archivos -Recurse -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum / 1GB))
docker stop $db | Out-Null

Paso 'Pasando la configuracion y cargando la base en la aplicacion de escritorio'
# la clave de la base NO se copia: la base nueva genera la suya
$copiar = 'ADMIN_ID', 'ADMIN_NOMBRE', 'ADMIN_APELLIDOS', 'ADMIN_CORREO', 'ADMIN_PASSWORD', 'JWT_SECRET', 'JWT_EXPIRES_HOURS', 'MAX_UPLOAD_MB',
  'PUERTO_WEB', 'DIRECCION_WEB', 'WORKER_TZ', 'MODO_DESARROLLADOR', 'EQUIPO_NOMBRE', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD',
  'SMTP_AUTH', 'SMTP_STARTTLS', 'SMTP_FROM'
$ajustes = @()
foreach ($linea in Get-Content $EnvDocker) {
  $t = $linea.Trim()
  if (-not $t -or $t.StartsWith('#') -or $t.IndexOf('=') -lt 1) { continue }
  $k = $t.Substring(0, $t.IndexOf('=')).Trim()
  $v = $t.Substring($t.IndexOf('=') + 1).Trim()
  if ($copiar -contains $k -and $v -and $v -ne 'GENERAR') { $ajustes += '--set'; $ajustes += "$k=$v" }
}
$env:ELECTRON_RUN_AS_NODE = '1'
$env:FST_DATOS = $Datos
try {
  & $exe (Join-Path $Programa 'resources\app.asar\headless.js') --importar $dump @ajustes
  if ($LASTEXITCODE) { Fallar 'No se pudo cargar el respaldo en la aplicacion de escritorio (mira el mensaje de arriba).' }
} finally {
  Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
  Remove-Item Env:FST_DATOS -ErrorAction SilentlyContinue
}

Paso 'Listo'
Write-Host 'Abre "Sistema FST" y entra con tus cuentas de siempre.'
Write-Host "Los datos de Docker NO se tocaron. Cuando verifiques que todo esta bien, puedes borrar $dump."
