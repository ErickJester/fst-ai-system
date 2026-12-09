'use strict';
// La ventana del Sistema FST (opcion C): abre el sistema en una ventana propia, sin navegador y sin Docker.
// Dos modos, que se eligen la primera vez:
//   servidor  esta PC guarda los datos y analiza los videos: arranca la base, el backend y el worker (supervisor.js).
//   cliente   esta PC solo muestra el sistema de otra PC del laboratorio (la ventana apunta a su direccion).

const { app, BrowserWindow, Tray, Menu, ipcMain, shell, dialog, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');
const { Supervisor, leerEnv, pedir } = require('./supervisor');

const runtime = process.env.FST_RUNTIME
  || (app.isPackaged ? path.join(path.dirname(process.execPath), 'runtime') : path.resolve(__dirname, '..', 'salida', 'FST', 'runtime'));
const datos = process.env.FST_DATOS || path.join(process.env.ProgramData || 'C:\\ProgramData', 'FST');
if (process.env.FST_USERDATA) app.setPath('userData', process.env.FST_USERDATA); // solo para pruebas

let ventana = null;
let bandeja = null;
let sup = null;
let nosotrosIniciamos = false; // este programa arranco los servicios (y por eso los detiene al salir)
let adjunto = false;           // ya habia un servidor corriendo (tarea programada): solo se muestra
let saliendo = false;
let avisoDado = false;
let estadoActual = { estado: 'iniciando', titulo: 'Iniciando el sistema', mensaje: '' };

const archivoCliente = () => path.join(app.getPath('userData'), 'servidor.json');
const icono = () => nativeImage.createFromPath(path.join(__dirname, 'icono.png'));

function leerCliente() {
  try { return JSON.parse(fs.readFileSync(archivoCliente(), 'utf8')); } catch (_e) { return null; }
}

function versionDelPrograma() {
  try { return fs.readFileSync(path.join(runtime, 'VERSION'), 'utf8').trim(); } catch (_e) { return app.getVersion(); }
}

// ---------------------------------------------------------------- ventana
function crearVentana() {
  ventana = new BrowserWindow({
    width: 1366, height: 860, minWidth: 1000, minHeight: 640, show: false, backgroundColor: '#f4f4f5',
    title: 'Sistema FST', icon: icono(),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  ventana.once('ready-to-show', () => ventana.show());
  ventana.on('close', (e) => {
    if (saliendo) return;
    if (nosotrosIniciamos || adjunto) { // el sistema sigue trabajando en segundo plano
      e.preventDefault();
      ventana.hide();
      if (!avisoDado && bandeja) {
        avisoDado = true;
        bandeja.displayBalloon({ title: 'Sistema FST', content: 'El sistema sigue funcionando. Para detenerlo, usa Salir en el icono de la bandeja.' });
      }
    }
  });
  ventana.webContents.setWindowOpenHandler(({ url }) => {
    if (esDelSistema(url)) return { action: 'allow' };
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  ventana.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith('file:') || esDelSistema(url)) return;
    e.preventDefault();
    if (/^https?:/i.test(url)) shell.openExternal(url);
  });
  ventana.webContents.on('did-fail-load', (_e, codigo, descripcion, url, principal) => {
    if (!principal || codigo === -3 || !/^https?:/i.test(url)) return; // -3: la carga se cancelo porque se pidio otra
    const cli = leerCliente();
    mostrarPagina('estado.html');
    setEstado({
      estado: 'error', cliente: !!cli, titulo: 'No se pudo abrir el sistema',
      mensaje: `${url}\n${descripcion}\n\n` + (cli ? 'Comprueba que el servidor del laboratorio este encendido y que la direccion sea correcta.' : 'Pulsa Reintentar. Si sigue igual, abre la carpeta de registros.'),
    });
  });
  ventana.webContents.on('render-process-gone', () => ventana && !ventana.isDestroyed() && ventana.reload());
}

let origenSistema = null;
function esDelSistema(url) {
  try { return origenSistema !== null && new URL(url).origin === origenSistema; } catch (_e) { return false; }
}

function mostrarPagina(nombre) {
  if (!ventana || ventana.isDestroyed()) crearVentana();
  ventana.loadFile(path.join(__dirname, 'paginas', nombre));
  if (!ventana.isVisible()) ventana.show();
}

function abrirUrl(url) {
  origenSistema = new URL(url).origin;
  ventana.loadURL(url);
  if (!ventana.isVisible()) ventana.show();
}

function setEstado(e) {
  estadoActual = { ...estadoActual, ...e };
  if (ventana && !ventana.isDestroyed() && ventana.webContents && !ventana.webContents.isLoading()) ventana.webContents.send('estado', estadoActual);
}

// ---------------------------------------------------------------- modos
async function arrancar() {
  const cli = leerCliente();
  if (cli && cli.url) return conectarCliente(cli.url);
  sup = new Supervisor({ runtime, datos });
  sup.on('estado', (e) => {
    if (e.estado === 'iniciando') setEstado({ estado: 'iniciando', titulo: 'Iniciando el sistema', mensaje: e.mensaje, cliente: false });
  });
  if (!sup.configuracionCompleta()) return mostrarPagina('setup.html');
  return iniciarServidor();
}

async function iniciarServidor() {
  mostrarPagina('estado.html');
  setEstado({ estado: 'iniciando', titulo: 'Iniciando el sistema', mensaje: 'Comprobando...', cliente: false });
  try {
    if (await sup.yaHayServidor()) {
      adjunto = true;
      return abrirUrl(`http://localhost:${sup.leerConfiguracion().PUERTO_WEB}/`);
    }
    nosotrosIniciamos = true;
    await sup.iniciar();
    abrirUrl(`http://localhost:${sup.cfg.PUERTO_WEB}/`);
  } catch (e) {
    nosotrosIniciamos = false;
    mostrarPagina('estado.html');
    setEstado({ estado: 'error', titulo: 'No se pudo iniciar el sistema', mensaje: e.message, cliente: false });
  }
}

function conectarCliente(url) {
  mostrarPagina('estado.html');
  setEstado({ estado: 'iniciando', titulo: 'Conectando con el servidor', mensaje: url, cliente: true });
  abrirUrl(url);
}

// ---------------------------------------------------------------- salir
async function salir(confirmar) {
  if (nosotrosIniciamos && confirmar) {
    const r = await dialog.showMessageBox(ventana && !ventana.isDestroyed() ? ventana : undefined, {
      type: 'warning', buttons: ['Salir y detener el sistema', 'Cancelar'], defaultId: 1, cancelId: 1, title: 'Sistema FST',
      message: 'Si sales, el sistema se detiene para todos los usuarios.',
      detail: 'Un analisis que este corriendo se corta y se vuelve a poner en la cola cuando el sistema vuelva a abrirse.',
    });
    if (r.response !== 0) return;
  }
  saliendo = true;
  if (nosotrosIniciamos && sup) {
    try { await sup.detener(); } catch (_e) { /* se sale de todos modos */ }
  }
  app.exit(0);
}

function crearBandeja() {
  bandeja = new Tray(icono());
  bandeja.setToolTip('Sistema FST');
  const menu = Menu.buildFromTemplate([
    { label: 'Abrir el sistema', click: () => { if (ventana) { ventana.show(); ventana.focus(); } } },
    { label: 'Carpeta de registros', click: () => shell.openPath(path.join(datos, 'logs')) },
    { type: 'separator' },
    { label: 'Salir', click: () => salir(true) },
  ]);
  bandeja.setContextMenu(menu);
  bandeja.on('click', () => { if (ventana) { ventana.show(); ventana.focus(); } });
}

function crearMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Archivo', submenu: [
      { label: 'Carpeta de registros', click: () => shell.openPath(path.join(datos, 'logs')) },
      { label: 'Carpeta de respaldos', click: () => shell.openPath(path.join(datos, 'respaldos')) },
      { type: 'separator' },
      { label: 'Cambiar de servidor...', click: () => reiniciarEleccion(), visible: !!leerCliente() },
      { label: 'Salir', click: () => salir(true) },
    ] },
    { label: 'Ver', submenu: [
      { role: 'reload', label: 'Recargar' }, { role: 'resetZoom', label: 'Tamano normal' }, { role: 'zoomIn', label: 'Acercar' },
      { role: 'zoomOut', label: 'Alejar' }, { role: 'togglefullscreen', label: 'Pantalla completa' },
      ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' }]),
    ] },
    { label: 'Ayuda', submenu: [
      { label: 'Acerca de', click: () => dialog.showMessageBox(ventana, { type: 'info', title: 'Sistema FST', message: `Sistema FST ${versionDelPrograma()}`,
        detail: `Datos: ${datos}\nPrograma: ${path.dirname(runtime)}`, buttons: ['Cerrar'] }) },
    ] },
  ]));
}

