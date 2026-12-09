'use strict';
const $ = (id) => document.getElementById(id);
function ver(cual) { for (const id of ['eleccion', 'servidor', 'cliente']) $(id).hidden = id !== cual; }
$('btnServidor').onclick = () => ver('servidor');
$('btnCliente').onclick = () => ver('cliente');
$('atras1').onclick = $('atras2').onclick = () => ver('eleccion');

$('servidor').onsubmit = async (e) => {
  e.preventDefault();
  $('errorServidor').textContent = '';
  $('guardar').disabled = true;
  const datos = {};
  for (const id of ['ADMIN_ID', 'ADMIN_NOMBRE', 'ADMIN_APELLIDOS', 'ADMIN_CORREO', 'ADMIN_PASSWORD', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM']) datos[id] = $(id).value.trim();
  datos.SMTP_AUTH = $('SMTP_AUTH').checked ? 'true' : 'false';
  datos.SMTP_STARTTLS = $('SMTP_STARTTLS').checked ? 'true' : 'false';
  const r = await window.fst.configurarServidor(datos);
  if (!r.ok) { $('errorServidor').textContent = r.error; $('guardar').disabled = false; }
};

$('cliente').onsubmit = async (e) => {
  e.preventDefault();
  $('errorCliente').textContent = '';
  const r = await window.fst.configurarCliente($('url').value.trim());
  if (!r.ok) $('errorCliente').textContent = r.error;
};
