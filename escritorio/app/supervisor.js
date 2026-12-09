'use strict';
// Supervisor del Sistema FST (opcion C, sin Docker). Hace lo que hoy hacen iniciar.bat, detener.bat y los reinicios de Docker:
// prepara la configuracion la primera vez, arranca la base, el backend y el worker en orden, espera a que respondan, reinicia lo que
// se caiga y lo apaga todo limpio. No usa ninguna biblioteca: solo Node. Lo usan la ventana (main.js) y el modo sin ventana
// (headless.js); tambien se puede probar solo, con "node headless.js".

const { EventEmitter } = require('events');
const { spawn, execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');

const LLAVES_ADMIN = ['ADMIN_ID', 'ADMIN_NOMBRE', 'ADMIN_APELLIDOS', 'ADMIN_CORREO', 'ADMIN_PASSWORD'];
const PUERTO_WEB_INICIAL = 8088;
const PUERTO_BASE_INICIAL = 54329;
const MAX_REGISTRO_BYTES = 10 * 1024 * 1024; // como el "max-size: 10m" del compose
const REGISTROS_CONSERVADOS = 5;

function leerEnv(ruta) {
  const salida = {};
  if (!fs.existsSync(ruta)) return salida;
  for (const linea of fs.readFileSync(ruta, 'utf8').split(/\r?\n/)) {
    const t = linea.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i < 1) continue;
    salida[t.slice(0, i).trim()] = t.slice(i + 1).trim();
  }
  return salida;
}

function escribirEnv(ruta, datos, encabezado) {
  const lineas = [encabezado || '# Configuracion del Sistema FST (aplicacion de escritorio)', ''];
  for (const [k, v] of Object.entries(datos)) lineas.push(`${k}=${v}`);
  fs.writeFileSync(ruta, lineas.join('\r\n') + '\r\n', 'utf8');
}

function puertoLibre(puerto, host = '0.0.0.0') {
  return new Promise((resolver) => {
    const s = net.createServer();
    s.once('error', () => resolver(false));
    s.once('listening', () => s.close(() => resolver(true)));
    s.listen(puerto, host);
  });
}

async function primerPuertoLibre(desde, host) {
  for (let p = desde; p < desde + 200; p++) if (await puertoLibre(p, host)) return p;
  throw new Error(`No hay un puerto libre desde el ${desde}`);
}

function pedir(url, esperaMs = 3000) {
  return new Promise((resolver) => {
    const r = http.get(url, { timeout: esperaMs }, (res) => {
      res.resume();
      resolver(res.statusCode);
    });
    r.on('timeout', () => { r.destroy(); resolver(0); });
    r.on('error', () => resolver(0));
  });
}

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