function reiniciarEleccion() {
  try { fs.unlinkSync(archivoCliente()); } catch (_e) { /* ya no estaba */ }
  crearMenu();
  mostrarPagina('setup.html');
}

// ---------------------------------------------------------------- mensajes de las paginas locales
function validarServidor(d) {
  const mal = (m) => ({ ok: false, error: m });
  if (!d.ADMIN_ID || d.ADMIN_ID.length > 10) return mal('La boleta o numero de empleado es obligatoria y de 10 caracteres como maximo.');
  if (!d.ADMIN_NOMBRE) return mal('Escribe tu nombre.');
  if (!d.ADMIN_APELLIDOS) return mal('Escribe tus apellidos.');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.ADMIN_CORREO || '')) return mal('Escribe un correo valido.');
  if (!d.ADMIN_PASSWORD || d.ADMIN_PASSWORD.length < 8) return mal('La contrasena temporal debe tener al menos 8 caracteres.');
  if (d.SMTP_PORT && !/^\d{1,5}$/.test(d.SMTP_PORT)) return mal('El puerto del correo debe ser un numero.');
  return { ok: true };
}

ipcMain.handle('setup:servidor', async (_e, d) => {
  const v = validarServidor(d || {});
  if (!v.ok) return v;
  try {
    await sup.configurar(d);
  } catch (e) {
    return { ok: false, error: e.message };
  }
  iniciarServidor();
  return { ok: true };
});

