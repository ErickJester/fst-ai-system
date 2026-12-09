'use strict';
const $ = (id) => document.getElementById(id);
function pintar(e) {
  if (e.estado === 'error') {
    $('trabajando').hidden = true; $('falla').hidden = false;
    $('tituloFalla').textContent = e.titulo || 'No se pudo iniciar';
    $('detalle').textContent = e.mensaje || '';
    $('cambiar').hidden = !e.cliente;
  } else {
    $('falla').hidden = true; $('trabajando').hidden = false;
    if (e.titulo) $('titulo').textContent = e.titulo;
    if (e.mensaje) $('mensaje').textContent = e.mensaje;
  }
}
window.fst.estado().then(pintar);
window.fst.alCambiarEstado(pintar);
window.fst.version().then((v) => { $('version').textContent = v ? 'v' + v : ''; });
$('reintentar').onclick = () => { pintar({ estado: 'iniciando', titulo: 'Reintentando', mensaje: '' }); window.fst.reintentar(); };
$('registros').onclick = () => window.fst.abrirRegistros();
$('cambiar').onclick = () => window.fst.cambiarServidor();
