// Cabina como app de escritorio (Electron). Carga la web publicada, así que los cambios de la web llegan
// sin reinstalar la app. Lleva Chrome dentro, que es donde Cabina está probada, y evita los límites del
// navegador: Safari no puede hablar con los plugins, y Chrome frena las pestañas en segundo plano.
const { app, BrowserWindow, Menu, session, shell, desktopCapturer, ipcMain } = require('electron');
const path = require('path');
const updater = require('./updater');
const control = require('./control');
const plugins = require('./plugins');
const compartir = require('./compartir');
const audioSistema = require('./audio');
const webSegura = require('./web-segura');

// La web publicada. Cambiarla con CABINA_WEB solo vale en desarrollo (npm start): en la app instalada, una
// variable de entorno no puede llevarla a otra web (que heredaría micro, cámara y control remoto)
const WEB = (!app.isPackaged && process.env.CABINA_WEB) || 'https://1stpleiss.github.io/cabina/';
const ORIGIN = new URL(WEB).origin;
// Cabina es la web publicada y, de los archivos del ordenador, solo las páginas de la propia app (sin internet)
const APP_FILES = require('url').pathToFileURL(__dirname + path.sep).href;
const ours = url => { try { return new URL(url).origin === ORIGIN || url.startsWith(APP_FILES); } catch { return false; } };

// La app instalada no arranca con opciones que dejarían manejarla desde fuera (3-12-2026): con un depurador remoto
// (--remote-debugging-port o -pipe), otro programa del ordenador podría ejecutar código en la página de Cabina y usar
// sus permisos (micro, cámara, pantalla); con un proxy, otras reglas de nombres o sin comprobar los certificados,
// ver o cambiar su tráfico. --inspect y ELECTRON_RUN_AS_NODE ya los cierran los fusibles (electronFuses en
// package.json). En desarrollo (npm start) sí valen, para probar.
const VETADAS = ['remote-debugging-port', 'remote-debugging-pipe', 'remote-allow-origins', 'proxy-server', 'proxy-pac-url',
  'host-rules', 'host-resolver-rules', 'ignore-certificate-errors', 'ignore-certificate-errors-spki-list', 'disable-web-security'];
if (app.isPackaged && VETADAS.some(s => app.commandLine.hasSwitch(s))) { app.exit(1); process.exit(1); }

// Presentarse como un Chrome normal (sin "Electron" ni "cabina" en el identificador del navegador): algunos
// servicios, como Web3Forms (comentarios), rechazan lo que no parece un navegador
app.userAgentFallback = app.userAgentFallback.replace(/ (cabina|Electron)\/\S+/gi, '');

// Que el audio pueda sonar sin esperar a un clic (lo que llega de los demás, el hitmarker...)
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

if (!app.requestSingleInstanceLock()) app.quit();

// Todas las páginas de la app, aisladas del sistema (sandbox), aunque alguna ventana se olvide de pedirlo (3-12-2026)
app.enableSandbox();

let win = null;

// Ninguna página de la app (la web y las ventanas propias: elegir pantalla, aviso de compartir, control remoto) puede
// abrir otras ventanas, meter un <webview> ni irse a otra dirección. La ventana principal pone luego sus reglas
// (los enlaces externos van al navegador; la web, solo la de Cabina).
app.on('web-contents-created', (e, wc) => {
  wc.on('will-attach-webview', ev => ev.preventDefault());
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', ev => { if (!win || win.isDestroyed() || wc !== win.webContents) ev.preventDefault(); });
});

function createWindow(){
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 900, minHeight: 600,
    title: 'Cabina', backgroundColor: '#0d0e10', show: false,
    // Sin barra de título: los botones de la ventana van dentro de la cabecera de Cabina (la web deja
    // el hueco y marca por dónde se arrastra; ver .app en web/index.html)
    titleBarStyle: 'hidden',
    ...(process.platform === 'darwin'
      ? { trafficLightPosition: { x: 16, y: 16 } }
      : { titleBarOverlay: { color: '#0d0e10', symbolColor: '#ebe8e3', height: 46 } }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      // Sin esto, con la ventana tapada o minimizada se ralentiza la página y el audio da cortes
      backgroundThrottling: false,
      // Aislada del sistema (son los valores por defecto, explícitos) y sin herramientas de desarrollo en la app instalada
      contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true,
      devTools: !app.isPackaged,
    },
  });
  win.once('ready-to-show', () => win.show());
  // En pantalla completa de Mac no hay semáforo: la web quita el hueco que le deja
  win.on('enter-full-screen', () => win.webContents.send('fullscreen', true));
  win.on('leave-full-screen', () => win.webContents.send('fullscreen', false));
  // Con backgroundThrottling apagado la página se cree siempre visible: se le dice cuándo no se ve (minimizada u
  // oculta) para que pare lo que solo es para verse
  const visible = v => { if (!win.isDestroyed()) win.webContents.send('ventana:visible', v); };
  win.on('minimize', () => visible(false)); win.on('hide', () => visible(false));
  win.on('restore', () => visible(true)); win.on('show', () => visible(!win.isMinimized()));

  // Enlaces externos (descargas de los plugins, créditos...) al navegador; Cabina se queda en la app
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (ours(url)) return;
    e.preventDefault();
    if (/^https?:/.test(url)) shell.openExternal(url);
  });

  // Sin internet: página propia con botón para reintentar
  win.webContents.on('did-fail-load', (e, code, desc, url, isMain) => {
    if (isMain && code !== -3) win.loadFile(path.join(__dirname, 'offline.html'), { query: { web: WEB } });
  });

  win.loadURL(WEB);
}