function ejecutar(exe, args, opciones = {}) {
  return new Promise((resolver) => {
    execFile(exe, args, { windowsHide: true, maxBuffer: 16 * 1024 * 1024, ...opciones }, (error, stdout, stderr) => {
      resolver({ codigo: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

// Como ejecutar, pero sin tuberias: pg_ctl start deja al servidor de la base corriendo, y este hereda las tuberias de stdout y
// stderr; con execFile la llamada no terminaria nunca (esperaria a que se cierren). La salida va al registro que pasa -l.
function ejecutarSinTuberias(exe, args, opciones = {}) {
  return new Promise((resolver) => {
    const p = spawn(exe, args, { windowsHide: true, stdio: 'ignore', ...opciones });
    p.on('error', () => resolver({ codigo: 1, stdout: '', stderr: 'no se pudo lanzar ' + exe }));
    p.on('exit', (codigo) => resolver({ codigo: codigo === null ? 1 : codigo, stdout: '', stderr: '' }));
  });
}

// Mata un proceso y TODOS sus hijos (el worker lanza pasos del pipeline como procesos aparte).
function matarArbol(pid) {
  return ejecutar('taskkill', ['/PID', String(pid), '/T', '/F']);
}

function rotar(ruta) {
  try {
    if (!fs.existsSync(ruta) || fs.statSync(ruta).size < MAX_REGISTRO_BYTES) return;
    for (let i = REGISTROS_CONSERVADOS - 1; i >= 1; i--) {
      if (fs.existsSync(`${ruta}.${i}`)) fs.renameSync(`${ruta}.${i}`, `${ruta}.${i + 1}`);
    }
    fs.renameSync(ruta, `${ruta}.1`);
  } catch (_e) { /* un registro que no se puede rotar no debe impedir que el sistema arranque */ }
}

class Supervisor extends EventEmitter {
  // opciones: { runtime, datos, version }
  constructor(opciones) {
    super();
    this.runtime = opciones.runtime;
    this.datos = opciones.datos;
    this.version = opciones.version || this._leerVersion();
    this.rutas = {
      config: path.join(this.datos, 'config.env'),
      pgdata: path.join(this.datos, 'pgdata'),
      archivos: path.join(this.datos, 'archivos'),
      respaldos: path.join(this.datos, 'respaldos'),
      logs: path.join(this.datos, 'logs'),
    };
    this.hijos = {}; // nombre -> { proceso, reiniciar, fallos, ultimoInicio }
    this.detenido = true;
    this.estado = 'detenido'; // detenido | iniciando | listo | error
    this.mensaje = '';
    this.cfg = null;
  }

  _leerVersion() {
    try { return fs.readFileSync(path.join(this.runtime, 'VERSION'), 'utf8').trim(); } catch (_e) { return ''; }
  }

  _poner(estado, mensaje) {
    this.estado = estado;
    this.mensaje = mensaje || '';
    this.emit('estado', { estado, mensaje: this.mensaje });
  }

  log(texto) {
    const linea = `${new Date().toISOString()} ${texto}`;
    this.emit('log', linea);
    try {
      fs.mkdirSync(this.rutas.logs, { recursive: true });
      fs.appendFileSync(path.join(this.rutas.logs, 'supervisor.log'), linea + '\r\n');
    } catch (_e) { /* sin carpeta de registros no se puede escribir; el evento 'log' ya salio */ }
  }

  bin(...partes) { return path.join(this.runtime, ...partes); }

  // ---------------------------------------------------------------- configuracion
  configuracionCompleta() {
    const c = leerEnv(this.rutas.config);
    return LLAVES_ADMIN.every((k) => c[k]) && !!c.JWT_SECRET && !!c.POSTGRES_PASSWORD;
  }

  leerConfiguracion() { return leerEnv(this.rutas.config); }

  // Crea o completa config.env. `entrada` trae lo que escribio la persona (cuenta del administrador, correo...). Lo que no se
  // da se conserva de la configuracion anterior; lo que falta se genera (llaves, puertos), igual que iniciar.bat.
  async configurar(entrada = {}) {
    fs.mkdirSync(this.datos, { recursive: true });
    const c = { ...leerEnv(this.rutas.config) };
    const quitar = new Set(['GENERAR', '']);
    for (const [k, v] of Object.entries(entrada)) {
      if (v === undefined || v === null) continue;
      c[k] = String(v).trim();
    }
    for (const k of ['JWT_SECRET', 'POSTGRES_PASSWORD']) {
      if (!c[k] || quitar.has(c[k])) c[k] = crypto.randomBytes(24).toString('hex');
    }
    const defecto = {
      POSTGRES_USER: 'fst', POSTGRES_DB: 'fst', JWT_EXPIRES_HOURS: '168', MAX_UPLOAD_MB: '2048',
      WORKER_TZ: 'America/Mexico_City', MODO_DESARROLLADOR: 'false', DIRECCION_WEB: '', EQUIPO_NOMBRE: '',
      SMTP_HOST: '', SMTP_PORT: '587', SMTP_USER: '', SMTP_PASSWORD: '', SMTP_AUTH: 'false', SMTP_STARTTLS: 'false', SMTP_FROM: '',
    };
    for (const [k, v] of Object.entries(defecto)) if (c[k] === undefined) c[k] = v;
    if (!c.PUERTO_WEB) c.PUERTO_WEB = String(await primerPuertoLibre(PUERTO_WEB_INICIAL));
    if (!c.DB_PORT) c.DB_PORT = String(await primerPuertoLibre(PUERTO_BASE_INICIAL, '127.0.0.1'));
    escribirEnv(this.rutas.config, c);
    this.cfg = c;
    return c;
  }

  // ---------------------------------------------------------------- base de datos
  _entornoBase() {
    return { ...process.env, PGPASSWORD: this.cfg.POSTGRES_PASSWORD, PGCLIENTENCODING: 'UTF8' };
  }

  async _pg(exe, args, extra = {}) {
    const r = await ejecutar(this.bin('pg', 'bin', exe), args, { env: this._entornoBase(), ...extra });
    return r;
  }

  async _baseCorriendo() {
    const r = await this._pg('pg_ctl.exe', ['status', '-D', this.rutas.pgdata]);
    return r.codigo === 0;
  }

  async _iniciarBase() {
    const c = this.cfg;
    fs.mkdirSync(this.rutas.logs, { recursive: true });
    if (!fs.existsSync(path.join(this.rutas.pgdata, 'PG_VERSION'))) {
      this._poner('iniciando', 'Creando la base de datos (solo la primera vez)...');
      const clave = path.join(this.datos, '.pgpass.tmp');
      fs.writeFileSync(clave, c.POSTGRES_PASSWORD);
      try {
        // C: el mismo orden de texto que la imagen postgres:16-alpine que usa el paquete con Docker (sin locale del sistema).
        const r = await this._pg('initdb.exe', ['-D', this.rutas.pgdata, '-U', c.POSTGRES_USER, '--pwfile', clave, '-E', 'UTF8',
          '--locale=C', '--auth-host=scram-sha-256', '--auth-local=scram-sha-256']);
        if (r.codigo !== 0) throw new Error('initdb fallo: ' + (r.stderr || r.stdout).slice(-600));
      } finally {
        try { fs.unlinkSync(clave); } catch (_e) { /* ya no existe */ }
      }
    }
    if (await this._baseCorriendo()) {
      this.log('La base ya estaba corriendo; se reutiliza.');
    } else {
      this._poner('iniciando', 'Iniciando la base de datos...');
      rotar(path.join(this.rutas.logs, 'postgres.log'));
      const opciones = `-p ${c.DB_PORT} -c listen_addresses=127.0.0.1 -c max_connections=60 -c shared_buffers=128MB -c timezone=UTC`;
      const r = await ejecutarSinTuberias(this.bin('pg', 'bin', 'pg_ctl.exe'), ['start', '-D', this.rutas.pgdata, '-w', '-t', '90', '-o', opciones,
        '-l', path.join(this.rutas.logs, 'postgres.log')], { env: this._entornoBase() });
      if (r.codigo !== 0) throw new Error('No arranco la base de datos; revisa logs\postgres.log');
    }
    const comunes = ['-h', '127.0.0.1', '-p', c.DB_PORT, '-U', c.POSTGRES_USER];
    const existe = await this._pg('psql.exe', [...comunes, '-d', 'postgres', '-tAc',
      `SELECT 1 FROM pg_database WHERE datname='${c.POSTGRES_DB}'`]);
    if (existe.codigo !== 0) throw new Error('No se pudo consultar la base: ' + existe.stderr.slice(-400));
    if (existe.stdout.trim() !== '1') {
      const r = await this._pg('createdb.exe', [...comunes, c.POSTGRES_DB]);
      if (r.codigo !== 0) throw new Error('No se pudo crear la base: ' + r.stderr.slice(-400));
    }
    const tabla = await this._pg('psql.exe', [...comunes, '-d', c.POSTGRES_DB, '-tAc', "SELECT to_regclass('public.experimento') IS NOT NULL"]);
    if (tabla.stdout.trim() !== 't') {
      this._poner('iniciando', 'Creando las tablas...');
      const r = await this._pg('psql.exe', [...comunes, '-d', c.POSTGRES_DB, '-v', 'ON_ERROR_STOP=1', '-q', '-f', this.bin('sql', '001_esquema.sql')]);
      if (r.codigo !== 0) throw new Error('No se pudo aplicar el esquema: ' + r.stderr.slice(-600));
    }
  }

  // ---------------------------------------------------------------- procesos hijos
  _entornoComun() {
    const c = this.cfg;
    const puerto = c.PUERTO_WEB;
    const ruta = [this.bin('ffmpeg'), this.bin('pg', 'bin'), process.env.PATH || process.env.Path || ''].join(path.delimiter);
    const direccion = c.DIRECCION_WEB || `http://${os.hostname()}:${puerto}`;
    return {
      ...process.env,
      PATH: ruta, Path: ruta,
      DB_HOST: '127.0.0.1', DB_PORT: c.DB_PORT,
      POSTGRES_USER: c.POSTGRES_USER, POSTGRES_PASSWORD: c.POSTGRES_PASSWORD, POSTGRES_DB: c.POSTGRES_DB,
      ARCHIVOS_DIR: this.rutas.archivos,
      MODO_DESARROLLADOR: c.MODO_DESARROLLADOR || 'false',
      WEB_URL: direccion,
      SMTP_HOST: c.SMTP_HOST || '', SMTP_PORT: c.SMTP_PORT || '587', SMTP_USER: c.SMTP_USER || '', SMTP_PASSWORD: c.SMTP_PASSWORD || '',
      SMTP_AUTH: c.SMTP_AUTH || 'false', SMTP_STARTTLS: c.SMTP_STARTTLS || 'false', SMTP_FROM: c.SMTP_FROM || '',
    };
  }

  _definiciones() {
    const c = this.cfg;
    const base = this._entornoComun();
    return {
      backend: {
        exe: this.bin('jre', 'bin', 'java.exe'),
        args: ['-Xmx1152m', '-Dfile.encoding=UTF-8', '-jar', this.bin('backend', 'fst-api.jar')],
        cwd: this.bin('backend'),
        env: {
          ...base, SERVER_PORT: c.PUERTO_WEB, WEB_DIR: this.bin('web'), JWT_SECRET: c.JWT_SECRET, JWT_EXPIRES_HOURS: c.JWT_EXPIRES_HOURS,
          MAX_UPLOAD_MB: c.MAX_UPLOAD_MB, SWAGGER_HABILITADO: 'false',
          ADMIN_ID: c.ADMIN_ID, ADMIN_NOMBRE: c.ADMIN_NOMBRE, ADMIN_APELLIDOS: c.ADMIN_APELLIDOS, ADMIN_CORREO: c.ADMIN_CORREO, ADMIN_PASSWORD: c.ADMIN_PASSWORD,
        },
      },
      worker: {
        exe: this.bin('python', 'python.exe'),
        args: ['-u', 'worker.py'],
        cwd: this.bin('worker'),
        env: {
          ...base, MODELO_CNN: this.bin('modelos', 'fst_cnn_seg.pt'), RESPALDOS_DIR: this.rutas.respaldos,
          WORKER_TZ: c.WORKER_TZ, EQUIPO_NOMBRE: c.EQUIPO_NOMBRE || '', PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1',
        },
      },
    };
  }

  _lanzar(nombre, def) {
    const ruta = path.join(this.rutas.logs, `${nombre}.log`);
    rotar(ruta);
    const salida = fs.openSync(ruta, 'a');
    fs.writeSync(salida, `\r\n--- ${new Date().toISOString()} arranque de ${nombre} ---\r\n`);
    const proceso = spawn(def.exe, def.args, { cwd: def.cwd, env: def.env, windowsHide: true, stdio: ['ignore', salida, salida] });
    fs.closeSync(salida);
    const reg = this.hijos[nombre] || { fallos: 0 };
    reg.proceso = proceso;
    reg.ultimoInicio = Date.now();
    this.hijos[nombre] = reg;
    this.log(`${nombre}: pid ${proceso.pid}`);
    proceso.on('error', (e) => this.log(`${nombre}: no se pudo lanzar: ${e.message}`));
    proceso.on('exit', (codigo) => {
      if (this.detenido || reg.proceso !== proceso) return;
      this.log(`${nombre}: termino con codigo ${codigo}`);
      // si duro mas de 2 minutos vivo, el fallo anterior ya no cuenta
      reg.fallos = Date.now() - reg.ultimoInicio > 120000 ? 1 : reg.fallos + 1;
      const espera = Math.min(30000, 2000 * 2 ** Math.min(reg.fallos, 4));
      this._poner(this.estado, `${nombre} se reinicia en ${Math.round(espera / 1000)} s`);
      setTimeout(() => {
        if (this.detenido) return;
        this._lanzar(nombre, this._definiciones()[nombre]);
      }, espera);
    });
    return proceso;
  }

  async _esperarSalud(maxMs = 180000) {
    const url = `http://127.0.0.1:${this.cfg.PUERTO_WEB}/api/health`;
    const fin = Date.now() + maxMs;
    while (Date.now() < fin) {
      if (this.detenido) throw new Error('detenido mientras se esperaba al backend');
      if ((await pedir(url)) === 200) return;
      const h = this.hijos.backend;
      if (h && h.proceso && h.proceso.exitCode !== null && h.fallos >= 5) break;
      await dormir(1500);
    }
    throw new Error(`El backend no respondio en ${Math.round(maxMs / 1000)} s; revisa logs\\backend.log`);
  }

  // ---------------------------------------------------------------- ciclo de vida
  async yaHayServidor() {
    if (!this.configuracionCompleta()) return false;
    const c = leerEnv(this.rutas.config);
    return (await pedir(`http://127.0.0.1:${c.PUERTO_WEB}/api/health`, 1500)) === 200;
  }

  async iniciar() {
    if (!this.detenido) return;
    this.detenido = false;
    try {
      this._poner('iniciando', 'Preparando...');
      if (!this.configuracionCompleta()) throw new Error('Falta la configuracion inicial (cuenta del administrador).');
      this.cfg = await this.configurar({});
      for (const d of [this.rutas.archivos, this.rutas.respaldos, this.rutas.logs]) fs.mkdirSync(d, { recursive: true });
      for (const [nombre, ruta] of [['java', this.bin('jre', 'bin', 'java.exe')], ['python', this.bin('python', 'python.exe')],
        ['pg_ctl', this.bin('pg', 'bin', 'pg_ctl.exe')], ['modelo', this.bin('modelos', 'fst_cnn_seg.pt')]]) {
        if (!fs.existsSync(ruta)) throw new Error(`Falta ${nombre} en la instalacion (${ruta}).`);
      }
      if (!(await puertoLibre(Number(this.cfg.PUERTO_WEB))) && (await pedir(`http://127.0.0.1:${this.cfg.PUERTO_WEB}/api/health`, 1500)) !== 200) {
        throw new Error(`El puerto ${this.cfg.PUERTO_WEB} lo usa otro programa. Cambia PUERTO_WEB en ${this.rutas.config}.`);
      }
      await this._iniciarBase();
      this._poner('iniciando', 'Iniciando el servidor...');
      const defs = this._definiciones();
      this._lanzar('backend', defs.backend);
      await this._esperarSalud();
      this._poner('iniciando', 'Iniciando el analizador de videos...');
      this._lanzar('worker', defs.worker);
      this._poner('listo', '');
      this.log(`Listo en http://localhost:${this.cfg.PUERTO_WEB}`);
    } catch (e) {
      this.log(`ERROR: ${e.message}`);
      this._poner('error', e.message);
      await this.detener(true);
      this.detenido = true;
      this._poner('error', e.message);
      throw e;
    }
  }

  async detener(sinCambiarEstado = false) {
    this.detenido = true;
    for (const nombre of ['worker', 'backend']) {
      const h = this.hijos[nombre];
      if (h && h.proceso && h.proceso.exitCode === null && h.proceso.pid) {
        await matarArbol(h.proceso.pid);
      }
    }
    this.hijos = {};
    if (this.cfg && fs.existsSync(path.join(this.rutas.pgdata, 'PG_VERSION'))) {
      const r = await this._pg('pg_ctl.exe', ['stop', '-D', this.rutas.pgdata, '-m', 'fast', '-w', '-t', '60']);
      if (r.codigo !== 0 && (await this._baseCorriendo())) this.log('No se pudo apagar la base: ' + (r.stderr || r.stdout).slice(-300));
    }
    if (!sinCambiarEstado) this._poner('detenido', '');
  }

  // Migracion desde el paquete con Docker: carga en la base de este programa un respaldo de pg_dump -Fc (el de la base del contenedor).
  // Reemplaza lo que haya en la base (la crea de nuevo) y la deja apagada al terminar. No arranca el backend ni el worker.
  async importarDump(archivo) {
    if (!fs.existsSync(archivo)) throw new Error(`No existe el respaldo: ${archivo}`);
    if (!this.configuracionCompleta()) throw new Error('Falta la configuracion inicial (cuenta del administrador).');
    this.cfg = await this.configurar({});
    this.detenido = false;
    try {
      await this._iniciarBase();
      const c = this.cfg;
      const comunes = ['-h', '127.0.0.1', '-p', c.DB_PORT, '-U', c.POSTGRES_USER];
      this.log('Importando el respaldo (se reemplaza la base actual)...');
      let r = await this._pg('dropdb.exe', [...comunes, '--if-exists', c.POSTGRES_DB]);
      if (r.codigo !== 0) throw new Error('No se pudo borrar la base anterior: ' + r.stderr.slice(-400));
      r = await this._pg('createdb.exe', [...comunes, c.POSTGRES_DB]);
      if (r.codigo !== 0) throw new Error('No se pudo crear la base: ' + r.stderr.slice(-400));
      r = await this._pg('pg_restore.exe', [...comunes, '-d', c.POSTGRES_DB, '--no-owner', '--exit-on-error', archivo]);
      if (r.codigo !== 0) throw new Error('No se pudo cargar el respaldo: ' + r.stderr.slice(-800));
      this.log('Respaldo importado.');
    } finally {
      await this.detener();
    }
  }

  // Estado de cada pieza, para mostrarlo en la ventana.
  async diagnostico() {
    const c = this.cfg || leerEnv(this.rutas.config);
    const vivo = (n) => !!(this.hijos[n] && this.hijos[n].proceso && this.hijos[n].proceso.exitCode === null);
    return {
      estado: this.estado, mensaje: this.mensaje, version: this.version,
      puerto: c.PUERTO_WEB ? Number(c.PUERTO_WEB) : null,
      base: this.cfg ? await this._baseCorriendo().catch(() => false) : false,
      backend: vivo('backend'), worker: vivo('worker'),
      web: c.PUERTO_WEB ? (await pedir(`http://127.0.0.1:${c.PUERTO_WEB}/api/health`, 1500)) === 200 : false,
    };
  }
}

module.exports = { Supervisor, leerEnv, escribirEnv, pedir, puertoLibre, LLAVES_ADMIN };
