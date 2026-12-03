// Firma de Cabina con la llave propia (Ed25519). La llave privada vive solo en el Mac de quien publica
// (~/.cabina-firma/privada.pem), nunca en GitHub: así, aunque alguien entrara en la cuenta de GitHub, no podría
// publicar una web ni una actualización que la app y el plugin acepten. La pública está en firma/publica.txt
// y dentro de la app (app/firma.js) y del plugin (WebSocketServer.cpp).
//
//   node herramientas/firmar.mjs web           Firma web/: pone en la política de seguridad (CSP) de index.html las
//                                              huellas de sus scripts y escribe web/firma.json (huella SHA-256 de
//                                              cada archivo)
//   node herramientas/firmar.mjs csp           Solo lo de la CSP, sin firmar (para probar la web en local)
//   node herramientas/firmar.mjs comprobar     Comprueba web/firma.json con la llave pública y que la CSP tiene las
//                                              huellas de los scripts (lo hace GitHub al publicar)
//   node herramientas/firmar.mjs app           Firma la última versión de la app publicada en la release "app":
//                                              descarga latest.yml y latest-mac.yml, comprueba que las huellas de
//                                              sus archivos coinciden con lo publicado y sube latest*.yml.sig
//   node herramientas/firmar.mjs plugins       Lo mismo con los plugins (release "plugins", plugins.yml)
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const RAIZ = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const WEB = path.join(RAIZ, 'web');
const PUBLICA = fs.readFileSync(path.join(RAIZ, 'firma', 'publica.txt'), 'utf8').trim();
const publica = crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: PUBLICA }, format: 'jwk' });
const privada = () => crypto.createPrivateKey(fs.readFileSync(path.join(os.homedir(), '.cabina-firma', 'privada.pem')));
const firmar = datos => crypto.sign(null, Buffer.from(datos), privada()).toString('base64url');
const valida = (datos, firma) => { try { return crypto.verify(null, Buffer.from(datos), publica, Buffer.from(firma, 'base64url')); } catch { return false; } };
const huella = buf => crypto.createHash('sha256').update(buf).digest('base64');

function archivosWeb(dir = WEB, base = ''){
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const rel = base ? base + '/' + e.name : e.name;
    if (e.name.startsWith('.') || rel === 'firma.json') return [];
    return e.isDirectory() ? archivosWeb(path.join(dir, e.name), rel) : [rel];
  }).sort();
}
const listaWeb = () => Object.fromEntries(archivosWeb().map(f => [f, huella(fs.readFileSync(path.join(WEB, f)))]));

// Política de seguridad de la web (CSP, 3-12-2026): la página solo ejecuta sus propios scripts, reconocidos por su
// huella, en vez de cualquiera escrito en ella ('unsafe-inline'). Si algún día se colara HTML ajeno en la página,
// un <script> metido ahí no se ejecutaría. Las huellas cambian con cada cambio de un script: se recalculan al
// firmar. (El plugin mete el suyo, que dice dónde está la web, antes de la CSP, así que no le afecta.)
const INDEX = path.join(WEB, 'index.html');
const CSP = /(<meta http-equiv="Content-Security-Policy" content=")([^"]*)(")/;
function conHuellas(html){
  if (!CSP.test(html)) throw new Error('index.html no tiene la política de seguridad (CSP)');
  const huellas = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => `'sha256-${huella(Buffer.from(m[1], 'utf8'))}'`);
  return html.replace(CSP, (_, a, csp, b) => a + csp.split(';').map(d => {
    const t = d.trim().split(/\s+/);
    if (t[0] !== 'script-src') return d;
    return ' ' + [...t.filter(x => !/^'(sha256-[^']*|unsafe-inline)'$/.test(x)), ...huellas].join(' ');
  }).join(';').replace(/^ /, '') + b);
}
function ponerHuellas(){
  const antes = fs.readFileSync(INDEX, 'utf8'), despues = conHuellas(antes);
  if (despues !== antes) fs.writeFileSync(INDEX, despues);
  console.log('CSP de web/index.html:', (despues.match(/'sha256-/g) || []).length, 'scripts por su huella' + (despues !== antes ? ' (actualizada)' : ''));
}

const orden = process.argv[2];
if (orden === 'web' || orden === 'csp') {
  ponerHuellas();
  if (orden === 'web') {
    const datos = JSON.stringify({ fecha: new Date().toISOString(), archivos: listaWeb() });
    fs.writeFileSync(path.join(WEB, 'firma.json'), JSON.stringify({ datos, firma: firmar(datos) }, null, 1) + '\n');
    console.log('web/firma.json firmado:', Object.keys(JSON.parse(datos).archivos).length, 'archivos');
  }
} else if (orden === 'comprobar') {
  const html = fs.readFileSync(INDEX, 'utf8');
  if (conHuellas(html) !== html) { console.error('La CSP de web/index.html no tiene las huellas de sus scripts (o deja ejecutar cualquiera): firma con node herramientas/firmar.mjs web'); process.exit(1); }
  const f = JSON.parse(fs.readFileSync(path.join(WEB, 'firma.json'), 'utf8'));
  if (!valida(f.datos, f.firma)) { console.error('La firma de web/firma.json no es válida'); process.exit(1); }
  const firmados = JSON.parse(f.datos).archivos, ahora = listaWeb();
  const mal = [...new Set([...Object.keys(firmados), ...Object.keys(ahora)])].filter(k => firmados[k] !== ahora[k]);
  if (mal.length) { console.error('Archivos sin firmar o cambiados desde la firma:', mal.join(', ')); process.exit(1); }
  console.log('web/firma.json válido:', Object.keys(ahora).length, 'archivos');
} else if (orden === 'app' || orden === 'plugins') {
  // Firma los yml de una release después de comprobar que cada archivo publicado tiene la huella que dicen
  const release = orden, ymls = orden === 'app' ? ['latest.yml', 'latest-mac.yml'] : ['plugins.yml'];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cabina-firma-'));
  const gh = (...a) => execFileSync('gh', a, { cwd: RAIZ, stdio: ['ignore', 'pipe', 'inherit'] }).toString();
  for (const yml of ymls) {
    gh('release', 'download', release, '-p', yml, '-D', tmp, '--clobber');
    const texto = fs.readFileSync(path.join(tmp, yml), 'utf8');
    for (const [, url, sha] of texto.matchAll(/-\s*url:\s*(\S+)\s*\n\s*sha512:\s*(\S+)/g)) {
      gh('release', 'download', release, '-p', url, '-D', tmp, '--clobber');
      const real = crypto.createHash('sha512').update(fs.readFileSync(path.join(tmp, url))).digest('base64');
      if (real !== sha) { console.error(`${url}: la huella no coincide con ${yml}. No se firma.`); process.exit(1); }
      fs.rmSync(path.join(tmp, url));
    }
    fs.writeFileSync(path.join(tmp, yml + '.sig'), firmar(texto));
    gh('release', 'upload', release, path.join(tmp, yml + '.sig'), '--clobber');
    const version = (texto.match(/^version:\s*'?([\d.]+)/m) || [])[1];
    try { gh('release', 'upload', release + '-v' + version, path.join(tmp, yml + '.sig'), '--clobber'); } catch {}
    console.log(`${yml} (versión ${version}) firmado y subido`);
  }
  fs.rmSync(tmp, { recursive: true, force: true });
} else {
  console.log('Uso: node herramientas/firmar.mjs web | csp | comprobar | app | plugins');
  process.exit(1);
}
