<#
  Arma la aplicacion de escritorio del Sistema FST (opcion C: sin Docker) en escritorio\salida\FST.
  Uso:   powershell -ExecutionPolicy Bypass -File escritorio\construir.ps1 [-SinElectron] [-OmitirWeb] [-OmitirBackend] ...
  Hace falta: Node y npm, JDK 21 (jlink y mvnw), Python 3.12 de 64 bits (con pip) e internet la primera vez. Lo que se descarga
  queda en escritorio\descargas, asi que la segunda vez no vuelve a bajarse.

  Resultado (todo lo del programa; los datos del laboratorio NO van aqui, viven en %ProgramData%\FST):
    FST.exe y resources\app          la ventana y el supervisor (Electron)
    runtime\pg                       PostgreSQL 16 (la misma version que la imagen de Docker)
    runtime\jre                      Java 21 reducido con jlink
    runtime\backend\fst-api.jar      el backend (Spring Boot)
    runtime\web                      la pagina compilada, que sirve el propio backend (reemplaza a nginx)
    runtime\python                   Python 3.12 embebido con torch y las bibliotecas del worker
    runtime\ffmpeg                   ffmpeg y ffprobe
    runtime\worker                   el worker y el pipeline
    runtime\modelos\fst_cnn_seg.pt   el modelo
    runtime\sql\001_esquema.sql      el esquema de la base
