; Instalador de la aplicacion de escritorio del Sistema FST (opcion C: sin Docker) para Windows.
;
; Empaqueta la carpeta escritorio\salida\FST que arma escritorio\construir.ps1: la ventana (FST.exe) y runtime\ (PostgreSQL, Java,
; Python con torch, ffmpeg, el backend, la pagina y el modelo). NO lleva Docker. Los datos del laboratorio (base, videos, respaldos,
; registros y la configuracion) viven aparte, en C:\ProgramData\FST, y ni actualizar ni desinstalar los borran.
;
; Compilar (primero escritorio\construir.ps1; despues, con Inno Setup 6):
;     ISCC.exe /DVersion=1.22.0 escritorio\instalador\FST.iss
; El resultado queda en escritorio\salida\FST-Escritorio-X.Y.Z.exe. Sin /DVersion usa la de abajo.

#ifndef Version
  #define Version "1.22.0"
#endif
#define Origen "..\salida\FST"

[Setup]
AppId={{B3F5E1A2-6C1D-4E5A-9E57-0F2C7A9D41B8}
AppName=Sistema FST
AppVersion={#Version}
VersionInfoVersion={#Version}.0
AppPublisher=TT 2026-B066, Laboratorio de Bioquimica Estructural
DefaultDirName={autopf}\Sistema FST
DefaultGroupName=Sistema FST
DisableProgramGroupPage=yes
; administrador: instala en Program Files, abre el firewall y puede crear la tarea que prende el servidor al encender la PC
PrivilegesRequired=admin
; con /CURRENTUSER en la linea de comandos se instala sin administrador (pruebas; sin firewall ni tarea del servidor)
PrivilegesRequiredOverridesAllowed=commandline
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=..\salida
OutputBaseFilename=FST-Escritorio-{#Version}
; rapido: torch y los binarios de PostgreSQL pesan mucho y comprimirlos al maximo tarda una hora
Compression=lzma2/fast
SolidCompression=no
WizardStyle=modern
SetupIconFile=..\app\icono.ico
UninstallDisplayIcon={app}\FST.exe
UninstallDisplayName=Sistema FST {#Version}
InfoBeforeFile=antes.txt
InfoAfterFile=despues.txt
CloseApplications=yes
RestartApplications=no

[Languages]
Name: "es"; MessagesFile: "compiler:Languages\Spanish.isl"

[Tasks]
Name: "desktopicon"; Description: "Crear un acceso directo en el escritorio"; GroupDescription: "Accesos directos:"
Name: "firewall"; Description: "Permitir que otras computadoras del laboratorio entren a este servidor (regla del firewall)"; GroupDescription: "Red:"
Name: "servicio"; Description: "Prender el servidor al encender la PC, aunque nadie abra sesion"; GroupDescription: "Servidor:"; Flags: unchecked

[Dirs]
Name: "{commonappdata}\FST"; Permissions: users-modify

[Files]
Source: "{#Origen}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "..\descargas\vc_redist.x64.exe"; DestDir: "{tmp}"; Flags: deleteafterinstall; Check: NecesitaVCRedist
Source: "servidor_sin_ventana.cmd"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\Sistema FST\Sistema FST"; Filename: "{app}\FST.exe"; WorkingDir: "{app}"
Name: "{autoprograms}\Sistema FST\Carpeta de registros"; Filename: "{commonappdata}\FST\logs"
Name: "{autodesktop}\Sistema FST"; Filename: "{app}\FST.exe"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{tmp}\vc_redist.x64.exe"; Parameters: "/install /quiet /norestart"; StatusMsg: "Instalando los componentes de Visual C++..."; Flags: waituntilterminated; Check: NecesitaVCRedist
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Sistema FST (servidor)"""; Flags: runhidden; Tasks: firewall
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall add rule name=""Sistema FST (servidor)"" dir=in action=allow program=""{app}\runtime\jre\bin\java.exe"" enable=yes profile=private,domain"; StatusMsg: "Abriendo el firewall para la red del laboratorio..."; Flags: runhidden; Tasks: firewall
Filename: "{sys}\schtasks.exe"; Parameters: "/Create /F /TN ""Sistema FST (servidor)"" /SC ONSTART /RU SYSTEM /RL HIGHEST /TR ""\""{app}\servidor_sin_ventana.cmd\"""""; StatusMsg: "Creando la tarea del servidor..."; Flags: runhidden; Tasks: servicio
Filename: "{app}\FST.exe"; Description: "Abrir el Sistema FST"; Flags: postinstall nowait skipifsilent

[UninstallRun]
Filename: "{sys}\schtasks.exe"; Parameters: "/Delete /F /TN ""Sistema FST (servidor)"""; Flags: runhidden; RunOnceId: "QuitarTarea"
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Sistema FST (servidor)"""; Flags: runhidden; RunOnceId: "QuitarFirewall"

[Code]
function NecesitaVCRedist: Boolean;
var
  Instalado: Cardinal;
begin
  Result := not (RegQueryDWordValue(HKLM, 'SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64', 'Installed', Instalado) and (Instalado = 1));
end;

// Apaga lo que este corriendo del programa (la base, el backend, el worker y la ventana) antes de reemplazar o quitar archivos.
// La base se detiene con pg_ctl para que no quede a medias; lo demas, por su ruta (nunca por nombre: puede haber otros java.exe).
procedure DetenerFST;
var
  Codigo: Integer;
  Datos, App, Orden: String;
begin
  App := ExpandConstant('{app}');
  Datos := ExpandConstant('{commonappdata}\FST');
  // primero se le pide al programa que se apague solo (detener.flag); si no alcanza, lo de abajo lo termina
  SaveStringToFile(Datos + '\detener.flag', '', False);
  Sleep(6000);
  Exec(ExpandConstant('{sys}\schtasks.exe'), '/End /TN "Sistema FST (servidor)"', '', SW_HIDE, ewWaitUntilTerminated, Codigo);
  if FileExists(App + '\runtime\pg\bin\pg_ctl.exe') and DirExists(Datos + '\pgdata') then
    Exec(App + '\runtime\pg\bin\pg_ctl.exe', '-D "' + Datos + '\pgdata" stop -m fast -w -t 60', '', SW_HIDE, ewWaitUntilTerminated, Codigo);
  Orden := '-NoProfile -Command "Get-Process | Where-Object { $_.Path -like ''' + App + '\*'' } | Stop-Process -Force"';
  Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'), Orden, '', SW_HIDE, ewWaitUntilTerminated, Codigo);
  DeleteFile(Datos + '\detener.flag');
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  DetenerFST;
  Result := '';
end;

function InitializeUninstall: Boolean;
begin
  Result := True;
  if not UninstallSilent then
    Result := MsgBox('Se apagará el sistema y se quitarán los archivos del programa.' + #13#10 + #13#10 +
      'NO se borran los datos (base de datos, videos, respaldos y configuración): quedan en C:\ProgramData\FST, para no perder nada.' + #13#10 + #13#10 +
      '¿Quieres continuar?', mbConfirmation, MB_YESNO) = IDYES;
  if Result then DetenerFST;
end;