ipcMain.handle('setup:cliente', async (_e, texto) => {
  let url = String(texto || '').trim();
  if (!url) return { ok: false, error: 'Escribe la direccion del servidor.' };
  if (!/^https?:\/\//i.test(url)) url = 'http://' + url;
  try {
    const u = new URL(url);
    if (!u.hostname) throw new Error('sin nombre');
    url = u.origin + '/';
  } catch (_e2) {
    return { ok: false, error: 'La direccion no es valida. Ejemplo: http://PC-LAB:8088' };
  }
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  fs.writeFileSync(archivoCliente(), JSON.stringify({ url }), 'utf8');
  crearMenu();
  conectarCliente(url);
  return { ok: true };
});

ipcMain.handle('setup:reiniciar', () => reiniciarEleccion());
ipcMain.handle('estado:obtener', () => estadoActual);
ipcMain.handle('estado:reintentar', () => {
  const cli = leerCliente();
  if (cli && cli.url) return conectarCliente(cli.url);
  return iniciarServidor();
});
ipcMain.handle('estado:registros', () => shell.openPath(path.join(datos, 'logs')));
ipcMain.handle('app:version', () => versionDelPrograma());

// ---------------------------------------------------------------- arranque
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (ventana) { if (!ventana.isVisible()) ventana.show(); if (ventana.isMinimized()) ventana.restore(); ventana.focus(); } });
  app.on('window-all-closed', () => { /* en modo servidor la app sigue en la bandeja; en cliente se sale al cerrar (ver 'close') */ });
  app.on('session-end', () => { saliendo = true; if (nosotrosIniciamos && sup) sup.detener(); });
  app.whenReady().then(async () => {
    crearMenu();
    crearVentana();
    crearBandeja();
    ventana.on('closed', () => { ventana = null; if (!nosotrosIniciamos && !adjunto) app.exit(0); });
    // Un archivo detener.flag en la carpeta de datos apaga el programa y, si el arranco los servicios, los detiene limpio. Lo usan
    // el instalador (antes de actualizar) y las pruebas; es lo mismo que Salir en la bandeja, pero sin la pregunta. Si los
    // servicios los lleva el servidor sin ventana (headless.js), este programa solo se cierra y deja el archivo para que ese lo vea.
    // Un archivo que quedo de antes (no hay servidor corriendo que lo vaya a atender) se borra al abrir.
    const bandera = path.join(datos, 'detener.flag');
    const config = leerEnv(path.join(datos, 'config.env'));
    if (!config.PUERTO_WEB || (await pedir(`http://127.0.0.1:${config.PUERTO_WEB}/api/health`, 1500)) !== 200) {
      try { fs.unlinkSync(bandera); } catch (_e) { /* no habia */ }
    }
    setInterval(() => {
      if (!saliendo && fs.existsSync(bandera)) {
        if (!adjunto) { try { fs.unlinkSync(bandera); } catch (_e) { /* ya no esta */ } }
        salir(false);
      }
    }, 2000);
    await arrancar();
  });
}