#>
param(
  [switch]$SinElectron,
  [switch]$OmitirWeb,
  [switch]$OmitirBackend,
  [switch]$OmitirJre,
  [switch]$OmitirPg,
  [switch]$OmitirPython,
  [string]$Salida = (Join-Path $PSScriptRoot 'salida\FST'),
  [string]$FfmpegDir = ''
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$raiz = Split-Path $PSScriptRoot -Parent
$descargas = Join-Path $PSScriptRoot 'descargas'
$rt = Join-Path $Salida 'runtime'
New-Item -ItemType Directory -Force $descargas, $rt | Out-Null

# Versiones EXACTAS, las mismas que usa el paquete con Docker (docker-compose.yml, worker\Dockerfile y requirements.txt).
$PG_VERSION = '16.15-1'
$PY_VERSION = '3.12.10'    # la ultima 3.12 con binarios para Windows (la imagen de Docker usa 3.12.16, que solo existe para Linux)
$TORCH = 'torch==2.14.1+cpu'
$TORCHVISION = 'torchvision==0.29.1+cpu'

function Paso($t) { Write-Host ''; Write-Host "== $t" -ForegroundColor Cyan }

function Bajar($url, $destino) {
  if (Test-Path $destino) { Write-Host "   (ya estaba) $(Split-Path $destino -Leaf)"; return }
  Write-Host "   bajando $url"
  $tmp = "$destino.parte"
  Invoke-WebRequest -Uri $url -OutFile $tmp -UseBasicParsing
  Move-Item $tmp $destino
}

function Vaciar($carpeta) {
  if (Test-Path $carpeta) { Remove-Item -Recurse -Force $carpeta }
  New-Item -ItemType Directory -Force $carpeta | Out-Null
}

$version = (Get-Content (Join-Path $raiz 'VERSION') -Raw).Trim()
Write-Host "Sistema FST $version -> $Salida"

# --- 1. La pagina ------------------------------------------------------------------------------------------------------
if (-not $OmitirWeb) {
  Paso 'Pagina (frontend)'
  Push-Location (Join-Path $raiz 'frontend')
  try {
    if (-not (Test-Path 'node_modules')) { npm ci; if ($LASTEXITCODE) { throw 'npm ci fallo' } }
    $env:VITE_USE_MOCKS = 'false'; $env:VITE_API_BASE = '/api'; $env:VITE_MAX_UPLOAD_MB = '2048'
    npm run build
    if ($LASTEXITCODE) { throw 'npm run build fallo' }
  } finally { Pop-Location }
  Vaciar (Join-Path $rt 'web')
  Copy-Item -Recurse -Force (Join-Path $raiz 'frontend\dist\*') (Join-Path $rt 'web')
}

# --- 2. El backend -----------------------------------------------------------------------------------------------------
if (-not $OmitirBackend) {
  Paso 'Backend (Spring Boot)'
  Push-Location (Join-Path $raiz 'backend-spring')
  try {
    & (Join-Path (Get-Location).Path 'mvnw.cmd') -q -B -DskipTests clean package
    if ($LASTEXITCODE) { throw 'mvnw package fallo' }
  } finally { Pop-Location }
  $jar = Get-ChildItem (Join-Path $raiz 'backend-spring\target') -Filter 'fst-backend-*.jar' | Where-Object { $_.Name -notlike '*.original' } | Select-Object -First 1
  if (-not $jar) { throw 'no se encontro el .jar del backend' }
  Vaciar (Join-Path $rt 'backend')
  Copy-Item $jar.FullName (Join-Path $rt 'backend\fst-api.jar')
}

# --- 3. Java reducido ----------------------------------------------------------------------------------------------------
if (-not $OmitirJre) {
  Paso 'Java 21 reducido (jlink)'
  $javac = (Get-Command javac -ErrorAction Stop).Source
  $jdk = Split-Path (Split-Path $javac -Parent) -Parent
  $destino = Join-Path $rt 'jre'
  if (Test-Path $destino) { Remove-Item -Recurse -Force $destino }
  & (Join-Path $jdk 'bin\jlink.exe') --module-path (Join-Path $jdk 'jmods') `
    --add-modules 'java.se,jdk.unsupported,jdk.crypto.ec,jdk.management,jdk.zipfs,jdk.naming.dns,jdk.charsets,jdk.localedata' `
    --strip-debug --no-header-files --no-man-pages --compress zip-6 --output $destino
  if ($LASTEXITCODE) { throw 'jlink fallo' }
}

# --- 4. PostgreSQL -------------------------------------------------------------------------------------------------------
if (-not $OmitirPg) {
  Paso "PostgreSQL $PG_VERSION"
  $zip = Join-Path $descargas "postgresql-$PG_VERSION-windows-x64-binaries.zip"
  Bajar "https://get.enterprisedb.com/postgresql/postgresql-$PG_VERSION-windows-x64-binaries.zip" $zip
  $destino = Join-Path $rt 'pg'
  Vaciar $destino
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $z = [System.IO.Compression.ZipFile]::OpenRead($zip)
  try {
    foreach ($e in $z.Entries) {
      # solo lo necesario para correr el servidor y pg_dump / pg_restore / psql (sin pgAdmin, StackBuilder, documentacion ni encabezados)
      if ($e.FullName -notmatch '^pgsql/(bin|lib|share)/') { continue }
      if ($e.FullName -match '^pgsql/share/(doc|locale)/') { continue }
      if ($e.FullName.EndsWith('/')) { continue }
      $ruta = Join-Path $destino ($e.FullName.Substring(6).Replace('/', '\'))
      New-Item -ItemType Directory -Force (Split-Path $ruta -Parent) | Out-Null
      [System.IO.Compression.ZipFileExtensions]::ExtractToFile($e, $ruta, $true)
    }
  } finally { $z.Dispose() }
}

# --- 5. Python con torch -------------------------------------------------------------------------------------------------
if (-not $OmitirPython) {
  Paso "Python $PY_VERSION embebido + torch CPU"
  $zip = Join-Path $descargas "python-$PY_VERSION-embed-amd64.zip"
  Bajar "https://www.python.org/ftp/python/$PY_VERSION/python-$PY_VERSION-embed-amd64.zip" $zip
  $destino = Join-Path $rt 'python'
  Vaciar $destino
  Expand-Archive -Path $zip -DestinationPath $destino -Force
  $pth = Get-ChildItem $destino -Filter 'python*._pth' | Select-Object -First 1
  # sin "import site" el embebido ignora Lib\site-packages; las rutas del worker y del pipeline van aqui porque, con el archivo
  # ._pth, Python no agrega solo la carpeta del script al sys.path
  @('python312.zip', '.', 'Lib\site-packages', '..\worker', '..\worker\pipeline', '..\worker\pipeline\cnn', 'import site') |
    Set-Content -Path $pth.FullName -Encoding ascii
  $sp = Join-Path $destino 'Lib\site-packages'
  New-Item -ItemType Directory -Force $sp | Out-Null
  $py = (Get-Command python -ErrorAction Stop).Source
  # primero las bibliotecas con sus versiones exactas (las mismas de la imagen de Docker); torch despues y SIN dependencias, porque
  # sus dependencias ya estan fijadas en requirements.txt (con --target pip no reemplaza lo que ya esta instalado)
  & $py -m pip install --disable-pip-version-check --no-compile --only-binary=:all: --target $sp -r (Join-Path $raiz 'worker\requirements.txt')
  if ($LASTEXITCODE) { throw 'pip (requirements) fallo' }
  & $py -m pip install --disable-pip-version-check --no-compile --only-binary=:all: --no-deps --target $sp `
    --index-url https://download.pytorch.org/whl/cpu $TORCH $TORCHVISION
  if ($LASTEXITCODE) { throw 'pip (torch) fallo' }
  Get-ChildItem $sp -Recurse -Directory -Filter '__pycache__' | Remove-Item -Recurse -Force
  # numpy, torch y opencv se instalaron con --target: sus .exe de pip no sirven y estorban
  Remove-Item -Recurse -Force (Join-Path $sp 'bin') -ErrorAction SilentlyContinue
}

# --- 6. ffmpeg -----------------------------------------------------------------------------------------------------------
Paso 'ffmpeg y ffprobe'
if (-not $FfmpegDir) { $FfmpegDir = Split-Path (Get-Command ffmpeg -ErrorAction Stop).Source -Parent }
$destino = Join-Path $rt 'ffmpeg'
Vaciar $destino
Copy-Item (Join-Path $FfmpegDir 'ffmpeg.exe'), (Join-Path $FfmpegDir 'ffprobe.exe') $destino

# --- 7. El worker, el pipeline, el esquema y el modelo -------------------------------------------------------------------
Paso 'Worker, pipeline, esquema y modelo'
$w = Join-Path $rt 'worker'
Vaciar $w
foreach ($f in 'cola.py', 'comun.py', 'diagnostico.py', 'progreso.py', 'tareas_programadas.py', 'tiempos.py', 'vigilancia.py', 'worker.py', 'probar_correo.py') {
  Copy-Item (Join-Path $raiz "worker\$f") $w
}
Copy-Item -Recurse (Join-Path $raiz 'pipeline') (Join-Path $w 'pipeline')
Get-ChildItem $w -Recurse -Directory -Filter '__pycache__' | Remove-Item -Recurse -Force
Vaciar (Join-Path $rt 'sql')
Copy-Item (Join-Path $raiz 'backend-spring\db\init\001_esquema.sql') (Join-Path $rt 'sql')
Vaciar (Join-Path $rt 'modelos')
$modelo = Join-Path $raiz 'modelos\fst_cnn_seg.pt'
if (-not (Test-Path $modelo)) { throw "falta el modelo: $modelo" }
Copy-Item $modelo (Join-Path $rt 'modelos')
Set-Content -Path (Join-Path $rt 'VERSION') -Value $version -Encoding ascii -NoNewline

# --- 7b. Componentes de Visual C++ (los pide PostgreSQL, Python y torch; el instalador los instala si faltan) --------------
Paso 'Visual C++ (para el instalador)'
Bajar 'https://aka.ms/vs/17/release/vc_redist.x64.exe' (Join-Path $descargas 'vc_redist.x64.exe')

# --- 8. La ventana (Electron) --------------------------------------------------------------------------------------------
if (-not $SinElectron) {
  Paso 'Ventana (Electron)'
  $app = Join-Path $PSScriptRoot 'app'
  Push-Location $app
  try {
    if (-not (Test-Path 'node_modules')) { npm install --no-audit --no-fund; if ($LASTEXITCODE) { throw 'npm install fallo' } }
    $tmp = Join-Path $PSScriptRoot 'salida\empaquetado'
    if (Test-Path $tmp) { Remove-Item -Recurse -Force $tmp }
    npx --no-install electron-packager . FST --platform=win32 --arch=x64 --out=$tmp --overwrite --prune=true --app-version=$version --icon=icono.ico `
      --ignore='^/(node_modules/\.cache|test)' --no-deprecation
    if ($LASTEXITCODE) { throw 'electron-packager fallo' }
  } finally { Pop-Location }
  $paquete = Join-Path $PSScriptRoot 'salida\empaquetado\FST-win32-x64'
  Get-ChildItem $paquete | ForEach-Object { Copy-Item -Recurse -Force $_.FullName $Salida }
  Remove-Item -Recurse -Force (Join-Path $PSScriptRoot 'salida\empaquetado')
}

Paso 'Listo'
$gb = (Get-ChildItem $Salida -Recurse -File | Measure-Object Length -Sum).Sum / 1GB
Write-Host ("   {0}  ({1:N2} GB)" -f $Salida, $gb)
