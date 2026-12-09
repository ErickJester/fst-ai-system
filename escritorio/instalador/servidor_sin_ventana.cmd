@echo off
rem El servidor del Sistema FST sin ventana: lo ejecuta la tarea programada "Sistema FST (servidor)" al encender la PC.
rem Equivale a abrir el programa en modo servidor, pero sin necesitar que alguien inicie sesion. Los datos son los de
rem C:\ProgramData\FST; la configuracion inicial (cuenta del administrador) se hace una vez abriendo el programa con ventana.
cd /d "%~dp0"
if not exist "%ProgramData%\FST\logs" mkdir "%ProgramData%\FST\logs"
set ELECTRON_RUN_AS_NODE=1
"%~dp0FST.exe" "%~dp0resources\app.asar\headless.js" >> "%ProgramData%\FST\logs\servicio.log" 2>&1