// Permisos: solo para la web de Cabina y solo los que usa (micro y cámara, compartir pantalla, pantalla completa,
// copiar el enlace, elegir la salida de audio y hablar con los plugins en 127.0.0.1). Ningún otro (ubicación,
// notificaciones, USB, MIDI, leer el portapapeles...), aunque los pida.
const PERMISOS = new Set(['media', 'display-capture', 'fullscreen', 'clipboard-sanitized-write', 'speaker-selection',
  'local-network', 'local-network-access', 'loopback-network']);
function permissions(){
  const s = session.defaultSession;
  s.setPermissionRequestHandler((wc, perm, cb, details) => cb(PERMISOS.has(perm) && ours(details.requestingUrl || wc.getURL())));
  s.setPermissionCheckHandler((wc, perm, origin) => PERMISOS.has(perm) && ours(origin || (wc && wc.getURL()) || ''));
  webSegura.setup(s, WEB); // solo la web firmada

  // Compartir pantalla. En Mac (macOS 15 o posterior) se usa el selector del propio sistema, el de FaceTime
  // o Safari: no necesita el permiso de grabación de pantalla, que hay que dar a mano en Ajustes, obliga a
  // reiniciar la app y, sin firma de Apple, se pierde con cada actualización (por eso no se podía compartir).
  // En Windows y Macs anteriores, ventana propia para elegir pantalla o ventana (el DAW).
  s.setDisplayMediaRequestHandler(async (req, cb) => {
    const id = await pickSource();
    const src = id && (await desktopCapturer.getSources({ types: ['screen', 'window'] })).find(x => x.id === id);
    control.setDisplay(src && src.id.startsWith('screen:') ? src.display_id : null); // para el control remoto
    // Audio del sistema, si la web lo pide: solo con una pantalla entera y solo en Windows (Electron no lo da en
    // Mac por esta vía). Incluye lo que suena en Cabina; la web lo avisa.
    const audio = src && req.audioRequested && process.platform === 'win32' && src.id.startsWith('screen:') ? { audio: 'loopback' } : {};
    // Al cancelar, Electron rechaza la petición (la web recibe un AbortError) y además lanza aquí
    try { src ? cb({ video: src, ...audio }) : cb({}); } catch {}
  }, { useSystemPicker: true });
}

let picking = null;
async function pickSource(){
  if (picking) return null;
  const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 } });
  const list = sources
    .filter(x => x.name && !/^Cabina$/.test(x.name))
    .map(x => ({ id: x.id, name: x.name, screen: x.id.startsWith('screen:'), thumb: x.thumbnail.toDataURL() }));
  picking = new BrowserWindow({
    parent: win, modal: true, width: 820, height: 560, resizable: false, minimizable: false,
    title: 'Compartir pantalla', backgroundColor: '#0d0e10', show: false,
    webPreferences: { preload: path.join(__dirname, 'picker-preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  const w = picking;
  w.once('ready-to-show', () => w.show());
  return new Promise(resolve => {
    // Solo cuenta lo que diga la ventana de elegir (3-12-2026): antes, cualquier página de la app podía contestar
    // por ella (la lista de ventanas abiertas o qué compartir)
    const suya = e => !w.isDestroyed() && e.sender === w.webContents;
    const elegir = (e, id) => { if (!suya(e)) return; done(list.some(x => x.id === id) ? id : null); w.close(); };
    const done = id => { ipcMain.removeHandler('picker:sources'); ipcMain.removeListener('picker:choice', elegir); picking = null; resolve(id); };
    ipcMain.handle('picker:sources', e => suya(e) ? list : []);
    ipcMain.on('picker:choice', elegir);
    w.on('closed', () => { if (picking === w) done(null); });
    w.loadFile(path.join(__dirname, 'picker.html'));
  });
}

function menu(){
  const mac = process.platform === 'darwin';
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ label: 'Cabina', submenu: [
      { role: 'about', label: 'Acerca de Cabina' },
      { label: 'Buscar actualizaciones…', click: () => updater.check(true) },
      { label: 'Instalar o actualizar los plugins…', click: () => plugins.check(true) },
      { type: 'separator' },
      { role: 'hide', label: 'Ocultar Cabina' }, { role: 'hideOthers', label: 'Ocultar otros' }, { role: 'unhide', label: 'Mostrar todo' },
      { type: 'separator' },
      { role: 'quit', label: 'Salir de Cabina' },
    ] }] : [{ label: 'Cabina', submenu: [
      { label: 'Buscar actualizaciones…', click: () => updater.check(true) },
      { label: 'Instalar o actualizar los plugins…', click: () => plugins.check(true) },
      { type: 'separator' },
      { role: 'quit', label: 'Salir' },
    ] }]),
    { role: 'editMenu' },
    { label: 'Ver', submenu: [
      { label: 'Volver a cargar', accelerator: 'CmdOrCtrl+R', click: () => win && win.loadURL(WEB) },
      ...(app.isPackaged ? [] : [{ role: 'toggleDevTools', label: 'Herramientas de desarrollo' }]),
      { type: 'separator' },
      { role: 'resetZoom', label: 'Tamaño real' }, { role: 'zoomIn', label: 'Ampliar' }, { role: 'zoomOut', label: 'Reducir' },
      { type: 'separator' },
      { role: 'togglefullscreen', label: 'Pantalla completa' },
    ] },
    { role: 'windowMenu' },
  ]));
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
ipcMain.on('app:version', e => { e.returnValue = app.getVersion(); });
ipcMain.on('plugins:check', e => { if (win && e.sender === win.webContents) plugins.check(true); });
app.whenReady().then(() => { permissions(); menu(); createWindow(); updater.start(() => win); plugins.start(() => win); control.setup(() => win); compartir.setup(() => win); audioSistema.setup(() => win); });
app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
app.on('window-all-closed', () => app.quit());
