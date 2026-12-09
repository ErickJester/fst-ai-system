'use strict';
// Solo las paginas locales del programa (configuracion inicial, estado, error de conexion) reciben este puente. La pagina del
// sistema (http://...) no ve nada de Electron.
const { contextBridge, ipcRenderer } = require('electron');

if (location.protocol === 'file:') {
  contextBridge.exposeInMainWorld('fst', {
    configurarServidor: (datos) => ipcRenderer.invoke('setup:servidor', datos),
    configurarCliente: (url) => ipcRenderer.invoke('setup:cliente', url),
    estado: () => ipcRenderer.invoke('estado:obtener'),
    alCambiarEstado: (f) => ipcRenderer.on('estado', (_e, e) => f(e)),
    reintentar: () => ipcRenderer.invoke('estado:reintentar'),
    abrirRegistros: () => ipcRenderer.invoke('estado:registros'),
    cambiarServidor: () => ipcRenderer.invoke('setup:reiniciar'),
    version: () => ipcRenderer.invoke('app:version'),
  });
}
