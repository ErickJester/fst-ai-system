'use strict';
// El servidor sin ventana: lo que corre como tarea programada al encender la PC (para que el sistema siga funcionando sin que
// nadie abra sesion) y lo que se usa para probar el supervisor solo. Con FST.exe: ELECTRON_RUN_AS_NODE=1 FST.exe headless.js
//   --datos CARPETA --runtime CARPETA   (por omision: %ProgramData%\FST y la carpeta runtime junto a FST.exe)
//   --importar RESPALDO.dump            carga un pg_dump -Fc (migracion desde el paquete con Docker) y termina
//   --set CLAVE=valor                   escribe esa linea en config.env antes de arrancar (varias veces)
const fs = require('fs');
const path = require('path');
const { Supervisor } = require('./supervisor');

const args = process.argv.slice(2);
const valor = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const sets = {};
args.forEach((a, i) => { if (a === '--set' && args[i + 1]) { const [k, ...v] = args[i + 1].split('='); sets[k] = v.join('='); } });

const runtime = valor('--runtime') || process.env.FST_RUNTIME || path.join(path.dirname(process.execPath), 'runtime');
const datos = valor('--datos') || process.env.FST_DATOS || path.join(process.env.ProgramData || 'C:\ProgramData', 'FST');

(async () => {
  const sup = new Supervisor({ runtime, datos });
  sup.on('log', (l) => console.log(l));
  sup.on('estado', (e) => console.log(`[estado] ${e.estado} ${e.mensaje}`));
  if (Object.keys(sets).length) await sup.configurar(sets);
  if (!sup.configuracionCompleta()) {
    console.error('Falta la configuracion inicial. Abre FST una vez con ventana, o usa --set ADMIN_ID=... --set ADMIN_NOMBRE=... --set ADMIN_APELLIDOS=... --set ADMIN_CORREO=... --set ADMIN_PASSWORD=...');
    process.exit(3);
  }
  const dump = valor('--importar');
  if (dump) { // migracion desde Docker: carga el respaldo y termina
    try { await sup.importarDump(dump); console.log('Listo: respaldo importado.'); process.exit(0); } catch (e) { console.error(e.message); process.exit(1); }
  }
  const apagar = async () => { await sup.detener(); process.exit(0); };
  process.on('SIGINT', apagar);
  process.on('SIGTERM', apagar);
  process.on('SIGBREAK', apagar);
  try { await sup.iniciar(); } catch (e) { console.error(e.message); process.exit(1); }
  // Windows no manda una senal de cierre a un proceso sin consola (la tarea programada lo termina a la fuerza): para apagar limpio
  // se crea el archivo detener.flag en la carpeta de datos y el supervisor lo ve y apaga la base y los demas procesos.
  const bandera = path.join(datos, 'detener.flag');
  try { fs.unlinkSync(bandera); } catch (_e) { /* no estaba */ }
  setInterval(() => { if (fs.existsSync(bandera)) { try { fs.unlinkSync(bandera); } catch (_e) { /* ya no esta */ } apagar(); } }, 2000);
})();
