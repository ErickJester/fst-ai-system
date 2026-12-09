; Instalador del Sistema FST (version portable) para Windows.
;
; Empaqueta lo mismo que se instala a mano: el contenido de dist\fst-portable-X.Y.Z.zip (ya extraido en
; dist\instalador-staging\app) y el archivo de imagenes dist\fst-imagenes-X.Y.Z.tar.gz, y deja los accesos directos a
; iniciar.bat y detener.bat. NO instala Docker Desktop ni arranca el sistema: eso lo hace el usuario (ver despues.txt).
;
; Compilar (desde esta carpeta, con Inno Setup 6 o 7):
;     ISCC.exe FST.iss
; El resultado queda en dist\FST-Instalador-X.Y.Z.exe.

#define Version "1.20.4"
#define Dist "..\..\dist"

[Setup]
AppId={{78508597-3D8D-4982-9691-AA68AF60F5B8}
AppName=Sistema FST
AppVersion={#Version}
VersionInfoVersion={#Version}.0
AppPublisher=TT 2026-B066, Laboratorio de Bioquimica Estructural
; C:\FST y no Program Files: iniciar.bat escribe el archivo .env dentro de la carpeta de instalacion.
DefaultDirName=C:\FST
DefaultGroupName=Sistema FST
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir={#Dist}
OutputBaseFilename=FST-Instalador-{#Version}
; El archivo de imagenes ya viene comprimido (.tar.gz): no se vuelve a comprimir.
Compression=lzma2/fast
SolidCompression=no
WizardStyle=modern
InfoBeforeFile=antes.txt
InfoAfterFile=despues.txt
UninstallDisplayName=Sistema FST {#Version}

[Languages]
Name: "es"; MessagesFile: "compiler:Languages\Spanish.isl"

[Tasks]
Name: "desktopicon"; Description: "Crear un acceso directo en el escritorio"; GroupDescription: "Accesos directos:"

[Files]
Source: "{#Dist}\instalador-staging\app\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "{#Dist}\fst-imagenes-{#Version}.tar.gz"; DestDir: "{app}"; Flags: ignoreversion nocompression

[Icons]
Name: "{autoprograms}\Sistema FST\Iniciar Sistema FST"; Filename: "{app}\portable\iniciar.bat"; WorkingDir: "{app}\portable"; Comment: "Prende el sistema (Docker Desktop debe estar abierto)"
Name: "{autoprograms}\Sistema FST\Detener Sistema FST"; Filename: "{app}\portable\detener.bat"; WorkingDir: "{app}\portable"; Comment: "Apaga el sistema sin borrar nada"
Name: "{autoprograms}\Sistema FST\Permitir acceso desde la red"; Filename: "{app}\portable\abrir_red.bat"; WorkingDir: "{app}\portable"; Comment: "Abre el puerto en el firewall (ejecutar como administrador)"
Name: "{autoprograms}\Sistema FST\Guia de instalacion"; Filename: "notepad.exe"; Parameters: """{app}\portable\LEEME.md"""
Name: "{autodesktop}\Iniciar Sistema FST"; Filename: "{app}\portable\iniciar.bat"; WorkingDir: "{app}\portable"; Tasks: desktopicon

[Run]
Filename: "notepad.exe"; Parameters: """{app}\portable\LEEME.md"""; Description: "Abrir la guia de instalacion"; Flags: postinstall nowait skipifsilent
Filename: "{app}\portable\iniciar.bat"; WorkingDir: "{app}\portable"; Description: "Iniciar el sistema ahora (Docker Desktop debe estar abierto)"; Flags: postinstall nowait skipifsilent unchecked shellexec

[UninstallRun]
; Apaga los contenedores antes de quitar los archivos. No borra la base de datos ni los videos (estan en volumenes de Docker).
Filename: "{sys}\cmd.exe"; Parameters: "/C set FST_SIN_PAUSA=1&& call ""{app}\portable\detener.bat"""; WorkingDir: "{app}\portable"; Flags: runhidden waituntilterminated; RunOnceId: "DetenerFST"

[Code]
function DockerInstalado: Boolean;
begin
  Result := FileExists(ExpandConstant('{commonpf64}\Docker\Docker\Docker Desktop.exe'))
         or FileExists(ExpandConstant('{userpf}\Docker\Docker Desktop.exe'));
end;

function InitializeSetup: Boolean;
begin
  Result := True;
  if (not WizardSilent) and (not DockerInstalado) then
    Result := MsgBox('No encontré Docker Desktop en esta computadora.' + #13#10 + #13#10 +
      'El sistema lo necesita para funcionar. Puedes instalar el sistema ahora e instalar Docker Desktop (gratis, docker.com) antes de iniciarlo.' + #13#10 + #13#10 +
      '¿Quieres continuar con la instalación?', mbConfirmation, MB_YESNO) = IDYES;
end;

function InitializeUninstall: Boolean;
begin
  Result := True;
  if not UninstallSilent then
    Result := MsgBox('Se apagará el sistema y se quitarán los archivos del programa.' + #13#10 + #13#10 +
      'NO se borran la base de datos ni los videos (están en Docker) ni el archivo .env con las claves, para no perder datos.' + #13#10 + #13#10 +
      '¿Quieres continuar?', mbConfirmation, MB_YESNO) = IDYES;
end;
