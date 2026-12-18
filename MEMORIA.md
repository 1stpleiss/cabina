# Cabina — Memoria del proyecto

> Estudio virtual privado para escuchar el DAW en alta calidad, hablar y verse con colegas.
> Alternativa casera, gratuita o casi, a apps como Muse.
>
> Autor: Fran · Versión 0.1 · Octubre de 2026

---

## Índice

1. [Objetivo](#1-objetivo)
2. [Qué incluye](#2-qué-incluye)
3. [Arquitectura](#3-arquitectura)
4. [La web](#4-la-web)
5. [Los plugins](#5-los-plugins)
6. [Protocolo entre la web y los plugins](#6-protocolo-entre-la-web-y-los-plugins)
7. [Calidad de audio y latencia](#7-calidad-de-audio-y-latencia)
8. [Puesta en marcha](#8-puesta-en-marcha)
9. [Uso en sesión](#9-uso-en-sesión)
10. [Compilar los plugins](#10-compilar-los-plugins)
11. [Estructura de carpetas](#11-estructura-de-carpetas)
12. [Costes](#12-costes)
13. [Seguridad y privacidad](#13-seguridad-y-privacidad)
14. [Limitaciones conocidas](#14-limitaciones-conocidas)
15. [Pruebas realizadas](#15-pruebas-realizadas)
16. [Hoja de ruta](#16-hoja-de-ruta)
17. [Solución de problemas](#17-solución-de-problemas)
18. [Licencias](#18-licencias)

---

## 1. Objetivo

Trabajar mezclas y producciones en remoto con colegas (la mayoría en Mac, alguno en Windows) sin pagar suscripciones:

- Escuchar el DAW de otra persona **en estéreo y con calidad alta**, no con el audio comprimido de una videollamada.
- Hablar y verse a la vez.
- Poder **grabar en tu DAW** lo que suena en el DAW del otro.
- Coste cercano a cero y sin servidores propios que mantener.

Lo que **no** pretende: tocar en sincronía en tiempo real. La latencia de internet lo impide en cualquier app de este tipo, Muse incluida.

## 2. Qué incluye

| Pieza | Qué hace | Dónde |
|---|---|---|
| **Web Cabina** | Sala por enlace con vídeo, voz, chat, envío del DAW en alta calidad, medidores, grabación WAV | `web/index.html` |
| **Cabina Send** (VST3/AU) | Va en el máster. Deja pasar el audio intacto y lo entrega a la web, sin BlackHole ni VB-Cable | `plugin/` |
| **Cabina Retorno** (VST3/AU) | Va en una pista. Recibe de la web el DAW de un colega para escucharlo o grabarlo | `plugin/` |
| **App de escritorio** (Mac y Windows) | La misma web dentro de una app (Electron), sin los límites del navegador | `app/` |
| **Compilación automática** | GitHub compila los plugins y la app para Mac y Windows | `.github/workflows/compilar.yml`, `app.yml` |

Los plugins son **opcionales**: la web funciona sola con un cable de audio virtual.

## 3. Arquitectura

```
   TU ORDENADOR                                           ORDENADOR DE TU COLEGA
 ┌──────────────────────────────┐                       ┌──────────────────────────────┐
 │ DAW                          │                       │ DAW                          │
 │  máster ─► [Cabina Send] ────┼─ ws://127.0.0.1:47800 │                              │
 │                              │        │              │  pista ◄─ [Cabina Retorno] ◄─┼─ ws://127.0.0.1:4780x
 │                              │        ▼              │                              │        ▲
 │ Chrome: web Cabina           │                       │ Chrome: web Cabina           │        │
 │  · micro + cámara ───────────┼═══ WebRTC (P2P) ═════►│  · vídeo y voz               │        │
 │  · DAW (Opus 510 kbps) ──────┼═══ WebRTC (P2P) ═════►│  · DAW entrante ─────────────┼────────┘
 └──────────────────────────────┘                       └──────────────────────────────┘
                 │                                                    │
                 └──────── PeerJS (solo para encontrarse) ────────────┘
```

- **El audio y el vídeo van directos de ordenador a ordenador** (WebRTC peer-to-peer). No pasan por ningún servidor, salvo cuando un router no deja conectar directamente; entonces se usa un servidor TURN de relevo: el de Cloudflare desde el 29-10-2026 (los de PeerJS ya no existían; ver §13, *Relevo*).
- **PeerJS** solo hace de "centralita" para que los navegadores se encuentren. Se usa su servidor público gratuito.
- **Los plugins hablan con la web por localhost** (WebSocket en `127.0.0.1`). No abren nada hacia internet.

## 4. La web

Un único archivo HTML (más el icono `icono.png`, el logo de Cabina, y las fuentes en `fuentes/`), sin build. Dependencias desde CDN: PeerJS y, solo si se elige la reducción de ruido *Fuerte*, la reducción de ruido RNNoise (`@sapphi-red/web-noise-suppressor@0.4.1`, MIT, desde jsDelivr).

### Sala

- **Tipo de sala** (29-10-2026): antes de entrar se elige *Pública* o *Con contraseña* (lo decide quien la crea; los demás eligen lo mismo; se recuerda el último tipo usado). En la cabecera de la sala sale un candado si es con contraseña.
  - **Pública**: entra quien sepa el nombre. Enlace: `?sala=nombre`.
  - **Con contraseña**: hace falta la contraseña o el enlace de *Invitar* (`?sala=nombre&privada=1#k=clave`), que deja entrar sin escribirla. Con el enlace, o en una sala en la que ya entraste en este navegador, no se pide la contraseña.
  - *Invitar* (arriba a la derecha) copia el enlace. En el campo *Sala* se puede pegar el enlace entero (hasta 300 caracteres).
- **Cómo funciona la clave** (`roomSetup`, `useRoom`, `checkAuth`):
  - La contraseña no viaja nunca. De ella sale la clave de la sala: PBKDF2-SHA256, 300 000 vueltas, con `cabina|<sala>` de sal. En las públicas la clave es el SHA-256 de `cabina-publica|<sala>`, así que cualquiera con el nombre la tiene.
  - El ID de la sala en PeerJS es `cabina-v3-` + los primeros 128 bits del SHA-256 de `cabina|<tipo>|<sala>`: una pública y una con contraseña del mismo nombre son salas distintas.
  - Al conectar, quien se conecta manda primero su prueba (`auth`: HMAC-SHA256 con la clave de `<ID de la sala>|<ID de quien la manda>|<ID de quien la recibe>`). Quien recibe la comprueba y **solo entonces** manda la suya: así nadie de fuera obtiene nada con lo que adivinar la contraseña sin preguntar a la sala. Con los dos, `ok`; hasta entonces no se manda nada más (`send` lo bloquea; las llamadas y conexiones de quien no lo ha demostrado se cierran). Quien no lo demuestra en 10 s se descarta.
  - Prueba mala: se contesta `auth-no` y quien se equivocó vuelve a la entrada con "Contraseña incorrecta" (`wrongPass`, `?clave=mal`). Tras 5 intentos fallidos en un minuto, la sala rechaza todos durante ese minuto.
  - Claves recordadas (`localStorage`, `cabina-claves-v3`): la de cada sala con contraseña, guardada al conectar con alguien que la ha aceptado o al crearla.
  - Historia: hasta el 27-10-2026 la sala era solo su nombre (`cabina-v1-`), y quien lo adivinara podía entrar y oír el DAW. Del 27 al 29-10-2026 todas las salas tenían una clave al azar en el enlace (`cabina-v2-`) y no se podía entrar escribiendo el nombre. Los enlaces de esos días ya no sirven.
- El primero en entrar reserva el ID de la sala en PeerJS y hace de **anfitrión**. Los demás se conectan a él, reciben la lista de quién hay y se conectan con todos (**malla**).
- *Entrar* se desactiva al pulsarlo (`S.entering`). Pedir micro y cámara tarda un momento, y hasta el 22-10-2026 un segundo clic metía a la misma persona dos veces: los demás la veían duplicada y ella se veía dos veces.
- Sin nombre se entra como "Anónimo", pero no se guarda como nombre para la próxima vez.
- **Si se pierde el anfitrión** (se va, cierra la pestaña o se le corta la red), los invitados lo vuelven a buscar cada 2 s (`lostHost`). Si ya no está, el primero de los que quedan, por orden de ID, reserva el ID de la sala y pasa a ser anfitrión; los demás se conectan a él y vuelven a verse todos. Una conexión que no se abre en 8 s se descarta y se reintenta (pasa si el servidor aún no sabe que el anfitrión se ha ido).
  - Hasta el 26-10-2026 nadie se reconectaba: tras un corte, cada uno se quedaba solo en su sala creyendo que se había ido el otro, y quien entraba después acababa en otra sala distinta.
  - Probado con 4 navegadores: un corte de red, la anfitriona que sale con *Salir*, alguien que entra después y la anfitriona que cierra la pestaña de golpe. En todos los casos se vuelven a ver en 6–15 s.
- **Salir** avisa a los demás (`bye`) para que te quiten al momento y vuelve a la portada. En la Cabina servida por el plugin (Safari), si el DAW ya está cerrado la portada no cargaría y Safari daba error: entonces se vuelve a la web publicada (`goHome`).
- El nombre de cada persona llega en su saludo (`hello`) o en los datos de la conexión que abre ella. Hasta el 26-10-2026, al conectarte tú a alguien, se le ponía tu nombre hasta que llegaba su saludo.
- **Presencia**: cada participante manda una señal de vida (`ping`) cada 3 s por el canal de datos. Quien lleve 15 s sin darla (conexión caída, móvil bloqueado) sale de la sala para los demás.
- **Echar**: el anfitrión ve un botón *Echar* en cada vídeo. Manda `kick` a esa persona (su web sale de la sala) y `kicked` al resto, que la quitan y no vuelven a conectar con ella. Solo se obedecen si vienen del ID del anfitrión. Si la persona vuelve a entrar con el enlace, puede hacerlo (no es un bloqueo permanente).

### Conexiones por cada pareja de personas

| Canal | Contenido | Ajustes |
|---|---|---|
| Datos | nombres, chat, cámara on/off, aviso de fin de emisión, cabina de voz (`vox-*`) | fiable |
| Llamada "talk" | micro + cámara | supresión de ruido activada; cancelación de eco activada salvo en Safari (ver §14) |
| Llamada "daw" | audio del DAW (modo Opus) | Opus estéreo 510 kbps, FEC, sin DTX, sin procesado de voz |
| Datos "pcm" | audio del DAW (modo sin pérdidas) | PCM 16 bit con dither o 24 bit, bloques de 20 ms, canal fiable y ordenado |
| Datos "file" | un archivo del chat (una conexión por archivo y persona); también la base y las tomas de la cabina de voz (con `vox` en los datos de la conexión) | fiable y ordenado, trozos de 64 KB |
| Llamada "screen" | pantalla compartida (solo vídeo) | hasta 30 fps, 4 Mbps, prioriza nitidez (`contentHint = detail`, `maintain-resolution`) |

### Estética (30-10-2026)

Capa de estilo "Estética" al final del `<style>` de `web/index.html`, a juego con el icono. Solo cambia el aspecto (mismos elementos y comportamiento):
- **Fondo** casi negro (`#07080b`) con un resplandor azul arriba y otro tenue abajo a la derecha.
- **Superficies de cristal** (tarjetas, paneles, menús, dock, avisos): degradado translúcido, desenfoque (`backdrop-filter`), borde fino y un canto de luz arriba; esquinas grandes (18–24 px) y sombras suaves.
- **Logo** (las dos C con la cápsula, SVG en la propia página con el degradado `lgC`) en la entrada y en la cabecera, en lugar del punto azul; sigue sonando a hitmarker al pulsarlo (clase `dot`).
- **Botones**: translúcidos; el principal (Entrar, Emitir DAW, descargar) con degradado azul y brillo. **Campos** más altos, con anillo azul al enfocar; desplegables con flecha propia.
- **Sala**: cabecera sin línea; contador con punto verde; vídeos con esquinas de 20 px, etiqueta del nombre en cristal y aro azul brillante al hablar; sin cámara, un círculo azul con la inicial; con pocas personas los vídeos se centran en vertical. **Dock** de controles flotante y centrado, con separadores. **Chat** en burbujas (las tuyas a la derecha, en azul; clase `mine`).
- **Movimiento** suave al aparecer menús, ventanas y avisos; desactivado con "reducir movimiento" del sistema.
- **Móvil** (≤ 560 px): dock compacto en una fila (sin compartir pantalla, que el móvil no permite, y *Emitir DAW* solo con icono); la versión, solo en *Ajustes*.
- En la app, la cabecera mantiene 46 px de alto (centro a 23 px, donde se alinearon los botones de la ventana): comprobado el 30-10-2026.

### Interfaz (rehecha el 27-10-2026)

Antes había diez controles sueltos en la cabecera y cajas fijas a la derecha. Ahora:
- **Entrada**: nombre y sala; *Activar micro y cámara* (si ya hay permiso, sale solo) muestra la **prueba de dispositivos**: vista previa de la cámara (en espejo si lo tienes puesto), nivel del micro y nivel de la entrada del DAW, para comprobar que funcionan antes de entrar. Con *Cabina Send (plugin)* elegido, la página lo busca cada 2 s y el nivel sale del propio audio del plugin (en Safari sin acceso a la red local dice "Se conecta al entrar"). Todo se apaga al pulsar *Entrar* (`pvStop`); si entrar falla, vuelve. **Al entrar no se emite el DAW** (desde el 10-11-2026; antes empezaba solo si había una entrada elegida): se empieza con *Emitir DAW*, y la entrada elegida se recuerda. Debajo, una línea: "Usa auriculares · Plugin para emitir" (y, a quien llega con un enlace de invitación, *App de escritorio*). El botón azul es *Activar micro y cámara* hasta que se ve la prueba de dispositivos; entonces lo es *Entrar* (3-12-2026: antes, con *Entrar* aún apagado, el único botón azul de la pantalla era *Descargar para Mac*, y había invitados que lo pulsaban creyendo que entraban; ver *Descargas, solo si se piden*).
- **Cabecera**: la sala, cuánta gente hay, *Instalar la app* (18-12-2026: solo en el navegador del ordenador, a la vista desde el principio y no en un menú; abre la ventana de descarga y no descarga nada sin otro clic), *Comentarios* (3-12-2026) e *Invitar*.
- **Barra de abajo** (`#bar`), con iconos (el nombre sale al pasar el ratón; trazos de Lucide, ISC, en `ICONS`) y una flecha que abre las opciones de cada uno (`.pop`, se cierran al pulsar fuera o con Escape):
  - Micro (rojo al silenciarlo) ▾ micro y reducción de ruido.
  - Cámara ▾ cámara, *Espejo* y *Perrito* (antes estaban encima de tu vídeo).
  - Compartir pantalla.
  - **Emitir DAW** (botón principal) ▾ entrada y calidad, con la explicación del modo sin pérdidas y el estado del plugin. Estados (`dawState`): *Emitir DAW* · *Esperando…* (a Cabina Send, o mientras se abre el audio del sistema; pulsar cancela) · *Parar DAW* con un medidor fino dentro.
  - Chat, con el número de mensajes sin leer.
  - Ajustes ▾ salida de escucha, buscar Cabina Retorno y descargar los plugins.
  - Salir.
- **Panel derecho**: solo aparece con el chat abierto o cuando alguien emite su DAW (`layoutAside`); si no, las cámaras ocupan todo el ancho.
  - *DAW en directo*: una tarjeta compacta por persona (punto rojo, nombre, silenciar, grabar, medidor, volumen y, si hay retornos, *A mi DAW*). Los datos técnicos (kbps, pérdidas, colchón) salen al pasar el ratón.
  - **Chat**: empieza abierto al entrar y se abre y se cierra con su botón. Con él cerrado, los mensajes de otros se cuentan en el botón. (Del 27 al 28-10-2026 se cerraba solo tras 30 s sin tocarlo; se quitó porque molestaba.) Se pueden soltar archivos en cualquier parte de la sala: se abre el chat y se mandan.
- **Vídeos de los demás**: el volumen de su voz y *Echar* salen solo al pasar el ratón.
- **Enviar comentarios** (29-10-2026; botón con icono desde el 3-12-2026): botón *Comentarios* con su icono (un bocadillo con un corazón, `fb` en `ICONS`) junto al logo de la entrada y en la cabecera de la sala, junto a *Invitar*. Hasta el 3-12-2026 era un enlace de texto al pie de la entrada y en *Ajustes*, y casi no se veía. Formulario con el mensaje y, si quieren, su correo para contestarles. Lo manda **Web3Forms** (`api.web3forms.com`) por correo a Pleiss; la web no tiene servidor propio. Va el mensaje, el correo (como respuesta), el nombre y si es la web, la web desde el plugin o la app (y el navegador); no va la sala. La clave de Web3Forms (`FEEDBACK_KEY`) es pública por diseño: solo sirve para mandar mensajes a ese correo, que no aparece en la web. Va como formulario normal (`FormData`), no como JSON: con JSON el navegador hace una consulta previa (CORS) que Cloudflare, delante de Web3Forms, rechaza. Web3Forms rechaza también lo que no parece un navegador normal (`curl`, Chrome sin ventana); por eso la app se presenta como un Chrome normal (`userAgentFallback` sin `Electron`). Gratis hasta 250 mensajes al mes. Probado el 29-10-2026: el mensaje de prueba se envió y Web3Forms lo aceptó.
- **Versión** (30-10-2026): abajo a la izquierda de la entrada, en pequeño y discreto (y en *Ajustes* dentro de la sala): en la app, "App 0.1.x · Web 30 oct 2026"; en el navegador, solo la fecha de la web, que sale de su firma (`firma.json`). La app da su número a la web por `CABINA_APP.version`.
- **Descargas, solo si se piden** (3-12-2026). Había invitados a los que "se les descargaba la app sin aceptar": la primera vez que se abría la web saltaba solo el aviso de los plugins, con un botón azul de descarga directa, y en la entrada el único botón azul (con *Entrar* apagado) era *Descargar para Mac*; un clic para cerrar o para "entrar" descargaba el `.dmg`. Ahora:
  - Nada se abre solo: el aviso de los plugins sale solo desde *Plugin para emitir*, *Ajustes* o *¿No tienes Cabina Send?* (opciones de *Emitir DAW*); se borra la clave antigua `cabina-plugin-visto`.
  - La app se descarga desde una ventana propia (`#dl`): icono, "Para entrar en una sala no hace falta: el navegador vale", cuatro ventajas, *Descargar para Mac* / *Descargar para Windows* (el de tu sistema primero y en azul), "Gratis y sin cuenta · Mac (Intel y Apple Silicon) y Windows 10 y 11" y *Ahora no*. Se llega a ella desde *Ver la app* (tarjeta "Cabina para escritorio" de la portada), *App de escritorio* (línea de abajo), el aviso de los plugins o, dentro de una sala, *Instalar la app* (cabecera, 18-12-2026). Al pulsar una descarga se cierra y avisa "Descargando la app. Ábrela cuando termine.". Escape o un clic fuera la cierran.
  - A quien llega con un enlace de invitación (`?sala=`) no se le enseña la tarjeta de la app: solo el enlace discreto *App de escritorio*. En móviles (también el iPad, que se presenta como Mac) no se ofrece la app; dentro de la app, tampoco. Desde el 18-12-2026, con el enlace de una sala y antes de entrar, esa ventana lleva además *¿Ya la tienes? Abrir esta sala en la app* (*Funciones*, *Enlaces de sala en la app*).
- **Pantalla compartida en grande** (3-12-2026, `#stage`): arriba a la izquierda, una etiqueta con el icono de pantalla y el nombre de quien comparte; arriba a la derecha, *Pedir control* (icono de puntero y texto) y un botón solo con icono para la pantalla completa (dos flechas en diagonal hacia fuera, o hacia dentro para salir; el nombre sale al pasar el ratón). Al entrar en pantalla completa sale un momento (1,9 s) el logo de Cabina en el centro con "Pantalla de Fran" y "Esc para salir", y queda una marca de agua discreta (logo y "Cabina") en la esquina de abajo; los controles se esconden tras 2,5 s sin mover el ratón y vuelven al moverlo. Doble clic sobre la pantalla o la tecla F entran y salen (no mientras controlas el ordenador de otro: esos gestos son suyos). Antes eran dos botones de texto sobre la imagen que se confundían con lo compartido. Con "reducir movimiento", el logo aparece y desaparece sin animación.
- **Aviso de pantalla compartida** (10-11-2026, `#shareHud`): mientras compartes, una cápsula arriba en el centro con un punto rojo, "Compartiendo tu pantalla", la casilla **Audio del sistema** y **Dejar de compartir**. En la app, además, una cápsula flotante encima de todo y en todos los escritorios (`app/compartir.js`, `compartir.html`), para saberlo aunque Cabina esté detrás; su botón deja de compartir. La del control remoto va justo debajo (64 px).
  - **Moverlo y esconderlo** (10-11-2026): se arrastra desde cualquier parte que no sea un botón (doble clic: vuelve arriba al centro) y se queda donde lo dejes, también en las siguientes veces (`prefs.hudPos`, en este navegador; nunca se sale de la ventana). La flecha lo esconde deslizándolo hacia el borde más cercano, donde queda una pestañita con el punto rojo; al pulsarla vuelve deslizándose. Cada vez que empiezas a compartir se ve otra vez. Sombra en capas con un brillo rojo suave. Sin animaciones si el sistema pide reducir movimiento.
  - **En la app** (desde la 0.1.19) el aviso de la página no se muestra: es la ventana flotante la que hace de aviso (`CABINA_APP.hud`), para que solo haya uno y se pueda llevar fuera de la ventana de Cabina. Ver §5, *App de escritorio*. Con apps anteriores se siguen viendo los dos.
- **Audio del sistema al compartir** (10-11-2026, casilla del aviso, `prefs.screenAudio`): se pide junto con la imagen (`getDisplayMedia` con `audio`, `systemAudio: 'include'` y `restrictOwnAudio`). Cambiar la casilla vuelve a abrir el selector, porque el navegador no deja añadir audio a una captura ya empezada. Va en alta calidad (Opus estéreo 510 kbps, como el DAW) y quien lo recibe lo oye por su salida elegida. Dónde funciona: Chrome y Edge (en Mac, desde Chrome 141 y macOS 14.2), la app en Windows (`audio: 'loopback'`, solo con una pantalla entera) y la app en Mac con macOS 14.2 o posterior (desde el 10-11-2026, con su propio ayudante: §5, *App de escritorio*). **Lo que suena en la propia Cabina** (voces, el DAW que llega) se deja fuera con `restrictOwnAudio` en el navegador que lo permite y con el ayudante en la app de Mac; si no (la app en Windows, navegadores sin esa opción), el aviso dice "Lo que suena en Cabina también se envía: silencia a los demás mientras", porque los demás se oirían a sí mismos. Desde el 18-12-2026 también es una entrada del DAW (*Funciones*, *Audio del sistema como entrada del DAW*): mientras va por ahí, la casilla está apagada y lo explica, en la página y en el aviso flotante de la app (`lock`), porque se oiría dos veces.
- **IP dentro de la sala** (10-11-2026, `#ipPill` junto al contador): "IP oculta" (azul) si la conexión va por el relevo, "IP visible" en ámbar si se pidió ocultarla pero el relevo no respondió, y "IP visible" neutra si se quitó la casilla. Se decide al entrar; al pasar el ratón explica cada caso.
- **Micro silenciado** (28-10-2026): un círculo rojo con el micro tachado arriba a la izquierda de tu vídeo, y los demás lo ven también en el tuyo (mensaje `mic` y campo `mic` del saludo).
- **Medidores como los de un DAW** (28-10-2026, clase `.mtr`): los colores están fijos en su sitio (verde hasta −18 dB, ámbar hasta −6 dB, rojo arriba) y el nivel solo destapa más o menos barra (`clip-path`), en segmentos de 4 px. Antes el degradado entero se encogía con el nivel y los colores se movían.
- **Barras de volumen y de posición** (28-10-2026): pista fina con la parte llena en azul (`--fill`, que pone `fillRange` en cada cambio) y tirador blanco con sombra, igual en Chrome, Safari y Firefox.
- **Reproductor de audios del chat** (28-10-2026, `audioPlayer`): botón redondo azul de reproducir/pausa, barra de posición y tiempo, en una tarjeta como la del archivo. Suena por la salida elegida y solo uno a la vez. Sustituye al reproductor del navegador.
- **Textos** recortados en toda la página (avisos, ventanas de los plugins y de Safari, opciones de calidad).
- Probado el 27-10-2026 en Chrome con dos participantes simulados: vista previa (vídeo y nivel del micro), entrar, contador de mensajes, DAW de otro en el panel, menús y cierre del chat a los 30 s, sin errores en la consola. El 28-10-2026: chat abierto al entrar y sigue abierto pasados 35 s, icono de micro silenciado en tu vídeo y en el que ven los demás, reproductor de un .wav recibido (avanza y marca el tiempo) y medidores segmentados con colores fijos.

### Funciones

- Selector de cámara, micro, entrada del DAW y salida de escucha. Se recuerdan en el navegador de cada persona (`localStorage`, clave `cabina-prefs`). Si ya dio permiso de micro y cámara, se rellenan solos al abrir la página.
- **Dispositivos que aparecen o desaparecen** (auriculares, interfaces, la cámara del iPhone): si el micro o la cámara que usas desaparecen, o usas el micro del sistema y el sistema cambia a otro, la página cambia sola sin cortar a los demás y avisa (`followDevices`, al cambiar la lista de dispositivos o al terminarse la pista). Lo mismo con la salida de escucha. Hasta el 26-10-2026 la pista se quedaba muerta y los demás dejaban de oírte, y el desplegable mostraba otro dispositivo sin haberlo cambiado de verdad. Cambiar de micro a mano ya funcionaba (probado: el otro sigue oyendo con los tres micros de prueba y con la reducción de ruido fuerte). Desde el 15-12-2026 los cambios de micro (y los de cámara) van de uno en uno (`switchTalk` los pone en cola y `switchTalkNow` hace cada uno): si dos se solapaban (cerrar la cabina de voz mientras el micro se reabría, o dos cambios de dispositivo seguidos), los dos partían de la misma pista vieja y quedaban dos pistas de micro vivas; la sala oía una y el botón de silenciar apagaba la otra (§15).
- **Calidad de emisión**: Opus 510 kbps (por defecto) o sin pérdidas a 16 o 24 bit (ver §7).
- Aviso con los enlaces de descarga de los plugins, desde *Plugin para emitir* en la entrada, desde *Ajustes* o desde *¿No tienes Cabina Send?* en las opciones de *Emitir DAW*. Hasta el 3-12-2026 se abría solo la primera vez que se entraba en la web, también a los invitados.
- Medidores de pico L/R (−60 a 0 dBFS) del DAW propio (dentro del botón) y de cada DAW entrante.
- **Rendimiento** (3-12-2026): los medidores solo se dibujan mientras hay alguno y la ventana se ve (en la app, que nunca se frena en segundo plano, `main.js` avisa a la página cuando se minimiza u oculta: `ventana:visible`, `CABINA_APP.onVisibility`); su caída va por tiempo (igual a 60 que a 120 Hz) y solo se toca el estilo cuando el nivel cambia de verdad. Las etiquetas y botones sobre los vídeos y la pantalla compartida ya no llevan desenfoque de cristal (`backdrop-filter`), que obligaba a recomponer el vídeo en cada fotograma. Grabar va por trozos (abajo).
- Por cada DAW entrante: volumen, silenciar y, al pasar el ratón, kbps reales, estéreo/mono y paquetes perdidos.
- **Grabar**: graba lo que llega en WAV estéreo de 24 bits a 48 kHz y lo descarga. Desde el 3-12-2026 lo pasa a 24 bit el propio `AudioWorklet` (`cabina-cap`) y la página lo junta en trozos (`Blob` cada 500 bloques) en vez de guardar miles de bloques sueltos; se para sola a los 2 GB (casi dos horas; un WAV no admite más de 4 GB) y lo avisa.
- **A mi DAW**: envía ese audio a un plugin Cabina Retorno.
- Chat con hora, útil para notas tipo "1:42 baja la voz 1 dB".
- **Filtro de perrito** (*Perrito*, en las opciones de la cámara):
  - Orejas, nariz y lengua (al abrir la boca) que siguen cada cara. El dibujo es propio, no el de Snapchat, que tiene derechos.
  - Detecta las caras con MediaPipe Face Landmarker (`@mediapipe/tasks-vision@0.10.21` desde jsDelivr, modelo de Google Storage, 3,7 MB, se descarga al activarlo).
  - Se envía el vídeo ya con el filtro (canvas → `captureStream`), así que los demás lo ven igual. El espejo lo sigue poniendo cada pantalla.
  - En Chrome y Edge lee los fotogramas con `MediaStreamTrackProcessor`, que sigue funcionando con la pestaña en segundo plano; en Safari, con `requestVideoFrameCallback`.
  - Detecta en uno de cada dos fotogramas. Se recuerda en `cabina-prefs` y se vuelve a montar al cambiar de cámara.
- **Easter egg**: al pulsar la bola azul (arriba a la izquierda, también en la pantalla de entrada) suena un *hitmarker* y la bola rebota.
  - Sonido: "Hitmarker Sound Effect", de aruscio28 en Freesound ([freesound.org/s/322640](https://freesound.org/people/aruscio28/sounds/322640/)), **CC0** (dominio público): `web/hitmarker.mp3`.
  - Se carga con la ruta completa (`window.CABINA_WEB`) para que también suene en la Cabina servida por el plugin.
  - Solo suena para quien la pulsa.
  - Antes era un "uhh!" sintetizado al estilo del de Roblox; el original no se podía usar por derechos.
- **Archivos por el chat** (clip o arrastrando sobre el chat): van directos de ordenador a ordenador, sin servidor y **sin coste**. Límite de **100 MB por archivo** (hasta el 10-11-2026, 1 GB), porque quien recibe lo guarda en memoria hasta descargarlo.
  - Cada archivo sale como una **tarjeta**, como en Muse o Discord: recuadro con borde azul, la extensión (WAV, FLP...), el nombre, el tamaño y el estado, con una barra de progreso abajo. Cuando está entero, se pulsa la tarjeta para descargarlo (quien lo envía, desde el principio). Los **audios** llevan un reproductor para escucharlos ahí mismo y las **imágenes** se ven en pequeño. Si falla, el borde se pone rojo.
  - El tipo de archivo que dice el emisor solo se usa si tiene forma de tipo MIME; si no, se guarda como binario.
  - **Lo recibido no se abre solo** (3-12-2026): las imágenes llegan en su tarjeta con *Ver la imagen* y solo se dibujan al pulsarlo; los audios no se leen hasta darle a reproducir (`preload='none'`). Así un archivo preparado para aprovechar un fallo del navegador al leer imágenes o audio no hace nada por el mero hecho de llegar. Cada persona puede mandarte como mucho 2 GB por sesión (`FILES_PER_PEER`; lo que falla no cuenta).
  - Se ve el progreso; el que envía ve "Enviado a N personas". Solo llega a quienes estén en la sala en ese momento. Quien recibe cierra la conexión al tenerlo entero, y así sabe el emisor que llegó. El emisor no llena la memoria más rápido de lo que sube (espera si hay más de 2 MB pendientes; antes, 8 MB). **El porcentaje del emisor es lo que ya ha salido** (lo puesto en la cola menos lo que aún espera en ella, cada 250 ms); hasta el 10-11-2026 contaba lo puesto en la cola y un archivo pequeño saltaba al 99 % y se quedaba ahí hasta terminar. Probado con 30 MB en local: el emisor sube 0 → 8 → 12 → 20 → 57 % → enviado, y el receptor 0 → … → 82 % → listo. Probado: 12 MB llegan idénticos en 3 s en local. Por internet, la velocidad es la de la subida de quien envía; si la conexión va por el servidor de relevo (TURN), puede ser bastante más lenta.
- **Tarjeta de cada participante**:
  - **Estado de la conexión** junto al nombre: punto verde con la latencia de ida y vuelta (ámbar si pasa de 250 ms), ámbar mientras conecta, reconecta o lleva más de 6 s sin dar señales, y rojo sin conexión. Al pasar el ratón dice si la conexión es directa o por el servidor de relevo. Es la conexión **con cada persona**, así que si estás solo no hay ninguno. Tu propia tarjeta lleva otro punto: verde si estás conectado al servidor que reúne la sala, ámbar si está reconectando.
  - **Brillo azul en el borde** mientras habla (voz por encima de −50 dBFS, con 350 ms de margen). También en tu propia tarjeta; con el micro silenciado no se enciende.
  - **Volumen de su voz** (deslizador arriba a la derecha, aparece al pasar el ratón): es tu mezcla, solo cambia lo que oyes tú. Se recuerda por nombre (`localStorage`, clave `cabina-vols`).
- **Espejo**: por defecto te ves en espejo, como en FaceTime, **y los demás también te ven así**, para que todos te vean igual que tú. El vídeo que se envía no se toca: quien emite dice en el `hello` (y con el mensaje `mirror`) si va en espejo, y cada uno lo gira en su pantalla. Botón *Espejo* en tu tarjeta para quitarlo (por ejemplo, para enseñar algo con texto). Se recuerda en `cabina-prefs`.
- **Reducción de ruido del micro** (selector *Ruido* arriba):
  - *Normal*: la del navegador.
  - *Fuerte*: RNNoise, una red neuronal que quita teclado, ventiladores o ruido de calle. El micro pasa por un `AudioWorklet` y se envía ya limpio. Necesita la página a 48 kHz, así que en Safari aparece desactivada.
  - *Sin filtro*.
  
  Se recuerda en `cabina-prefs`.
- **Emisión automática con el plugin**:
  - Al pulsar *Emitir DAW*, si Cabina Send no está abierto, la web lo espera (botón *Cancelar*) y empieza sola en cuanto aparece.
  - Si el plugin se cierra mientras se emite (al cerrar y abrir el proyecto, por ejemplo), la emisión sigue sola cuando vuelve. La pista que reciben los demás es la misma, así que la llamada no se corta.
  - Esa pausa no cuenta como corte y no hace crecer el colchón (mensaje `idle` al `AudioWorklet`).
  - Igual en Safari, siempre que Cabina se haya abierto desde el plugin (§6).
- **Audio del sistema como entrada del DAW** (18-12-2026): en *DAW* (al entrar y en las opciones de *Emitir DAW*), junto a *Cabina Send (plugin)*, sale *Audio del sistema*: emite lo que suena en el ordenador sin compartir la pantalla. Antes solo estaba en el aviso de pantalla compartida.
  - Dónde: la app de Mac (con su ayudante, macOS 14.2 o posterior, sin preguntar nada más), la app de Windows (sin elegir nada, §5) y Chrome o Edge de escritorio (al pulsar *Emitir DAW* piden elegir una pantalla, o una pestaña, y marcar su audio; la imagen se descarta al momento y no sale de la página). En Safari, Firefox y los móviles no sale.
  - Se abre al pulsar *Emitir DAW*, no en la prueba de antes de entrar (en el navegador pediría elegir pantalla), y el botón dice *Esperando…* mientras (pulsar cancela). Junto al DAW: "Audio del sistema · 2 ch · 48 kHz". Si se deja de compartir desde la barra del navegador, se para la emisión.
  - Hay un solo audio del sistema: si la pantalla compartida lo llevaba, pasa a *Emitir DAW* (con aviso) y, mientras, la casilla del aviso de compartir está apagada y explicada, porque se oiría dos veces. Si se cancela al elegir, la pantalla lo conserva. En la app de Mac, que tiene un solo ayudante, se le quita a la pantalla antes de abrirlo.
  - Cambiar la calidad ya no vuelve a abrir la entrada (`requality`): se rehace el envío con la misma (antes se empezaba de cero, y con el audio del sistema en el navegador eso era volver a elegir pantalla).
  - Donde no consta que quede fuera lo que suena en Cabina (la app de Windows, navegadores sin `restrictOwnAudio`), lo dice junto al DAW ("con lo que suena en Cabina") y avisa de silenciar a los demás mientras, o se oirán a sí mismos.
- **Permiso de Chrome para hablar con los plugins** (18-12-2026, ventana `#lna`): ver §6, *Chrome y Edge: permiso «Aplicaciones en el dispositivo»*.
- **Enlaces de sala en la app** (18-12-2026, `cabina://`; la parte de la app, en §5): un enlace https no puede abrir la app (haría falta la cuenta de desarrollador de Apple), así que la web hace de puente.
  - Con el enlace de una sala, antes de entrar, la ventana *App de escritorio* lleva *¿Ya la tienes? Abrir esta sala en la app*. Abre `cabina://sala?sala=…` (con `privada=1` y `#k=…` si tiene contraseña: lo mismo que el enlace de *Invitar*), el navegador pregunta si puede abrir Cabina y sale *Abriendo la sala en la app* (`#toApp`), con *Seguir en el navegador*.
  - Si la página pierde el foco en los 20 s siguientes (por el aviso del navegador o por la app), se apunta que este navegador tiene la app (`prefs.appLinks`) y, desde entonces, los enlaces de sala se pasan solos a la app al abrirlos, salvo que en esa pestaña se haya elegido seguir en el navegador (`sessionStorage`) o con `entrar` (el paso desde el plugin en Safari). *No abrir más los enlaces de sala en la app* lo quita.
  - No se ofrece en la app, en móviles ni en la copia servida por el plugin.
  - En la app, el enlace llega por `CABINA_APP.onRoomLink`, que vuelve a comprobarlo (mismo origen y ruta, `slug`, `keyOf`). En la portada se pone esa sala, sin entrar. En la misma sala: "Ya estás en esa sala.". En otra: *¿Cambiar de sala?* (`#goRoom`), con *Quedarme aquí* o *Salir e ir* (sale como con *Salir* y deja la nueva en la portada; hay que pulsar *Entrar*).
- **Compartir pantalla** (botón *Pantalla*): el navegador deja elegir una ventana (el DAW) o la pantalla entera. Los demás la ven en grande encima de las cámaras, que pasan a tamaño pequeño y **centradas** debajo, con botón de pantalla completa (ver §4, *Pantalla compartida en grande*). Va sin audio, porque el sonido ya va por el DAW. Quien entra a mitad también la recibe. Si comparten varios a la vez, se ve la última. Al parar, se manda `screen-stop` con un número de generación para no cerrar por error una pantalla compartida después.
- **Cabina de voz** (14-12-2026): grabar a alguien que está en su casa, con el iPhone y unos auriculares, desde tu ordenador, como un ingeniero en una cabina. Va dentro de la sala: quien canta solo abre el enlace en Safari (sin app y sin cuota de desarrollador de Apple).
  - **Pedir y aceptar**: *Grabar voz* en la tarjeta de la otra persona (sale al pasar el ratón; en pantallas táctiles, siempre) le manda la petición (`vox-ask`). A ella le sale "Fran quiere grabarte", con lo que va a pasar, y *Aceptar* / *No*. Sin aceptar no pasa nada. Como con el control remoto, tras 3 negativas a la misma persona, o en los 30 s siguientes a cada una, se contesta que no sin preguntar. Quien canta tiene una cabina a la vez; quien graba puede tener varias.
  - **En el dispositivo de quien canta**, mientras dure: el micro va **sin filtros** (sin cancelación de eco, reducción de ruido ni control de ganancia: `S.raw` en `talkAudio()`, y sin RNNoise), que es lo que se graba y lo que oyen los demás; un panel *Cabina de voz* en el lateral (estado, base, autotune, latencia, nivel del micro, *Escucharme*, volumen, *Medir latencia* y *Terminar*), y un aviso fijo (`#voxHud`: arriba en el ordenador, encima de la barra en el móvil) que dice siempre que hay una cabina abierta y, en rojo, cuándo se graba. Al cerrar, el micro vuelve con sus filtros.
  - **Escucha con autotune** (procesador `cabina-voz` del `WORKLET`): con *Escucharme*, su voz vuelve a sus auriculares con la corrección que ajusta quien graba: tonalidad, escala (cromática, mayor, menor natural y armónica, pentatónicas) y velocidad, de *Robot* a *Natural*. El tono sale de YIN con ventana larga (si hay voz y por dónde va) y de una ventana fina de 1,5 periodos pegada al presente; la corrección lee la voz de una línea de retardo a otra velocidad, con saltos de un periodo exacto y fundido corto. Añade de 2 a 5 ms (más cuanto más grave la voz). *Escucharme* y el volumen (escucha y base) solo los toca quien canta.
  - **Base**: *Base…*, en el panel de quien graba, manda un WAV o un MP3 por el canal de archivos (sale en el chat de los dos). En el dispositivo de quien canta solo se lee si viene de quien ha aceptado.
  - **Grabar**: *● Grabar* / *■ Parar* en el panel de quien graba (`vox-rec`). El dispositivo de quien canta arranca la base en un fotograma exacto y graba el micro, **mono a 24 bit**, desde una ida y vuelta después (la latencia que haya medido): así la toma empieza a la vez que la base y cae a tiempo en el DAW si la pones donde empieza la base. Sin medir, la toma va retrasada esa latencia. Mientras se graba no pasa nada por internet: al parar, la toma entera se manda por el canal de archivos y sale en el chat de quien graba (y en el de quien canta) como `toma-N-nombre.wav`, para escucharla o descargarla. Se para sola a los 95 MB (unos 11 minutos a 48 kHz), por debajo del límite de 100 MB por archivo. Si la cabina se cierra mientras se graba, la toma se termina y se queda en el chat de quien canta.
  - **Medir latencia** (panel de quien canta, con un auricular pegado al micro): 8 pitidos cortos (barrido de 0,9 a 5 kHz) y el micro grabándolos; la correlación de cada uno con lo grabado da la ida y vuelta, y solo vale si la mayoría coincide (±1,5 ms). Quien graba ve el resultado en su panel.
  - **Vista de sesión** (15-12-2026, fase 1 del "modo DAW" en el móvil): al girar el móvil en horizontal mientras dura la cabina, quien canta ve la sesión como en un DAW, a pantalla entera (`#ses`): la base y cada toma en su pista (las últimas 20; la toma empieza donde la base, como cae en el DAW), una regla de compases en 4/4 con el tempo que pone quien graba (campo *Tempo* de su tarjeta; sin tempo, en segundos), el cursor y "Compás N · tiempo" mientras se graba, y cómo va cada toma (grabando, enviando, enviada, guardada aquí, no llegó). Arriba, siempre, quién te graba y si se graba (en rojo), como en el aviso fijo. Solo para mirar: grabar, parar y la base siguen en manos de quien graba; aquí solo *Escucharme*, el volumen (los mismos que en el panel), *Terminar* y *Cerrar vista*. Si se cierra, se vuelve a abrir al girar otra vez, o con *Ver la sesión* en el panel (también en el ordenador). En vertical, el panel dice que se gire el móvil. Se dibuja en `canvas` con picos de cada 20 ms: los de la base al llegar y los de la toma con los mismos trozos que van al archivo; no pasa nada nuevo por internet salvo el tempo. La vista abarca la base entera (sin base, crece de 10 en 10 s).
  - **Protocolo** (canal de datos, solo después de la clave): `vox-ask`, `vox-ok`, `vox-no` (`why`: no, ocupado, auto; cualquier otro cuenta como no), `vox-set` (tune, key, scale, speed y bpm: el tempo, 0 o de 40 a 300, solo para la vista de sesión), `vox-rec` (on, take), `vox-st` (lo que ve quien graba: grabando, toma, segundos, envío, base, latencia, si se escucha, micro silenciado, midiendo) y `vox-end`. `vox-set` y `vox-rec` solo valen de quien se ha aceptado, y un `vox-ok` solo si se ha pedido. Todo se comprueba (tipos y rangos) y lo demás se ignora.
  - Nació de un prototipo suelto del mismo día (una página para medir la ida y vuelta de Safari en el iPhone y escucharse con este autotune) para decidir si la grabación remota podía ir por web.

## 5. Los plugins

Hechos con **JUCE 8** (C++17). Un mismo código fuente genera los dos plugins; la constante `CABINA_RETURN` decide cuál.

### Cabina Send

- Efecto estéreo o mono. **No modifica el audio**: lo deja pasar tal cual.
- En cada bloque copia las muestras a una cola sin bloqueos (`juce::AbstractFifo`, unos 2,7 s), y solo cuando hay alguien conectado.
- Un hilo aparte vacía la cola cada ~5 ms y envía bloques de 1024 frames por WebSocket.
- Escucha solo en `127.0.0.1:47800`. Solo puede haber un Send abierto a la vez.

### Cabina Retorno

- Efecto que **sustituye** el audio de la pista por lo que llega de la web.
- Cada instancia coge el primer puerto libre entre `47801` y `47808`, así que puedes tener hasta 8 retornos, uno por colega.
- Mantiene un **colchón adaptable**, que empieza en 60 ms. Si se vacía, saca silencio, vuelve a llenarlo y entra con un fundido de 5 ms. Si el corte fue breve (menos de 1 s: el navegador o la red se atascaron), el colchón crece un 50 %, hasta 0,5 s. Si la emisión simplemente se paró, no crece. La ventana del plugin muestra el colchón actual. Si se acumula más de 6 veces el colchón, salta hacia delante para no ir con retraso.
- Avisa a la web del nombre de la pista (en los DAW que lo informan, como Reaper) para que aparezca en el selector.

### Servidor WebSocket propio

`WebSocketServer.cpp` es una implementación mínima del estándar RFC 6455, sin librerías externas:

- Handshake con SHA-1 + Base64.
- Un hilo para aceptar conexiones y uno por cliente para leer.
- Soporta mensajes binarios, texto, ping/pong, fragmentación y cierre.
- Límite de 8 MB por mensaje.
- Tras servir la página de carga (§6), cierra con calma en Mac (`shutdown` de escritura y espera a que Safari cierre). Cerrar de golpe podía cortar la página a medias.

### Interfaz

Ventana de 400×190 con estado (esperando / conectado / emitiendo / recibiendo), origen de la conexión, puerto y medidores L/R.

### App de escritorio

Carpeta `app/`. Es Cabina dentro de una app hecha con **Electron 44.12.1** (desde el 15-12-2026; antes 44.12.0 y 44.7.2), empaquetada con electron-builder 26.17.0 y con los fusibles de Electron puestos (§13, *Protecciones*). Creada el 26-10-2026.

- **Carga la web publicada** (`https://1stpleiss.github.io/cabina/`), igual que la página de carga del plugin: los cambios de la web llegan sin reinstalar la app. Para probar con la web local: `CABINA_WEB=http://localhost:8765/ npm start`.
- **Por qué Electron y no Tauri**: Tauri usa el motor del navegador del sistema, que en Mac es el de Safari, justo el que da problemas con los plugins y el audio. Electron lleva Chrome dentro, donde Cabina está probada. La pega es el tamaño: el `.dmg` universal (Intel + Apple Silicon) pesa ~224 MB.
- **Qué gana frente al navegador**:
  - Habla con los plugins en `127.0.0.1` directamente desde la web publicada, también en Mac (el permiso de Chrome para hablar con programas del propio ordenador lo concede la propia app, solo a la web de Cabina: `loopback-network` y sus nombres anteriores, en `PERMISOS`; en el navegador hay que darlo, §6). Probado con un Cabina Send simulado: conecta y un oyente en Chrome recibe el DAW.
  - `backgroundThrottling: false`: con la ventana tapada o minimizada no se ralentiza la página, que era una causa de cortes en el audio.
  - El audio suena sin esperar a un clic (`autoplay-policy`).
- **Permisos** (micro, cámara, salida de audio...): se conceden solos, pero solo a la web de Cabina (`setPermissionRequestHandler`/`setPermissionCheckHandler`). En Mac, el sistema pide permiso de micro y cámara la primera vez (textos en `NSMicrophoneUsageDescription`/`NSCameraUsageDescription`).
- **Compartir pantalla**:
  - **Mac (macOS 15 o posterior)**: selector del propio sistema (`useSystemPicker`, el de FaceTime o Safari, con ScreenCaptureKit). Desde el 28-10-2026. Antes se usaba siempre la ventana propia, que necesita el permiso de *Grabación de pantalla*: hay que darlo a mano en Ajustes, reiniciar la app y, sin firma de Apple, se pierde con cada actualización (macOS identifica la app por su huella). Por eso en la app instalada no se podía compartir; en modo de desarrollo sí, porque hereda los permisos de VS Code.
  - **Windows y Macs anteriores**: ventana propia para elegir ventana o pantalla, con miniaturas (`picker.html`, `desktopCapturer`).
  - Cancelar llega a la web como `AbortError`, que la web no trata como error.
  - **Aviso flotante** (`compartir.js`, `compartir.html`; rehecho el 10-11-2026): es el mismo aviso rojo de la web, en una ventana propia encima de todo y en todos los escritorios, con la casilla *Audio del sistema*, *Dejar de compartir* y la flecha para esconderlo. Se arrastra por toda la pantalla (zona de arrastre del sistema) y se recuerda dónde (`aviso.json` en los datos de la app; si esa pantalla ya no está, vuelve arriba al centro). Esconderlo: la ventana sale deslizándose por el borde más cercano, se convierte en la pestañita (punto rojo) y entra pegada a ese borde; al pulsarla, al revés. La casilla vuelve a abrir el selector de pantalla, que el navegador solo deja abrir tras un clic en la página: por eso la app se lo pasa a la página con `executeJavaScript(…, true)` (gesto del usuario) como evento `cabina-share-audio`, con código fijo. **Arreglo del 18-12-2026**: para ponerlo también encima de las apps a pantalla completa se pedía `setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })`, y Electron, para conseguirlo, convierte la app entera en una app de fondo (sin icono en el Dock, fuera de Cmd+Tab y sin su menú) y no la devuelve nunca: al cambiar a otra app mientras se compartía no había forma de volver a Cabina, ni después de dejar de compartir, y el aviso parecía haber desaparecido. Ahora, en Mac, es una ventana de tipo panel (`type: 'panel'`, que ya flota sobre las apps a pantalla completa y sale en todos los escritorios) y se pide con `skipTransformProcessType: true`, que deja la app como está (`flotante` y `TODOS` en `compartir.js`; el aviso del control remoto usa lo mismo). La casilla *Audio del sistema* se apaga mientras el audio del sistema va por *Emitir DAW* (`lock`).
  - **Audio del sistema en Mac** (10-11-2026, `audio.js`, `helper/audio.swift`): el selector del sistema no da audio en Electron, así que lo captura un ayudante propio con un *process tap* de Core Audio (macOS 14.2 o posterior), que deja fuera los procesos de Cabina (por PID, los que da `app.getAppMetrics()`, y por identificador `com.cabina.app`): los demás oyen lo que suena en el ordenador, pero no a sí mismos ni sus voces. El ayudante escribe float32 estéreo por su salida; `audio.js` se lo pasa a la página por un `MessagePort` (no sale del ordenador por esta vía), la página lo convierte en pista con un AudioWorklet y lo añade a la pantalla compartida. Solo se lanza al compartir con *Audio del sistema* y se cierra al dejar de compartir, al recargar o al cerrar. La primera vez macOS pide permiso para grabar el audio del ordenador (`NSAudioCaptureUsageDescription`); sin firma de Apple puede volver a pedirlo tras actualizar. Se compila en `app.yml` (universal) y va en `Resources/cabina-audio`.
  - **Audio del sistema para *Emitir DAW* en Windows** (18-12-2026): la página avisa antes (`CABINA_APP.systemAudio.loopback`, que solo existe en Windows; `sysaudio:loopback`) y la siguiente petición de compartir, si llega en 5 s y viene de la ventana de Cabina, no abre la ventana de elegir: la app da el audio de todo el ordenador (`audio: 'loopback'`) y, como imagen, la de la propia página (Electron exige una), que la web tira al momento. Compartir pantalla sigue igual. Con apps anteriores sale la ventana de elegir y hay que elegir una pantalla entera. No se ha comprobado si deja fuera lo que suena en Cabina (la web pide `restrictOwnAudio`, que Electron convierte en un loopback sin Cabina); por si acaso, la web avisa de que también se envía. **Sin probar en un Windows real.**
- **Permisos de micro y cámara en la app instalada**: macOS los pide a Cabina (no al navegador). Sin firma de Apple, puede volver a pedirlos tras cada actualización.
- **Control remoto** (28-10-2026, `control.js`, `control.html`, `helper/`): ver más abajo, *Control remoto*.
- **Enlaces externos** (descargas, créditos) se abren en el navegador; la app no navega fuera de Cabina.
- **Sin internet**: página propia con *Reintentar* (`offline.html`).
- Una sola instancia; menú con *Volver a cargar* (Cmd/Ctrl+R), herramientas de desarrollo, zoom y pantalla completa.
- La web sabe que está en la app por `window.CABINA_APP` (lo pone `preload.js`): entonces no ofrece descargarla. Como no hay barra de direcciones, en el campo *Sala* se puede **pegar el enlace entero** de una sala (`roomOf`); esto vale también en la web.
- **Enlaces `cabina://`** (18-12-2026; la parte de la web, en §4, *Enlaces de sala en la app*): la app abre los enlaces `cabina://sala?sala=…[&privada=1][#k=…]`.
  - **Registro**: en Mac, el `Info.plist` (`protocols` en `package.json`), y llegan con `open-url`, también si abren la app. En Windows los registra la propia app al arrancar (`setAsDefaultProtocolClient`, solo la instalada: en desarrollo no se toca el sistema) y llegan en la línea de órdenes, al abrirla o, con la app abierta, a la que ya está (`second-instance`).
  - **Qué se acepta** (`salaDe`): solo ese formato, y se convierte en la dirección de la web con lo mismo que el enlace de *Invitar*: la sala (de 1 a 40 caracteres `a-z0-9-`, sin guion al principio), `privada=1` y la llave (`#k=`, de 16 a 64 caracteres `A-Za-z0-9_-`, solo si es privada). Lo demás se tira (`entrar`, el nombre, el DAW...): un enlace nunca hace entrar solo.
  - **Qué hace**: trae la ventana delante y, si la página ya sabe recibirlos (`CABINA_APP.onRoomLink`, que lo avisa con `sala:lista`), se lo pasa (`sala:abrir`) y decide ella; si no (cargando, sin conexión o una web anterior), carga esa dirección. Si llega antes de que haya ventana, la ventana se abre con ella.
- **Firma**: ad-hoc (`identity: "-"`, `hardenedRuntime: false`). Sin ella, el `.dmg` descargado diría que la app "está dañada" y no se podría abrir. Con ella, macOS pide *Abrir igualmente* (como los plugins), y Windows *Más información → Ejecutar de todas formas*.
- **Sin barra de título** (27-10-2026): `titleBarStyle: 'hidden'`. Los botones de la ventana quedan dentro de la cabecera de la sala: en Mac el semáforo a la izquierda (`trafficLightPosition` 16,16: así su centro queda a la altura de la luz azul y del nombre de la sala. Medido en píxeles en una captura (columna central de cada círculo): con 17 quedaba 1 pt bajo y con 18, 2 pt); en Windows, `titleBarOverlay` a la derecha (46 px de alto, colores de Cabina). La web pone en `<html>` las clases `app` y `app-darwin`/`app-win32` (desde `window.CABINA_APP.platform`) y con ellas: la cabecera se arrastra (`-webkit-app-region: drag`, salvo los botones y selectores), deja 96 px a la izquierda en Mac (con menos, la luz azul parece un cuarto botón) o 150 px a la derecha en Windows, y en la pantalla de entrada se arrastra desde el fondo. En pantalla completa de Mac no hay semáforo: `main.js` avisa a `preload.js`, que pone `app-full` y la web quita el hueco. `offline.html` también se arrastra. En Windows, al no haber barra de menú, *Buscar actualizaciones* solo está en Mac (la comprobación automática vale para los dos).
- **Actualizaciones** (27-10-2026, `updater.js`; desde el 29-10-2026 solo firmadas, ver §13 *Firma propia*): la web se actualiza sola al abrir la app; esto es para la "carcasa". Nada más abrirse (desde el 10-11-2026; antes, a los 10 s) y cada 6 horas mira la release `app`; si hay versión nueva la descarga en segundo plano y pregunta *Reiniciar ahora* o *Al cerrar Cabina*. También desde el menú *Cabina → Buscar actualizaciones…* (Mac).
  - **Windows**: `electron-updater` 6.8.10 con proveedor `generic` apuntando a la release `app` (lee `latest.yml`) e instala el NSIS en silencio. Sin firma funciona (no hay `publisherName` que comprobar).
  - **Mac**: a mano, porque el actualizador de Electron en Mac (Squirrel) exige firma de Apple. Lee `latest-mac.yml`, descarga `Cabina-App-Mac.zip`, comprueba su sha512, lo descomprime con `ditto` en la carpeta temporal y, al cerrar, un script espera a que termine el proceso, aparta `Cabina.app`, pone la nueva (si falla, deja la vieja), le quita la cuarentena y, si se eligió reiniciar, la abre. Como la descarga la hace la propia app, macOS no le pone cuarentena y no vuelve a pedir *Abrir igualmente*. Solo se actualiza si la app está en una carpeta donde se puede escribir (Aplicaciones): abierta desde el `.dmg` o desde Descargas sin mover (App Translocation) no, y *Buscar actualizaciones* lo explica.
  - **Versiones**: cada compilación de GitHub es la `0.1.<número de ejecución del workflow>` (`-c.extraMetadata.version`); `package.json` se queda en 0.1.0 para lo local.
  - Con firma ad-hoc, macOS puede volver a pedir permiso de micro y cámara tras actualizar (identifica la app por su huella, que cambia en cada versión). Se arregla firmando con Apple.
  - Para probar: `CABINA_FEED=http://127.0.0.1:<puerto>/` apunta a otra carpeta con `latest-mac.yml` y el `.zip`. Probado el 27-10-2026: una 0.1.1 instalada encontró la 0.1.2 en un servidor local, la descargó, avisó, y al pulsar *Reiniciar ahora* se cambió y se abrió la 0.1.2 con la firma válida.
  - La primera versión publicada (26-10-2026) no traía esto: quien la tenga instalada debe descargarla una vez más.
- **Instalador de Mac** (28-10-2026): el `.dmg` abre una ventana de 600 × 400 con fondo oscuro de Cabina, la app a la izquierda, un acceso a Aplicaciones a la derecha y una flecha entre los dos, con "Arrastra Cabina a Aplicaciones y ábrela desde allí: así se actualiza sola" y qué hacer si macOS no la deja abrir la primera vez. Fondo en `app/build/background.tiff` (normal y retina), generado con `app/build/fondo-instalador.py <Inter.ttf>` y `tiffutil -cathidpicheck background.png background@2x.png -out background.tiff`. Los nombres bajo los iconos los pinta el Finder: en modo claro salen oscuros y apenas se ven sobre el fondo, pero los iconos se reconocen solos. En Windows el `.exe` ya es un instalador (NSIS, un clic).
- **Descarga en la web** (28-10-2026; rehecha el 3-12-2026): en la portada, debajo de la entrada, una tarjeta "Cabina para escritorio" con el icono, una línea y *Ver la app*, que abre la ventana de descarga (§4, *Descargas, solo si se piden*). A los invitados (enlace con `?sala=`) solo se les ofrece un enlace discreto. No sale dentro de la app ni en móviles. El aviso de los plugins sigue ofreciendo la app también. Hasta el 3-12-2026 la tarjeta llevaba los botones de descarga directa. Dentro de una sala, en el navegador del ordenador, *Instalar la app* en la cabecera (18-12-2026), a la vista desde el principio.
- **Compilación**: `.github/workflows/app.yml`, con cada cambio en `app/`. Publica en la release **`app`** `Cabina-App-Mac.dmg` y `Cabina-App-Windows.exe` (la web los enlaza en el aviso de los plugins) y, para las actualizaciones, `Cabina-App-Mac.zip`, `latest-mac.yml`, `latest.yml` y los `.blockmap`. En local: `cd app && npm install && npx electron-builder --mac`. Para ver los fusibles de una compilación: `npx @electron/fuses read --app dist/mac-universal/Cabina.app` (o el `.exe`).
- **Ojo en VS Code**: el terminal de VS Code define `ELECTRON_RUN_AS_NODE=1`, y con eso Electron arranca como Node y falla (`app` sin definir). Lanzarlo con `env -u ELECTRON_RUN_AS_NODE npm start`. (La app instalada ignora esa variable desde el 3-12-2026: fusible `runAsNode` apagado.) Con npm 11.16, `npm install` ya no ejecuta solo el script que descarga Electron: si falta `node_modules/electron/dist`, `node node_modules/electron/install.js` una vez (para compilar no hace falta: electron-builder descarga el suyo).

### Plugins al día desde la app (29-10-2026)

La app instala y mantiene al día Cabina Send y Cabina Retorno (`app/plugins.js`).
- **De dónde**: cada compilación de los plugins (`compilar.yml`) es una versión (`0.1.<número de ejecución>`, también en el `.pkg` y en el instalador de Windows) y publica en la release `plugins` un `plugins.yml` con la versión y la huella sha512 de `Cabina-Mac.zip` y `Cabina-Windows.exe`, y una copia fija en `plugins-vX.Y.Z`. **Quien publica lo firma en su Mac**: `node herramientas/firmar.mjs plugins` (comprueba las huellas de lo publicado y sube `plugins.yml.sig`). Sin firma válida o con una huella que no cuadra, la app no instala nada.
- **Cuándo**: al abrirse (a los 20 s) y cada 6 horas, **solo si ya hay plugins instalados** (a quien solo escucha no se le instala nada). La versión instalada por la app se apunta en `plugins.json` (carpeta de datos de la app); si hay plugins pero no ese archivo (instalados con el `.pkg` o el `.exe`), se consideran antiguos y se actualizan. Instalarlos la primera vez o forzar la comprobación: menú *Cabina → Instalar o actualizar los plugins…* (Mac) o, dentro de la web en la app, *Ajustes → Instalar o actualizar los plugins* y el aviso de los plugins (`window.CABINA_APP.plugins`).
- **Mac**: en la carpeta del usuario (`~/Library/Audio/Plug-Ins/VST3` y `Components`), sin contraseña: se aparta el viejo, se pone el nuevo y, si falla, vuelve el viejo; luego se reinicia la caché de Audio Units. Si hay copias del `.pkg` en la del sistema (`/Library/Audio/Plug-Ins`), primero se pregunta y se quitan con la contraseña de administrador (una vez; también `pkgutil --forget com.cabina.plugins`): si no, el DAW vería los plugins repetidos. Si se dice que no, no se vuelve a preguntar en 7 días. Al acabar, una notificación: hay que volver a abrir el DAW o escanear los plugins.
- **Windows**: pregunta (cierra el DAW y pulsa *Instalar*), descarga el instalador, comprueba su huella y lo ejecuta en silencio como administrador (Windows pide permiso; sin cerrar programas por su cuenta). Si falla (DAW abierto, permiso denegado), lo dice. Si se pospone, vuelve a preguntar al día siguiente.
- **Probado el 29-10-2026** (Mac, en desarrollo, con carpetas y un servidor de prueba: `CABINA_PLUGINS_FEED`, `CABINA_PLUGINS_USER` y `CABINA_PLUGINS_SYS`, que solo valen en desarrollo): con un `plugins.yml` firmado, sustituye un plugin viejo e instala los cuatro (VST3 y AU) y apunta la versión; con el paquete alterado, no toca nada. La orden que quita las copias del sistema, probada sin administrador sobre carpetas de prueba. **Sin probar**: con la contraseña de verdad y en Windows.

### Control remoto

Otro participante mueve tu ratón y escribe en tu ordenador mientras compartes la **pantalla entera** desde la **app de escritorio**. Quien controla puede estar en la web o en la app. Para hacer beats juntos en un solo ordenador. Creado el 28-10-2026.

- **Cómo se usa**: quien mira la pantalla compartida pulsa *Pedir control* (encima de la pantalla, junto a *Pantalla completa*). A quien comparte, la app le pregunta "Fran quiere controlar tu ordenador" (*Permitir* / *Denegar*; el Dock rebota en Mac o parpadea la ventana en Windows). Si permite, quien mira pulsa en la pantalla compartida y desde ahí su ratón, la rueda y el teclado van a ese ordenador. *Dejar el control* lo suelta.
- **Seguridad**:
  - Lo decide siempre quien comparte, cada vez. Mientras dura hay un **aviso flotante** encima de todo y en todos los escritorios: "Fran controla tu ordenador · *Quitar control*" (un solo clic basta aunque Cabina no esté delante: `acceptFirstMouse`).
  - Se corta al quitarlo, al dejar de compartir, al salir de la sala o si se va quien controla. Solo una persona a la vez.
  - Solo se obedece a quien recibió el permiso, y solo por la conexión con clave de la sala. La app solo acepta órdenes de la página de Cabina y comprueba cada valor (posiciones de 0 a 1, teclas de una lista fija).
  - El programa que mueve el ratón solo está abierto mientras dura el control.
- **Mensajes entre las webs** (`onCtl` en `web/index.html`): `ctl-cap` (quien comparte anuncia si se le puede controlar: app y pantalla entera, `displaySurface === 'monitor'`), `ctl-req`, `ctl-ok` / `ctl-no` (con el motivo: `no`, `permiso`, `ocupado`, `pantalla`, `falta`, `sistema`; cualquier otro cuenta como `no`), `ctl` (cada acción) y `ctl-end`.
- **Lo que manda quien controla**: posición de 0 a 1 dentro de la imagen (el vídeo se ve ajustado, con bandas), como mucho unas 60 veces por segundo; botón (izquierdo, central, derecho); rueda en píxeles; teclas por su posición física (`KeyboardEvent.code`) y los modificadores. El teclado va a la pantalla compartida al pulsar en ella (se le da el foco); al perderlo se sueltan las teclas pulsadas.
- **La app** (`control.js`): traduce la posición a la pantalla compartida (en Windows, la elegida en la ventana propia; en Mac, la del selector del sistema, reconocida por el tamaño de la imagen) y la tecla al código de cada sistema (tablas `MAC` y `WIN`), y se lo pasa al ayudante en JSON, una orden por línea.
- **Ayudantes**: `helper/mac.swift` (CGEvent; doble y triple clic por tiempo y distancia; las modificadoras como `flagsChanged`) y `helper/win.cs` (SetCursorPos, mouse_event, keybd_event; consciente del DPI, posiciones en píxeles físicos con `dipToScreenPoint`). Los compila GitHub (`app.yml`): el de Mac universal (arm64 desde macOS 11, Intel desde macOS 13, porque en Intel con un mínimo anterior faltan librerías de Swift al enlazar) y firmado ad-hoc; el de Windows con el `csc.exe` que trae Windows. Van en `Contents/Resources` (Mac) o `resources` (Windows). En local: `swiftc` como en `app.yml`, a `app/helper/build/` (ignorado por git).
- **Permiso de Accesibilidad (Mac)**: hace falta para mover el ratón y escribir. Si no está, la app lo explica, abre Ajustes con Cabina ya en la lista y responde `permiso` (a quien pide le sale que lo vuelva a pedir después). **Sin firma de Apple hay que volver a darlo tras cada actualización.**
- **Probado el 28-10-2026** (app en modo de desarrollo compartiendo, Chrome controlando): el aviso de permiso espera respuesta; *Denegar* avisa a quien pidió; con *Permitir*, un movimiento al 75 % × 60 % puso el ratón en 1134 × 589 en una pantalla de 1512 × 982 puntos; un clic en *Quitar control* lo corta en los dos lados y cierra el ayudante; dejar de compartir también. El paquete de Mac lleva el ayudante y la firma se verifica. **Sin probar**: el ayudante de Windows (lo compila GitHub) y teclas y clics reales sobre otra app (para no tocar nada del ordenador de pruebas).

## 6. Protocolo entre la web y los plugins

Conexión: `ws://127.0.0.1:<puerto>`.

1. Al conectar, el plugin envía un **hello** en JSON:

   ```json
   { "type": "hello", "role": "send", "sr": 48000, "ch": 2, "port": 47800, "name": "Master" }
   ```

   Lo reenvía si cambia el sample rate o el nombre de la pista.

2. Después, **mensajes binarios**: `float32` little-endian, estéreo intercalado (`L R L R …`).
   - **Send → web**: al sample rate del DAW. La web remuestrea a 48 kHz.
   - **web → Retorno**: la web ya lo manda remuestreado al sample rate del DAW.

**Chrome y Edge: permiso «Aplicaciones en el dispositivo»** (18-12-2026). Chrome y Edge piden permiso antes de que una web hable con programas del propio ordenador, como los plugins en `127.0.0.1` (Local Network Access; para los WebSocket, desde Chrome 147). El aviso dice que la página quiere *acceder a otras aplicaciones y servicios de este dispositivo* (*Bloquear* / *Permitir*) y, en la configuración del sitio, el permiso se llama *Aplicaciones en el dispositivo* (`loopback-network`; *Red local* es otro). Probado en Chrome 159 en Mac:

- El aviso sale al intentar conectar, aunque el plugin no esté abierto (la conexión falla al momento, pero el aviso queda). Con el plugin abierto, la conexión espera hasta que se responde y se abre al permitir.
- Bloqueado (a mano, o por el propio Chrome tras cerrar el aviso varias veces), la conexión falla al instante, igual que con el plugin cerrado. Eso le pasaba a un usuario de Chrome en Windows: Cabina solo decía "Abre Cabina Send" y reintentaba cada 2 s sin conectar nunca (y cada intento podía volver a sacar el aviso).
- Permitirlo en la configuración del sitio no responde a un aviso que ya está a la vista: las conexiones nuevas siguen esperando hasta que se responde a ese aviso o se recarga la página.

Ahora (`lna` en `web/index.html`) la web mira el permiso (`navigator.permissions.query({ name: 'loopback-network' })`) y, sin él, no conecta a ciegas:

- **En la entrada**, la prueba del plugin explica para qué es y lo pide con *Conectar con el plugin* (y luego *Pedirlo otra vez*), nunca sola.
- **En la sala**, *Emitir DAW* y *Buscar* (retornos) lo piden, dicen qué pulsar y esperan la respuesta.
- **Si está bloqueado**, la ventana *Deja a Cabina hablar con los plugins* (`#lna`) explica cómo quitarlo, y la web conecta sola en cuanto se permite, sin recargar.
- Las indicaciones de *Plugin para emitir* llevan una línea con lo que hay que pulsar en el aviso.
- No se pregunta por `local-network-access` (el nombre de antes): en algunas versiones cierra la página. En Chrome 145 y 146, que no lo piden para los WebSocket, el estado sale *preguntar* pero la conexión se abre: cuenta como dado (`lnaOk`).
- No aplica en la app (lo da ella), en la copia servida por el plugin ni en Safari.

**Safari: Cabina servida por el propio plugin.** Safari bloquea `ws://127.0.0.1` desde una web `https` porque lo trata como contenido mixto (Chrome y Edge lo permiten). Sin embargo, una página servida desde `http://127.0.0.1` sí puede conectarse a los plugins, y además cuenta como segura, así que da acceso a micro y cámara. Por eso:

- Los plugins sirven en la raíz, `http://127.0.0.1:<puerto>/`, una página mínima que descarga la web publicada con `fetch` y la pone en su lugar con `document.write`. GitHub Pages responde con `Access-Control-Allow-Origin: *`, así que se puede descargar.
  - La dirección de la web se fija al compilar: `CABINA_WEB_URL`, por defecto `https://1stpleiss.github.io/cabina/`.
  - Los cambios de la web llegan sin recompilar el plugin.
  - La página deja la dirección pública en `window.CABINA_WEB`. La web la usa para *Copiar enlace*, que siempre da el enlace público, y para el icono.
- En Safari, desde la web `https`, al usar el plugin (*Emitir DAW*, buscar retornos o la prueba del plugin antes de entrar), primero **se prueba a conectar directamente** (`localAllowed()`):
  - WebKit quitó el bloqueo de las direcciones locales el 4-9-2026 ([PR 72974](https://github.com/WebKit/WebKit/pull/72974), [bug 171934](https://bugs.webkit.org/show_bug.cgi?id=171934)). No consta en qué versión de Safari llega; Safari 27.0.1 seguramente aún no lo trae.
  - Si ya lo permite, se usa directamente y no se cambia de página.
  - Si no, sale un aviso con el botón **Abrir Cabina desde el plugin**. Lleva, en la misma pestaña, a `http://127.0.0.1:47800/?sala=…&nombre=…&daw=plugin&entrar=1#k=…`: la misma sala (con su clave), con el nombre y el plugin ya elegidos, y **entrando sola en la sala** (`entrar`). La primera vez, Safari pedirá permiso de micro y cámara para esa dirección.
- Esa copia solo existe mientras el plugin está abierto. Su `localStorage` es aparte (otro origen), así que las preferencias no se comparten con la web publicada.
- Si solo hay un Cabina Retorno abierto, la dirección es `http://127.0.0.1:47801/`.

> Hasta el 23-10-2026 se usaba una **ventanita puente**: el plugin servía `/puente`, la web la abría en un popup y le pasaba los mensajes con `postMessage`. Daba problemas:
> - Se abría sola al entrar con el plugin elegido.
> - Si el plugin no estaba escuchando, Safari mostraba *"no ha podido conectarse al servidor"*.
> - Abrir la ventana gastaba el clic que Safari necesita para arrancar el audio.
>
> Se quitó.

Detalles del servidor de los plugins:

- **Safari prueba antes `https://`** al abrir `http://127.0.0.1:<puerto>`. Hasta el 21-10-2026, el plugin se quedaba esperando sin responder a esa conexión TLS. Ahora cierra al instante cualquier conexión cuyo primer byte no sea una letra mayúscula (el inicio de `GET`), y Safari vuelve a `http`. También cierra las conexiones que no envían nada en 5 s.
- **Si el puerto deja de aceptar conexiones** (20 fallos seguidos de `accept`), el servidor lo cierra y lo vuelve a abrir. Antes se quedaba esperando para siempre, con el plugin cargado pero sin escuchar.
- Al pulsar *Entrar* no se espera más de 1 s a `AudioContext.resume()`: en Safari, sin un clic reciente, no termina nunca. Si el audio sigue parado, arranca con el siguiente clic.

Todo el remuestreo se hace en la web, en un `AudioWorklet`, para que el plugin sea más simple:

- **Interpolación sinc con ventana de Kaiser** (64 puntos, tabla de 512 fases; más puntos y corte más bajo al bajar de sample rate). Respuesta plana hasta 20 kHz; ruido y distorsión por debajo de −73 dB a 44,1, 48 y 96 kHz.
- **Corrección de deriva de reloj** muy lenta (nivel del colchón suavizado con constante de ~2 s, máximo ±500 ppm).
- **Colchón adaptable** en `cabina-in`: empieza en 80 ms con Cabina Send y en 250 ms en modo sin pérdidas, y crece un 50 % con cada corte, hasta 0,5 s. Tras un corte entra con un fundido de 5 ms. Si el plugin repite el `hello` con el mismo sample rate (lo hace al cambiar el nombre de la pista), no se reinicia lo aprendido. La web del emisor muestra junto al plugin el colchón y los cortes.
- El `AudioContext` de la página usa la misma salida que *Escuchar* (`setSinkId`). Si fueran por dispositivos distintos, sus relojes derivarían y saldrían chasquidos.

> **Por qué colchones adaptables (21-10-2026).** El audio del plugin llega a la web por el hilo principal de la página. Mientras se trabaja en el DAW, el navegador está en segundo plano y macOS le da menos prioridad, así que ese hilo se atasca a ratos. Con colchones fijos de 60 ms, en el emisor y en el Retorno, cada atasco de más de 60 ms era un corte, **con cualquier calidad de emisión**. Medido con atascos simulados de 30–90 ms por segundo: antes había 3–6 cortes cada 15 s; ahora, 1 al principio y ninguno después.

> Hasta la v0.1 se usaba interpolación lineal con corrección rápida de ±0,3 %. Como la posición de lectura nunca caía exactamente en una muestra, la interpolación actuaba como un filtro de agudos que cambiaba sin parar: los agudos oscilaban hasta 6 dB y sonaba "desfasado", como un phaser. Pasaba con cualquier sample rate, también a 48 kHz.

## 7. Calidad de audio y latencia

| Tramo | Formato | Notas |
|---|---|---|
| DAW → plugin → web | float32 sin pérdidas | localhost, ~3 MB/s |
| Web → web (internet), modo Opus | **Opus estéreo 510 kbps** | el máximo que permite WebRTC; transparente para escuchas de mezcla |
| Web → web (internet), modo sin pérdidas | **PCM 16 bit (1,5 Mbps) o 24 bit (2,3 Mbps)** por oyente | canal de datos fiable; colchón de 250 ms en el receptor |
| Web → Retorno | float32 sin pérdidas | localhost |

**Latencia orientativa** de extremo a extremo (DAW de A → oídos de B): 300–500 ms según la red con Opus (el búfer de WebRTC del DAW entrante se pide de 300 ms para que estire y encoja menos el audio); algo menos en modo sin pérdidas. Los colchones adaptables pueden sumar hasta ~0,4 s más si el ordenador va justo.

**Modo sin pérdidas**: un `AudioWorklet` (`cabina-cap`) corta el DAW en bloques de 20 ms y los pasa a entero (16 bit con dither TPDF, o 24 bit). Se envían por una conexión de datos de PeerJS (`serialization: 'raw'`, fiable y ordenada). El receptor los vuelve a float y los mete en el mismo `cabina-in` que usa el plugin, con un colchón de 250 ms. Si la subida no da abasto, se descartan bloques en lugar de acumular retraso y sale un aviso. En malla, la subida se multiplica por el número de oyentes: con 3 oyentes a 24 bit, unos 7 Mbps. Sirve para revisar mezclas y tomas, no para tocar a la vez.

Para valorar una mezcla con criterio, pide al otro un bounce WAV. Cabina es para trabajar en directo, no para la escucha final.

## 8. Puesta en marcha

### 8.1 Publicar la web (gratis, una vez)

Opción rápida con **Netlify Drop**:

1. Ve a `app.netlify.com/drop`.
2. Arrastra la carpeta `web/`.
3. Te da una URL `https://…netlify.app`. Esa es la de todos.

Alternativa: **GitHub Pages**. Sube el repositorio y en *Settings → Pages → Source* elige **GitHub Actions**. El workflow `.github/workflows/web.yml` publica la carpeta `web/` en `https://<usuario>.github.io/<repositorio>/` cada vez que cambia.

> La web **tiene que ir por https**; si no, el navegador no da acceso a micro y cámara.

Para probar en local desde VS Code: extensión *Live Server* → clic derecho en `web/index.html` → *Open with Live Server*. `localhost` cuenta como seguro.

### 8.2 Cada colega

- **Solo escuchar**: abrir el enlace en Chrome o Edge. Nada más.
- **Emitir su DAW**, elige una de dos:
  - **Plugin Cabina Send** en el máster (recomendado).
  - **Cable virtual**:
    - **Mac**: instalar BlackHole 2ch. En *Configuración de Audio MIDI*, crear un *Dispositivo de salida múltiple* con la interfaz + BlackHole y ponerlo como salida del DAW.
    - **Windows**: instalar VB-Cable y sacar el DAW por *CABLE Input*. Para oírse: *Sonido → Grabación → CABLE Output → Propiedades → Escuchar* hacia la interfaz.
- **Grabar en el DAW lo que llega**: plugin **Cabina Retorno** en una pista.

### 8.3 Instalar los plugins

Lo más fácil: los **instaladores** de la release `plugins` del repositorio. La web los enlaza en su aviso inicial y en el botón *Plugins*.

- **Mac**: `Cabina-Mac.pkg` instala VST3 y AU en `/Library/Audio/Plug-Ins/`. Mientras no esté firmado con una cuenta de desarrollador de Apple, macOS pedirá ir a *Ajustes del Sistema → Privacidad y seguridad → Abrir igualmente* con cada versión nueva (§10.1 para firmarlo). Al instalar con `.pkg` no hace falta quitar la cuarentena.
- **Windows**: `Cabina-Windows.exe` instala los VST3 en `C:\Program Files\Common Files\VST3\`. Sin firmar: *Más información → Ejecutar de todas formas*.
- También hay `.zip` con los plugins sueltos para instalarlos a mano:

| Sistema | Formato | Carpeta |
|---|---|---|
| Mac | VST3 | `~/Library/Audio/Plug-Ins/VST3/` |
| Mac | AU | `~/Library/Audio/Plug-Ins/Components/` |
| Windows | VST3 | `C:\Program Files\Common Files\VST3\` |

En Mac, si instalas a mano desde el `.zip`, quita la cuarentena:

```bash
xattr -dr com.apple.quarantine ~/Library/Audio/Plug-Ins/VST3/Cabina*.vst3 ~/Library/Audio/Plug-Ins/Components/Cabina*.component
```

Después, en Reaper: *Options → Preferences → Plug-ins → VST → Re-scan*.

## 9. Uso en sesión

1. Abre la web, pon nombre y sala → *Activar micro y cámara* → comprueba la vista previa y los niveles → *Entrar*.
2. *Invitar* y pásales el enlace.
3. **Para emitir**: en *DAW* (al entrar, o en la flecha de *Emitir DAW*) elige *Cabina Send (plugin)* (o BlackHole/VB-Cable) → *Emitir DAW*. Con el plugin no hace falta volver a pulsar aunque lo cierres y lo abras: la web lo espera.
   - Coloca Cabina Send **el último** de la cadena del máster para que salga post-limitador.
4. **Para recibir en tu DAW**:
   1. Crea una pista con **Cabina Retorno** (una por colega).
   2. En la web: *Ajustes → Cabina Retorno → Buscar*.
   3. En la tarjeta del DAW del colega: *A mi DAW → Retorno 1*.
   4. Para grabarlo en Reaper: arma la pista con modo *Record: output (stereo)*. También puedes renderizar o mandar esa pista a otra.
5. **Auriculares siempre.** Si suena por altavoces, el micro lo recoge.

> **Chrome y los plugins**: Chrome y Edge piden permiso antes de que una web hable con programas del propio ordenador, como los plugins. La primera vez que conectes con uno (al pulsar *Conectar con el plugin*, *Emitir DAW* o *Buscar*), Chrome pregunta si la página puede *acceder a otras aplicaciones y servicios de este dispositivo*: pulsa **Permitir**. Si lo bloqueaste, Cabina explica cómo quitarlo (§6, §17).

## 10. Compilar los plugins

### 10.1 Automático con GitHub (recomendado, sin instalar nada)

1. Crea un repositorio en GitHub y sube esta carpeta.
2. Cada cambio en `plugin/` los compila para **Mac (universal, VST3 + AU)** y **Windows (VST3)**.
3. Genera los instaladores (`.pkg` con `pkgbuild`, `.exe` con Inno Setup) y los sube a la release `plugins`: `https://github.com/<usuario>/<repositorio>/releases/download/plugins/Cabina-Mac.pkg` (y `Cabina-Windows.exe`). Esas URL no cambian, así que la web siempre enlaza a la última versión.

Así no necesitas un PC con Windows para tus colegas de Windows.

**Firmar y notarizar en Mac** (para que macOS no pida *Abrir igualmente* con cada versión). El flujo ya está preparado, pero solo se activa si existen estos secretos en *Settings → Secrets and variables → Actions*; sin ellos se firma "ad-hoc", como hasta ahora:

1. Darse de alta en el Apple Developer Program (99 €/año).
2. En Xcode o en developer.apple.com, crear los certificados **Developer ID Application** y **Developer ID Installer**. En *Acceso a Llaveros*, exportar los dos juntos en un `.p12` con contraseña.
3. Crear una contraseña de app en account.apple.com (*Inicio de sesión y seguridad → Contraseñas de apps*).
4. Secretos:

| Secreto | Valor |
|---|---|
| `MAC_CERT_P12` | el `.p12` en Base64: `base64 -i certificados.p12 \| pbcopy` |
| `MAC_CERT_PASSWORD` | la contraseña del `.p12` |
| `APPLE_ID` | el correo de la cuenta de Apple |
| `APPLE_TEAM_ID` | el Team ID (10 caracteres, en developer.apple.com → Membership) |
| `APPLE_APP_PASSWORD` | la contraseña de app |

Con ellos, los plugins se firman con *Developer ID Application* (con sello de tiempo y *hardened runtime*), el `.pkg` con *Developer ID Installer*, y el `.pkg` se manda a notarizar a Apple y se le grapa el resultado (`stapler`). Los `.zip` sueltos van firmados pero no notarizados. En Windows, quitar el aviso de SmartScreen requiere un certificado de firma de código aparte; no está preparado.

### 10.2 En tu Mac

Requisitos: Xcode Command Line Tools (`xcode-select --install`) y CMake (`brew install cmake`).

```bash
cd plugin
cmake -B ../build -DCMAKE_BUILD_TYPE=Release -DCMAKE_OSX_ARCHITECTURES="arm64;x86_64"
cmake --build ../build --config Release --parallel
```

La primera vez descarga JUCE (~200 MB) y tarda unos minutos. Con `CABINA_COPY_AFTER_BUILD=ON` (por defecto) copia los plugins a tu carpeta de plugins al terminar.

**Desde VS Code**: con la extensión *CMake Tools* (recomendada al abrir el proyecto), pulsa *Build* en la barra inferior. `.vscode/settings.json` ya apunta a `plugin/`.

### 10.3 En Windows

Visual Studio 2022 (carga "Desarrollo para el escritorio con C++") + CMake. Los mismos comandos sin `CMAKE_OSX_ARCHITECTURES`. Para que copie a `Common Files\VST3` hay que abrir la terminal como administrador, o desactivar la copia con `-DCABINA_COPY_AFTER_BUILD=OFF` y copiar a mano.

## 11. Estructura de carpetas

```
cabina/
├── MEMORIA.md                  ← este documento
├── COMERCIALIZACION.md         ← hoja de ruta para venderla (legal, precios, fases)
├── README.md
├── Cabina.code-workspace       ← doble clic para abrir en VS Code
├── .vscode/
│   ├── extensions.json         ← CMake Tools, C/C++, Live Server
│   └── settings.json
├── .github/workflows/
│   ├── compilar.yml            ← compila los plugins, crea instaladores y los publica
│   ├── app.yml                 ← compila la app de escritorio y la publica
│   └── web.yml                 ← comprueba la firma de web/ y la publica en GitHub Pages
├── firma/publica.txt           ← llave pública de la firma propia (la privada: ~/.cabina-firma/, solo en el Mac)
├── herramientas/firmar.mjs     ← firma la web (web/firma.json, y pone en su CSP las huellas de los scripts) y las actualizaciones de la app y los plugins (*.yml.sig)
├── app/                        ← app de escritorio (Electron)
│   ├── package.json            ← versiones y configuración del empaquetado
│   ├── main.js                 ← ventana, permisos, compartir pantalla, enlaces
│   ├── updater.js              ← actualizaciones de la app, solo firmadas (Windows: electron-updater; Mac: a mano)
│   ├── firma.js                ← comprueba la firma propia (llave pública)
│   ├── web-segura.js           ← solo deja cargar archivos de la web que están en la lista firmada
│   ├── plugins.js              ← instala y mantiene al día los plugins (firmados)
│   ├── compartir.js, compartir.html ← aviso flotante mientras se comparte la pantalla (se mueve y se esconde)
│   ├── control.js, control.html ← control remoto (permiso, aviso flotante, traducción de teclas)
│   ├── audio.js                ← audio del sistema al compartir pantalla en Mac (lanza el ayudante)
│   ├── helper/                 ← ayudantes: ratón y teclas (mac.swift, win.cs) y audio del sistema en Mac (audio.swift)
│   ├── preload.js              ← window.CABINA_APP para la web
│   ├── picker.html, picker-preload.js ← elegir ventana o pantalla
│   ├── offline.html            ← sin internet
│   └── build/                  ← icon.png (Mac, 1024), icon-win.png (Windows) e icono.py, que los genera (numpy y Pillow)
├── web/
│   ├── index.html              ← toda la web en un archivo
│   ├── icono.png               ← icono de la pestaña (logo de Cabina, 180×180)
│   ├── hitmarker.mp3           ← sonido de la bola (Freesound 322640, CC0)
│   ├── fuentes/                ← Inter y JetBrains Mono (woff2, latin y latin-ext)
│   ├── vendor/                 ← PeerJS, reducción de ruido (RNNoise) y MediaPipe con su modelo, de npm
│   └── firma.json              ← huella de cada archivo de web/, firmada (herramientas/firmar.mjs web)
└── plugin/
    ├── CMakeLists.txt          ← genera Cabina Send y Cabina Retorno
    └── Source/
        ├── PluginProcessor.h/.cpp   ← audio, colas, hilo de envío
        ├── PluginEditor.h/.cpp      ← interfaz
        └── WebSocketServer.h/.cpp   ← servidor WebSocket mínimo
```

## 12. Costes

| Concepto | Coste |
|---|---|
| Alojamiento de la web (Netlify / GitHub Pages) | 0 € |
| Señalización (servidor público de PeerJS) | 0 € |
| Archivos por el chat (de ordenador a ordenador) | 0 € |
| TURN de relevo (Cloudflare Realtime TURN y el Worker que da sus claves) | 0 € hasta 1000 GB al mes de relevo y 100 000 peticiones al día al Worker; después, unos 0,05 $ por GB. Cloudflare no tiene aviso de uso para el relevo (solo para R2), así que hay uno propio: `aviso-relevo.yml` (ver §13, *Relevo*). El consumo también se ve en *Realtime → TURN Server → cabina* |
| Compilación (GitHub Actions, repositorio público o cuota gratuita) | 0 € |
| JUCE para uso personal | 0 € (ver §18) |
| App de escritorio sin firmar | 0 € |
| **Opcional**: servidor PeerJS + TURN propios en un VPS | ~4–6 €/mes |

## 13. Seguridad y privacidad

Revisado el 27-10-2026; a fondo el 29-10-2026 con dos auditorías externas (una del plugin y otra de la app, la web y los plugins, sobre la versión 0.1.8; ver *Respuesta a las auditorías*), y otra vez a fondo el 3-12-2026 (ver *Revisión en cada cambio*).

### Firma propia (29-10-2026)

El riesgo principal que señalaban las auditorías: la web y las actualizaciones de la app se descargan de GitHub sin nada que demuestre que son las auténticas, así que quien entrara en la cuenta de GitHub podría colar código con acceso a micro, cámara, pantalla y control remoto. Sin pagar certificados, se resuelve con una **firma propia**:

- **Llave Ed25519.** La privada está **solo en el Mac de Pleiss**, en `~/.cabina-firma/privada.pem` (permisos 600), nunca en GitHub. La pública está en `firma/publica.txt`, en la app (`app/firma.js`) y en el plugin (`CABINA_PUBLIC_KEY` en `WebSocketServer.cpp`). **Si se pierde la privada** no se podrán publicar ni web ni actualizaciones que la app y el plugin acepten: habría que crear otra, poner la nueva pública y que todos reinstalen la app y los plugins a mano. **Hay que guardar una copia en un sitio seguro** (gestor de contraseñas, USB cifrado).
- **Web**: `node herramientas/firmar.mjs web` escribe `web/firma.json` con la huella SHA-256 de cada archivo de `web/`, firmada. **Hay que hacerlo después de cada cambio en `web/` y antes del commit.** GitHub comprueba la firma al publicar (`firmar.mjs comprobar` en `web.yml`) y, si no cuadra, no publica.
  - La **app** solo carga la web firmada: cada petición a la web pasa por `app/web-segura.js`, que descarga el archivo, comprueba su huella con la lista firmada y solo entonces se lo da a la página. Si no cuadra, muestra "No se ha podido cargar Cabina" y no ejecuta nada. Los archivos ya comprobados se guardan en memoria. Las peticiones a otros servidores (PeerJS, relevo, Web3Forms) pasan por el mismo sitio y se reenvían tal cual, añadiendo la cabecera `Origin` de la web: al reenviarlas se perdía, y el servicio de claves del relevo respondía 403 dentro de la app (encontrado al probar la web publicada el 29-10-2026). Las descargas del actualizador van directas (`bypassCustomProtocolHandlers`), porque al pasar por ahí las redirecciones de GitHub fallaban (`ERR_UNEXPECTED`) y la app no podía actualizarse: **la 0.1.11 tiene ese fallo**; quien la tenga debe instalar una versión posterior a mano una vez.
  - La **Cabina servida por el plugin** (Safari) solo carga `index.html` si su huella está en `firma.json` y la firma es buena (Ed25519 de WebCrypto: Safari 17 o Chrome 137 en adelante). Las librerías las carga `index.html` con comprobación de integridad (PeerJS) desde `vendor/`.
  - En un navegador normal (la web abierta en Chrome o Safari) no hay nada que comprobar: es una web, y el navegador confía en GitHub Pages como en cualquier web.
- **Plugins**: después de cada compilación de los plugins, `node herramientas/firmar.mjs plugins` (ver §5, *Plugins al día desde la app*).
- **App**: después de cada compilación de la app, `node herramientas/firmar.mjs app` descarga `latest.yml` y `latest-mac.yml` de la release `app`, comprueba que el `.exe` y el `.zip` publicados tienen las huellas que dicen, y sube `latest.yml.sig` y `latest-mac.yml.sig`. La app (`updater.js`) solo actualiza si la firma es buena: en Mac comprueba la huella del `.zip` con el yml firmado; en Windows, la del instalador que descarga electron-updater con el `latest.yml` firmado, antes de instalar. **Mientras no se firme, nadie se actualiza** (la app se queda en su versión). Cada versión queda también en una release fija `app-vX.Y.Z` que no se sobrescribe.
- Las apps hasta la 0.1.9 y los plugins anteriores al 29-10-2026 no comprueban nada; se protegen al actualizarse (la app sola, a la siguiente versión; los plugins, reinstalándolos).

### Qué sale de tu ordenador y quién lo ve

| Dato | Quién lo ve |
|---|---|
| Audio, vídeo, pantalla, chat y archivos | **Solo los de la sala.** Van directos entre ordenadores y **cifrados de extremo a extremo** (DTLS-SRTP y DTLS, obligatorios en WebRTC). Si pasan por el servidor de relevo (TURN), este solo ve datos cifrados. No se guarda nada en ningún servidor. |
| Un resumen del tipo y el nombre de la sala (no el nombre) y tu IP | El servidor público de PeerJS (`0.peerjs.com`), que pone en contacto a los navegadores. |
| Tu IP | Los demás participantes (la conexión es directa; con *Ocultar mi IP*, cuando haya relevo, solo el relevo), el STUN de Google y el de Cloudflare, GitHub (la app busca actualizaciones de la app y de los plugins cada 6 horas; no se manda ningún dato tuyo ni de la sala) y GitHub Pages al cargar la web. Desde el 29-10-2026 ninguna otra: PeerJS, la reducción de ruido y el perrito (con su modelo) van con la web en `web/vendor/`. |
| Lo que escribes en *Enviar comentarios* (y tu correo y nombre si los pones) | Web3Forms, que se lo reenvía por correo a Pleiss. Solo si lo envías. |
| Tu nombre, dispositivos elegidos, volúmenes, contraseñas de salas | Solo tu navegador (`localStorage`) y los participantes (el nombre). Las contraseñas de sala se guardan como su clave derivada, caducan a los 30 días y se olvidan desde *Ajustes*. |

### Protecciones

- **Salas con contraseña** (29-10-2026): quien no la sepa (ni tenga el enlace de *Invitar*) no puede entrar ni recibe nada, y no puede probar contraseñas desde fuera: tiene que preguntar a la sala, que tras 5 fallos en un minuto deja de aceptar (ver §4, *Sala*). Las salas públicas son de quien sepa el nombre.
- **Política de seguridad de contenido (CSP)** (29-10-2026, `<meta>` en `index.html`): la página solo carga código propio (y de `1stpleiss.github.io`, para la Cabina servida por el plugin), y solo se conecta al servidor de PeerJS, a los plugins (`ws://127.0.0.1:47800` a `47808`, uno por uno) y a Web3Forms. Sin `object`, `base` ni formularios externos. Probado: sala, reducción de ruido fuerte, perrito y fuentes funcionan, sin avisos. **Desde el 3-12-2026, sin `'unsafe-inline'` para el código**: solo se ejecutan los cuatro `<script>` de la propia página, reconocidos por su huella SHA-256 (`'sha256-…'` en `script-src`). `firmar.mjs web` (o `firmar.mjs csp`, para probar en local sin firmar) recalcula las huellas con cada cambio, y `firmar.mjs comprobar` (en `web.yml`) no deja publicar si no cuadran. Si algún día se colara HTML ajeno en la página, un `<script>` o un `onerror=` metidos ahí no se ejecutarían (probado). Los estilos siguen con `'unsafe-inline'` (un estilo no ejecuta código). El plugin mete su `<script>` con la dirección de la web antes de la CSP, así que no le afecta.
- **Sin código de terceros servido por otros** (29-10-2026): PeerJS 1.5.4, `@sapphi-red/web-noise-suppressor` 0.4.1 y `@mediapipe/tasks-vision` 0.10.21 con el modelo `face_landmarker` van en `web/vendor/`, copiados de los paquetes oficiales de npm (PeerJS es idéntico al que servía unpkg: misma huella sha384). Antes venían de unpkg, jsDelivr y Google Storage. PeerJS se carga con comprobación de integridad.
- **Los plugins solo aceptan conexiones de Cabina**: miran el `Origin` y solo admiten la web publicada (también dentro de la app) y las páginas de los propios plugins (`http://127.0.0.1:47800` a `47808`). Al resto le responden 403. Hasta el 27-10-2026 aceptaban cualquiera; hasta el 29-10-2026, también cualquier página de 127.0.0.1 o localhost y las conexiones sin `Origin`. Solo escuchan en `127.0.0.1`: nadie de fuera de tu ordenador puede conectarse.
- **Sin fuentes de Google** (27-10-2026): Inter y JetBrains Mono van con la web (`web/fuentes/`, licencia OFL).
- **Cabina no funciona dentro de otra web** (iframe).
- **Archivos recibidos**: solo audio e imágenes normales conservan su tipo; lo demás llega como binario. Como mucho 3 a la vez por persona y, desde el 3-12-2026, 2 GB por persona y sesión. Las imágenes solo se dibujan al pulsar *Ver la imagen* y los audios no se leen hasta reproducirlos (§4, *Archivos por el chat*).
- Nada de lo que mandan los demás se mete como HTML en la página (`textContent`). Los mensajes se comprueban (tipos, longitudes); *Echar* y la lista de participantes solo valen del anfitrión. Desde el 3-12-2026, además: nombres, mensajes y nombres de archivo llegan sin caracteres de control ni de dirección del texto (`clean`: los que permiten disfrazar `gpj.exe` de `exe.jpg` o descolocar la página); nadie puede llamarse "Tú" (sale "Anónimo") ni colar "(tú)" en su nombre; el chat admite 20 mensajes seguidos y luego uno por segundo por persona (lo que sobra se descarta), de 500 caracteres como mucho; la lista de participantes, 64 como mucho; los mensajes sin tipo se ignoran; los identificadores aleatorios (salas nuevas, conexiones) salen de `crypto.getRandomValues` en vez de `Math.random`.
- **App de escritorio** (29-10-2026):
  - Aislamiento de contexto, sandbox, sin Node en la página, sin herramientas de desarrollo en la app instalada (ni en el menú).
  - **Permisos solo los que usa** y solo para la web de Cabina: micro y cámara, compartir pantalla, pantalla completa, copiar el enlace, elegir la salida de audio y hablar con los plugins en 127.0.0.1. Ningún otro (ubicación, notificaciones, USB, MIDI, leer el portapapeles...). Antes se concedía cualquiera que pidiera la web.
  - `CABINA_WEB` y `CABINA_FEED` solo valen en desarrollo: en la app instalada, una variable de entorno no puede llevarla a otra web ni a otras actualizaciones.
  - Solo navega por la web de Cabina y por sus propias páginas.
  - Las actualizaciones no se instalan sin que se pida ("Reiniciar ahora" o "Al cerrar Cabina"); antes, en Windows, una versión descargada se instalaba al cerrar aunque no se hubiera contestado. En Mac ya no se quita la cuarentena a la app nueva.
  - El ejecutable dice que es de Pleiss (antes, los datos por defecto de Electron, "GitHub, Inc.").
  - **Control remoto**: lo concede quien comparte, cada vez; dura como mucho una hora y luego hay que volver a pedirlo; "Quitar control" solo se acepta desde el propio aviso flotante. Desde el 3-12-2026, tras 3 negativas a la misma persona, o en los 30 s siguientes a cada una, sus peticiones se rechazan solas sin preguntar: nadie puede insistir hasta que se pulse *Permitir* por cansancio o por error.
  - **Fusibles de Electron** (3-12-2026, `electronFuses` en `package.json`): la app instalada no se puede usar como Node (`ELECTRON_RUN_AS_NODE`), no se le puede meter código con `NODE_OPTIONS` ni abrirle un depurador de Node (`--inspect`), y solo carga su propio paquete (`app.asar`), que se comprueba al arrancar con la huella guardada al compilar (Mac: `ElectronAsarIntegrity` en `Info.plist`; Windows: un recurso del `.exe`): con un solo byte cambiado, la app no arranca. Las páginas `file://` de la app no tienen privilegios de más (`grantFileProtocolExtraPrivileges` apagado: no pueden leer archivos del ordenador con `fetch`). El cifrado de cookies se deja apagado: Cabina no usa cookies y, con firma ad-hoc, macOS pediría la contraseña del llavero tras cada actualización. Sin firma de Apple esto no es una barrera total (alguien con acceso a tu usuario podría rehacer también la huella y la firma ad-hoc, y entonces macOS le volvería a pedir los permisos), pero cierra el camino fácil para modificar Cabina y heredar sus permisos de micro, cámara, pantalla y accesibilidad.
  - **Opciones de arranque vetadas** (3-12-2026, `VETADAS` en `main.js`): la app instalada se cierra al momento si la abren con un depurador remoto (`--remote-debugging-port` o `-pipe`, con el que otro programa podría ejecutar código en la página de Cabina y usar sus permisos), con otro proxy u otras reglas de nombres, o sin comprobar certificados. En desarrollo sí valen.
  - **Todo con sandbox** (`app.enableSandbox()`, 3-12-2026), y ninguna página de la app puede abrir ventanas, meter un `<webview>` ni irse a otra dirección (`web-contents-created`); la ventana principal, solo a la web de Cabina.
  - **Elegir pantalla** (3-12-2026): la lista de ventanas abiertas y la elección solo se aceptan de la propia ventana de elegir; antes, cualquier página de la app podía pedir la lista o contestar por ella.
  - **Enlaces `cabina://`** (18-12-2026): solo dejan una sala puesta en la portada, con lo mismo que el enlace de *Invitar* (la sala, si tiene contraseña y su llave), comprobado en la app (`salaDe`) y otra vez en la web. Nunca entran solos ni cambian nada; dentro de una sala, se pregunta antes de salir.
  - **Páginas propias** (elegir pantalla, avisos de compartir y de control remoto, sin conexión) con CSP `default-src 'none'`: no pueden conectarse a nada ni cargar nada de fuera (las de control remoto y sin conexión, desde el 3-12-2026). *Reintentar*, en la de sin conexión, solo vuelve a una dirección `https:` (o `http:`, en desarrollo), nunca a `javascript:` ni `file:`.
  - **Dependencias** (3-12-2026; Electron, 15-12-2026): Electron 44.12.1. Lo que va dentro de la app (electron-updater y lo suyo) no tiene avisos de `npm audit`. En las herramientas de compilación se corrigió el aviso crítico (cross-spawn, a la 7.1.2); quedan avisos medios y uno alto (tar, minimatch) sin arreglo compatible con electron-builder 26.17.0, en herramientas que solo trabajan en GitHub con archivos propios.
- **GitHub Actions** (3-12-2026): en `app.yml` y `compilar.yml` el token de GitHub de los trabajos que compilan solo puede leer el repositorio (`permissions: contents: read`); solo *publicar* puede escribir en las releases. Una herramienta de compilación comprometida no podría tocar las releases ni el código. (`web.yml` y `aviso-relevo.yml` ya lo tenían.)
- **Plugins** (29-10-2026): JUCE 8.0.16-security (antes 8.0.9; corrige, entre otras, la libpng que señalaba la auditoría) y, en Windows, Control Flow Guard (`/guard:cf`).

### Relevo (TURN) y ocultar la IP (29-10-2026)

- **Los servidores de relevo de PeerJS (`eu-0` y `us-0.turn.peerjs.com`) ya no existen**: sus nombres no resuelven. Se descubrió al probar *Ocultar mi IP*. Sin relevo, dos personas detrás de routers estrictos (redes de empresa, algunas operadoras móviles o de fibra) no pueden conectarse; con routers normales se conecta directo y funciona. El `Open Relay` de Metered tampoco existe ya.
- **Consumo real** (aviso diario, 10-11-2026): octubre, 0,01 GB; noviembre hasta el día 10, 1,78 GB (todo de una sesión entre el 6 y el 7, ya con la IP oculta por defecto). Un 0,2 % de lo gratuito del mes.
- **Relevo de Cloudflare (activo desde el 29-10-2026)**: Realtime TURN, en la cuenta de Cloudflare de Pleiss (gratis hasta 1000 GB al mes). Una clave TURN llamada `cabina` (panel → Realtime → TURN Server) y un Worker, `cabina-turn` (`herramientas/turn/`, publicado con `npx wrangler@4.151.0 deploy`), en `https://cabina-turn.portal-masters-tests.workers.dev`, que pide a Cloudflare claves temporales (24 h) y se las da a la web.
  - Secretos del Worker (panel → Workers & Pages → cabina-turn → Settings → Variables and Secrets, en *Production*): `TURN_KEY_ID` (el *Turn Token ID*) y `TURN_KEY_TOKEN` (el *API Token*). No están en el repositorio ni pasaron por ningún chat.
  - Solo responde a la web publicada y a las páginas de los plugins (`Origin`); al resto, 403. Un programa podría inventarse el `Origin` y gastar relevo, pero no ver ni oír nada de nadie.
  - La web pide las claves al conectar (`iceServers`, guardadas 6 h); si el Worker no responde, sigue solo con STUN. En una copia local en otro puerto (p. ej. 8765) no hay relevo, porque el Worker no la acepta.
  - Probado el 29-10-2026: con *Ocultar mi IP*, la conexión se establece y va entera por el relevo (solo candidatos `relay`).
  - **Aviso de gasto** (`.github/workflows/aviso-relevo.yml`): cada día a las 7:17 UTC (y a mano desde *Actions*) GitHub consulta a Cloudflare (GraphQL, `callsTurnUsageAdaptiveGroups`, suma de `egressBytes` del mes, lo que factura Cloudflare) y lo apunta en el resumen de la ejecución. Si pasa de 500 GB (`LIMITE_GB`), abre una incidencia en el repositorio (una por mes), y GitHub avisa por correo. Necesita el secreto de GitHub `CF_ANALYTICS_TOKEN`: un token de Cloudflare (*My Profile → API Tokens → Create Custom Token*) con solo el permiso *Account → Account Analytics → Read* de la cuenta de Pleiss. Las cifras de analítica de Cloudflare son aproximadas (muestreo), no la factura exacta.
  - **Para cortar el relevo** (abuso o gasto): borrar los secretos del Worker `cabina-turn`. Cabina sigue conectando directo; solo fallan los routers estrictos y *Ocultar mi IP*.
- STUN: Google y Cloudflare (`ICE`/`STUN` en `web/index.html`).
- **Ocultar mi IP a los demás** (casilla en la entrada, `prefs.hideIp`; **activada por defecto desde el 30-10-2026**): la conexión va siempre por el relevo (`iceTransportPolicy: 'relay'`) y los demás solo ven la IP de Cloudflare. Medido el 30-10-2026 entre dos navegadores en Madrid: 15 ms de ida y vuelta por el relevo (frente al colchón de 300 ms del audio, inapreciable). Si el relevo no responde, se conecta directo y se avisa ("No se ha podido ocultar tu IP"), porque si no nadie podría conectarse. Quitar la casilla da conexión directa (menos retardo; los demás ven tu IP). Con todos por el relevo, el gasto de Cloudflare sube: una sesión de dos horas entre tres en sin pérdidas con vídeo ronda los 10 GB (el aviso diario avisa a los 500 GB del mes). Si `TURN_URL` se vacía, la casilla desaparece.

### Revisión en cada cambio

Desde el 29-10-2026, cada cambio lleva su revisión de seguridad y privacidad antes de subirlo (qué datos salen y a quién, que nada de fuera se ejecute, firma, CSP, permisos, secretos en el repositorio, y probar también el caso malo). 18-12-2026, aviso de compartir, audio del sistema como entrada del DAW, permiso de Chrome para los plugins, *Instalar la app* y enlaces `cabina://`: el aviso flotante sigue encima de todo y en todos los escritorios (probado), así que nadie comparte sin verlo, y ahora además se puede volver a Cabina para pararlo. El audio del sistema solo sale si se elige como entrada y se pulsa *Emitir DAW*, y va solo a la sala, como el DAW: en el navegador, con su selector y su barra de compartir a la vista; en la app de Mac, con el ayudante de siempre; en la app de Windows, sin selector, pero solo para una petición de la ventana de Cabina en los 5 s siguientes al aviso de la página, y la imagen que exige Electron (la de la propia página) se tira al momento y no sale; donde no consta que quede fuera lo que suena en Cabina, se dice y se avisa. La prueba del permiso de Chrome solo abre `ws://127.0.0.1:47800` tras un clic y no sale nada a internet (es el propio ordenador); no se salta ningún aviso del navegador: se explica cómo dar el permiso. Los enlaces `cabina://` llevan lo mismo que el de *Invitar* (la sala, si tiene contraseña y su llave) y nada más: nunca `entrar`, el nombre ni el DAW, así que un enlace, venga de donde venga (otra web también puede abrirlo, después de que el navegador pregunte), solo deja una sala puesta en la portada y nunca entra solo; dentro de una sala se pregunta antes de salir. La app lo comprueba (`salaDe`) y la web otra vez (mismo origen y ruta, `slug`, `keyOf`); probado con enlaces malos (otro esquema, `javascript:`, `../`, espacios, más de 40 caracteres, guion al principio, vacío, llaves malas) y con parámetros de más, que se tiran. La llave pasa del navegador a la app por el sistema (en Windows, en la línea de órdenes de la app, que solo pueden leer el mismo usuario y los administradores, como el historial del navegador, donde ya estaba); Electron rechaza las opciones metidas detrás de un enlace (su arreglo de 2018 para los enlaces de apps) y, además, la app se cierra con las peligrosas (`VETADAS`). *Instalar la app* no descarga nada sin otro clic, y lo de abrir en la app (`prefs.appLinks`) se queda en este navegador. Lo nuevo entre la página y la app se comprueba: `lock` es un sí o un no, y `sala:lista` y `sysaudio:loopback` solo valen de la ventana de Cabina. La CSP de la web solo cambia en las huellas (ninguna dirección nueva) y la app no pide permisos nuevos. Sin secretos ni datos personales en el repositorio. 15-12-2026, vista de sesión: lo único nuevo que viaja es el tempo (`bpm` en `vox-set`), que solo vale de quien se ha aceptado, solo si es un número de 40 a 300 (o 0) y solo sirve para dibujar (probado: 11 valores malos y uno de otro participante, ignorados); lo demás se dibuja con lo que ya está en el dispositivo. Los nombres (base y tomas) van como texto. La vista no puede esconder que se graba: arriba dice siempre quién te graba y si se graba, *Terminar* está a mano y, al cerrarla, sigue el aviso fijo. Memoria acotada: solo picos (50 por segundo y pista) de las últimas 20 tomas. La CSP solo cambia en las huellas. 15-12-2026, arreglos tras revisar la cabina de voz: el motivo de un *no* (`vox-no` y `ctl-no`) llega de la red y se usaba como clave sin comprobarla (con `__proto__` daba error y con `toString` salía "[object Undefined]"); ahora solo valen los nuestros y cualquier otro cuenta como *no* (probado con 12 valores raros). Los cambios de micro y de cámara van de uno en uno: si dos se solapaban (cerrar la cabina mientras el micro se reabría sin filtros, o dos cambios de dispositivo seguidos), quedaban dos pistas de micro vivas, la sala seguía oyendo el micro sin filtros aunque la cabina ya estuviera cerrada, y el botón de silenciar apagaba la pista que no se enviaba (reproducido y arreglado, §15). Electron 44.12.1, con parches de seguridad de Chromium y V8. No sale ningún dato nuevo de nadie; la CSP solo cambia en las huellas; `npm audit` sigue sin avisos en lo que va dentro de la app. 14-12-2026, cabina de voz: no sale ningún dato nuevo a ningún servidor (la base, las tomas y los mensajes van por los canales cifrados de la sala, solo entre quien graba y quien canta); nadie graba a nadie sin que lo acepte en su dispositivo, hay un aviso fijo mientras dure (en rojo al grabar) y se cierra cuando se quiera; las peticiones repetidas se rechazan solas (3 negativas, o 30 s tras cada una); solo quien se ha aceptado puede grabar, mandar bases o tocar el autotune, y nunca el volumen de los auriculares de quien canta (la escucha va limitada y recortada a 0 dBFS); los mensajes se comprueban (tipos y rangos: basura y `__proto__` ignorados, probado) y el nombre de las tomas sale de `slug`; la base solo se lee (`decodeAudioData`) si viene de quien se ha aceptado, y lo que manda cualquier otro sigue sin abrirse solo; las tomas entran en los límites de archivos de siempre (100 MB, 3 a la vez, 2 GB por persona y sesión). Mientras dura la cabina, la sala oye el micro de quien canta sin filtros (más ruido de fondo); al cerrarla vuelve con sus filtros (probado). La CSP solo cambia en las huellas: el procesador va dentro del `WORKLET` (`blob:`, como los demás). Sin secretos ni datos personales en el repositorio. 3-12-2026, revisión a fondo (con las descargas, el botón de comentarios, la pantalla completa, el rendimiento y el icono nuevo): no sale ningún dato nuevo de nadie (los botones nuevos solo abren ventanas de la propia página; la descarga solo empieza con un clic en ella); la web solo ejecuta sus scripts por huella; lo que mandan los demás llega limpio y limitado (nombres, chat, lista, archivos, imágenes al pulsar, peticiones de control); la app, con sandbox en todo, fusibles, opciones de arranque vetadas, mensajes internos que solo se aceptan de su ventana, páginas propias sin red y Electron al día; GitHub Actions con permisos mínimos. Casos malos probados (detalle en §15): `<script>` y `onerror=` colados no se ejecutan; nombres con caracteres de dirección y "Tú" llegan limpios; 25 mensajes de golpe → 20; una app con un byte cambiado o con el paquete rehecho no arranca; `ELECTRON_RUN_AS_NODE`, `NODE_OPTIONS`, `--inspect` y `--remote-debugging-port` no sirven de nada; una página `file://` ya no puede leer archivos del ordenador; *Reintentar* con `javascript:` no hace nada. No se subió ningún secreto ni dato personal. 10-11-2026, aviso flotante y DAW al entrar: el DAW ya no se emite sin pulsar (nadie de la sala lo oye por sorpresa); la ventana del aviso tiene CSP propia, no navega ni abre ventanas, y solo puede dejar de compartir, cambiar la casilla, decir su tamaño y esconderse (cada orden se comprueba que viene de ella; el tamaño se limita); lo que la app ejecuta en la página es código fijo con true o false; el texto del aviso va como texto, no como HTML; solo se guarda la posición. 10-11-2026, audio del sistema en la app de Mac: el ayudante solo lo lanza la ventana de Cabina (se comprueba quién pide cada orden), solo mientras se comparte con la casilla marcada, sin argumentos que vengan de la web (rutas y PIDs los pone la app) y se cierra al dejar de compartir, recargar o cerrar (comprobado que no queda abierto); el audio va por un canal privado entre la app y la página y de ahí solo a los de la sala, cifrado como el resto; deja fuera lo que suena en Cabina (comprobado: con la app sonando, pico 0,21 dejándola fuera frente a 1,52 sin dejarla). macOS pide permiso la primera vez. Las grabaciones de prueba se borraron. 10-11-2026, aviso de pantalla compartida, audio del sistema, IP en la sala y archivos: el audio del sistema solo se envía si se marca, solo a los de la sala (cifrado como el resto) y deja fuera lo que suena en Cabina cuando se puede (si no, se avisa); la cápsula flotante de la app solo la enciende la web de Cabina y su botón solo se acepta desde la propia cápsula; el límite de 100 MB reduce lo que alguien de la sala puede cargar en la memoria de otro. 30-10-2026, ocultar la IP por defecto, contraseña de 4 y versión visible: mejora la privacidad (nadie de la sala ve tu IP salvo que lo quites; si el relevo cae, se avisa en vez de mostrarla en silencio); la versión solo lee la fecha de la lista firmada y el número de la app (la app deja pasar `firma.json`, que va firmado). La primera revisión, la de los plugins al día desde la app: solo instala con firma válida y huella correcta (probado con un paquete alterado: no toca nada), no acepta versiones anteriores, las órdenes al sistema solo llevan rutas fijas, la web solo puede pedir "comprueba los plugins" y solo desde la ventana de la app, y en Mac no necesita administrador salvo para quitar una vez las copias del instalador.

### Respuesta a las auditorías (29-10-2026)

| Hallazgo | Estado |
|---|---|
| Interfaz del plugin descargada sin comprobar (crítico) | **Resuelto**: solo carga la web firmada. |
| Actualizaciones de la app sin firma (H-01, alto) | **Resuelto** con la firma propia: sin firma válida no se actualiza; nada se instala sin pedirlo; versiones fijas `app-vX.Y.Z`. Falta la firma de Apple y de Windows (de pago), que quitaría los avisos de instalación. |
| Web remota con todos los permisos y sin CSP (H-02, alto) | **Resuelto**: la app solo carga la web firmada; permisos uno por uno; CSP; librerías propias; sin herramientas de desarrollo. |
| Identidad y cadena de suministro no verificables (H-03, alto) | **En parte**: la firma propia hace que la cuenta de GitHub ya no baste para colar código. Sin certificados de pago, macOS y Windows siguen avisando al instalar. **Recomendado**: verificación en dos pasos en GitHub y guardar la llave privada a salvo. |
| Control remoto sin comprobar que se comparte (H-04, medio) | **En parte**: con la web firmada, una web alterada ya no puede pedirlo; límite de una hora; consentimiento cada vez; aviso siempre visible. En Windows la app solo deja pedirlo si en su ventana se eligió una pantalla entera. En Mac no puede saberlo: el selector del sistema no avisa a la app. Las ventanas de administrador (UAC) no reciben la entrada simulada en Windows. |
| `CABINA_WEB` / `CABINA_FEED` (H-05, medio) | **Resuelto**: solo en desarrollo. |
| Servidor de los plugins sin autenticación (H-06, medio; y punto 2 del informe del plugin) | **En parte**: solo orígenes exactos (web publicada y puertos de los plugins), sin `Origin` vacío. Un programa del propio ordenador podría inventarse el `Origin`; con ese acceso ya podría grabar el audio de otras formas. Un emparejamiento con código haría falta para cerrarlo del todo. |
| Reglas del firewall en Windows (H-07, medio) | **No las crea Cabina**: las crea Windows cuando aceptas su aviso al abrir la app, porque WebRTC escucha conexiones directas (el audio va de ordenador a ordenador). Si se deniega, funciona igual pero más a menudo por el servidor de relevo. |
| Electron desactualizado (H-08, bajo) | **Resuelto**: 44.7.2 (la más reciente con al menos dos semanas); desde el 3-12-2026, 44.12.0. Esta vez no se esperaron las dos semanas: la 44.11.5 trae arreglos de seguridad de Chromium, V8, FFmpeg y WebRTC, y la 44.12.0 uno de zstd (lo que descomprime lo que llega de la red); probada aquí antes de publicar (compila, arranca, carga la web firmada, las ventanas propias funcionan). Desde el 15-12-2026, 44.12.1 (del 3-12, con 232 parches de seguridad de Chromium, V8 y otros); la 44.12.2 (8-12) solo arregla algo de Windows que Cabina no usa, así que se esperan sus dos semanas. La 44.12.1, probada aquí en desarrollo (arranca y carga la web firmada); la compila GitHub. |
| Ejecutable atribuido a "GitHub, Inc." (H-09, bajo) | **Resuelto**: autor Pleiss y copyright. |
| Claves de sala en `localStorage` (H-10, bajo) | **Mejorado**: caducan a los 30 días y se pueden olvidar. Son la clave derivada, no la contraseña. |
| Firma débil en Mac (H-11, bajo) | **En parte**: ya no se quita la cuarentena; actualizaciones con firma propia. Developer ID y notarización necesitan la cuenta de Apple (99 €/año). |
| VST3 sin CFG y libpng antigua (H-12, bajo) | **Resuelto**: `/guard:cf` y JUCE 8.0.16-security. Pendiente de comprobar en el binario compilado. |
| Sin Mark-of-the-Web (H-13, informativo) | Lo pone el navegador al descargar; las actualizaciones las descarga la propia app y se comprueban con la firma. |
| Transporte de audio en la red local sin cifrar (punto 3 del plugin) | **No aplica**: los plugins solo hablan con el propio ordenador (127.0.0.1); entre ordenadores, el audio va por WebRTC, cifrado de extremo a extremo. |
| Firma de los binarios (punto 4 del plugin) | Pendiente: certificados de pago (Apple 99 €/año; Windows, aparte). |
| Identificadores "ABCDEF01" (punto 7 del plugin) | **No aplica**: es texto interno de JUCE; los códigos de Cabina son propios (`Cbna`, `CbSd`, `CbRt`). |
| Sin desinstalador (punto 8 del plugin) | **No aplica**: el instalador de Windows (Inno Setup) crea su desinstalador ("Cabina (plugins VST3)" en Aplicaciones de Windows). En Mac, borrar los `.vst3` y `.component` de `/Library/Audio/Plug-Ins/`. |

### Lo que queda

- **En las salas públicas entra quien adivine el nombre.** En las de contraseña, quien tenga el enlace de *Invitar* entra sin ella, y no hay forma de cambiar la contraseña de una sala: si se filtra, usa otro nombre. Las contraseñas tienen que tener al menos 4 caracteres (del 29 al 30-10-2026 fueron 8; Pleiss prefirió 4). Solo se pueden adivinar preguntando a la sala, que acepta 5 intentos por minuto (unos 300 por hora): 4 letras aguantan meses; 4 números (10 000 combinaciones), un día y medio con la sala abierta sin parar. El campo recomienda usar letras.
- Quien sepa el nombre de una sala con contraseña puede ocupar el sitio del anfitrión antes que nadie: no entraría, pero los demás no podrían reunirse hasta que lo deje.
- Los nombres no se comprueban: cualquiera puede ponerse el nombre de otro.
- Los participantes ven tu IP (la conexión es directa).
- **Aceptar el control remoto es dar el teclado y el ratón**: solo a gente de confianza.
- Sin certificados de Apple y de Windows, al instalar macOS pide "Abrir igualmente" y Windows "Ejecutar de todas formas".
- **No volver atrás** (29-10-2026): la app y la página del plugin recuerdan la fecha de la web firmada más reciente que han cargado y rechazan una más antigua (alguien podría servir una versión vieja, bien firmada, con un fallo ya arreglado). La app también rechaza actualizaciones a una versión anterior.
- **De la revisión del 3-12-2026**:
  - Sin firma de Apple ni de Windows, los fusibles y la huella del paquete cierran el camino fácil para modificar la app, pero no a alguien que ya tenga acceso a tu usuario (podría rehacer la huella y la firma ad-hoc; macOS le volvería a pedir los permisos).
  - La firma de la app (`firmar.mjs app`) comprueba que lo publicado es lo que dice `latest*.yml`, pero no que lo compilara GitHub a partir de este repositorio; las atestaciones de origen de GitHub (`actions/attest-build-provenance`, comprobadas con `gh attestation verify` antes de firmar) lo reforzarían.
  - Las acciones de GitHub (`actions/checkout@v4`...) se citan por etiqueta, no por la huella de un commit; son las oficiales de GitHub.
  - Los estilos de la web siguen con `'unsafe-inline'`, y las páginas propias de la app con `script-src 'unsafe-inline'` (no tienen nada ajeno y no pueden conectarse a nada).
  - El nombre de la sala va en el enlace (`?sala=`): queda en el historial del navegador y en donde se pegue. En las salas con contraseña, quien tenga el enlace de *Invitar* entra (ya estaba arriba).
  - Los secretos de Apple de `compilar.yml` (hoy no existen) se darían a todo el trabajo de compilar; si algún día se ponen, limitarlos a los pasos que firman.
  - Avisos de `npm audit` en herramientas de compilación sin arreglo compatible (tar, minimatch): ver *Protecciones*.

## 14. Limitaciones conocidas

- **Malla**: con más de 5–6 personas, la subida de cada uno se satura, porque se manda una copia del DAW por persona. Para grupos grandes haría falta un SFU (LiveKit, mediasoup).
- **Servidor público de PeerJS**: sin garantías de disponibilidad. Si falla, montar uno propio (§16).
- **Safari**: la captura estéreo del cable virtual es poco fiable. Con los plugins funciona, pero abriendo Cabina desde el propio plugin (§6), con el DAW y el plugin ya abiertos. **Pendiente de probar en un Safari real** (las pruebas se hicieron imitando el plugin en Chrome).
- **Grabación en la web**: se guarda en el navegador hasta descargarla; ~170 MB por cada 10 minutos, y como mucho 2 GB (casi dos horas: se para sola). Es para tomas, no para sesiones de horas.
- **Retorno**: si los relojes de audio derivan, puede haber un pequeño clic cada varios minutos al reajustar el colchón.
- **Safari y la cancelación de eco**: con la cancelación de eco del micro activada, Safari usa el procesado de voz de macOS, que también procesa y baja todo lo que suena, el DAW que escuchas incluido. Por eso en Safari va apagada (`talkAudio()`), y hay que usar auriculares o, si no, los demás oirán eco. En Chrome y Edge sigue activada, porque allí no afecta a lo que se escucha.
- **Probar en un solo ordenador**: si escuchas a la vez el DAW directo y lo que llega por Cabina, suenan dos copias con retardo distinto y parece un phaser. Para probar, silencia una de las dos.
- **Archivos**: máximo 100 MB por archivo y solo a quienes estén en la sala. No se reanudan si se corta la conexión. Para pasar sesiones enteras, mejor WeTransfer o una carpeta compartida.
- **Reducción de ruido fuerte**: depende de jsDelivr (si no carga, avisa y el micro sigue sin filtro). No está en Safari. Gasta algo de CPU.
- **Compartir pantalla**: no funciona en iPhone/iPad (no tienen `getDisplayMedia`) y el botón no aparece. En malla, cada participante recibe una copia (hasta 4 Mbps de subida por oyente).
- **Un solo Cabina Send** abierto a la vez (puerto 47800 fijo). Si hay dos, el segundo muestra "Puerto ocupado" y toma el relevo solo en cuanto se cierra el primero.
  - Por qué importa: en ninguno de los dos sistemas puede una segunda instancia abrir el puerto mientras la primera lo tenga. JUCE pone `SO_REUSEADDR` en Mac, que solo sirve para reabrir el puerto en cuanto se suelta, y en Windows no lo pone, porque allí dejaría que otro programa compartiera el puerto (corregido el 18-12-2026: aquí ponía que en Windows una segunda instancia sí podía compartirlo). Algunos DAW (FL Studio en Mac, por ejemplo) crean una instancia temporal del plugin y luego la destruyen. Hasta la v0.1, la instancia buena se quedaba sin puerto para siempre, y la web y el plugin no se veían. Ahora el servidor reintenta cada 0,5 s.
- **AAX / Pro Tools**: no incluido, porque requiere firma de Avid.
- **Plugins sin firmar en Mac**: macOS pide *Abrir igualmente* con cada versión (§8.3). Firmar y notarizar requiere cuenta de desarrollador de Apple (99 €/año); el flujo está listo (§10.1).
- **Control remoto solo desde la app**: una web no puede mover el ratón ni pulsar teclas en el ordenador de nadie, así que quien comparte necesita la app de escritorio (quien controla puede estar en la web). Solo con la pantalla entera, no con una ventana. En Mac pide el permiso de Accesibilidad, que sin firma de Apple se pierde con cada actualización (§5, *Control remoto*).
- **Vista de sesión** (15-12-2026): probada solo en Chrome con el tamaño de un iPhone en horizontal (844 × 390), no en un iPhone real. Una web no puede forzar el horizontal ni la pantalla entera en Safari (las barras de Safari quitan sitio; añadida a la pantalla de inicio no las hay). Solo para mirar: todavía no se puede empezar desde un compás, hacer bucles ni elegir tomas desde ella. Quien graba no ve la línea de tiempo, solo su tarjeta.
- **Cabina de voz** (14-12-2026): **pendiente de probar en un iPhone real** (las pruebas se hicieron en Chrome con dos participantes y micros simulados). Lo que más preocupa es la latencia de Safari en el iPhone entre el micro y los auriculares, que no se sabe sin medirla: con más de unos 30 ms, cantar escuchándose molesta. Con AirPods u otros Bluetooth no sirve para escucharse. Quien graba oye la voz por la llamada normal, sin el autotune de la escucha. Tomas de 11 minutos como mucho; si se corta al mandarla, a quien canta le queda en su chat. Sin claqueta, preescucha ni empezar desde un compás: la base suena desde el principio en cada toma.
- **Enlaces `cabina://`** (18-12-2026): probados con la app instalada en Mac (0.1.21, §15). **Sin probar en Windows**, ni el paso desde el navegador con su aviso (*¿Abrir Cabina?*), ni *¿Cambiar de sala?* dentro de una sala en la app de verdad (sí en la app imitada).
  - Un enlace https no puede abrir la app sin firmar con Apple (*Associated Domains*), así que el paso lo da la web, y la primera vez es a mano: *Abrir esta sala en la app* (en *App de escritorio*, con el enlace de la sala), y el navegador pregunta.
  - Que la app está instalada se deduce de que la página pierde el foco al abrir el enlace, y el aviso del navegador también se lo quita: si no lo estaba, cada vez sale el aviso, con *Seguir en el navegador* y *No abrir más*.
  - El paso automático lo hace la página al cargar, sin clic; si el navegador lo frena, queda el botón *Abrir en la app*.
  - Hace falta una app de esta versión o posterior (las anteriores no registran `cabina://`). En Windows, el registro lo pone la propia app al arrancar y puede quedarse al desinstalarla.
- **Audio del sistema como entrada del DAW** (18-12-2026): en la app de Windows, **sin probar en un Windows real** (ni el audio sin ventana de elegir ni si deja fuera lo que suena en Cabina; por si acaso, la web avisa de que también se envía). En el navegador, probado con la captura simulada, no con el audio real; si da el de la pantalla entera o solo el de una pestaña depende del navegador y del sistema (§4, *Audio del sistema al compartir*).
- **Permiso de Chrome para los plugins** (18-12-2026): probado en Chrome 159 en Mac; no en Windows ni en Edge, donde debería ser igual. En Chrome 145 y 146 (no lo piden para los WebSocket), con el plugin cerrado, la web se queda en "Chrome te pide permiso…" aunque no haya aviso: se arregla abriendo el plugin y volviendo a pulsar (*Pedirlo otra vez*, *Emitir DAW* o *Buscar*). Se da por hecho que, si Chrome lo bloquea por su cuenta (tras cerrar el aviso varias veces) o lo bloquea la empresa, el estado sale *denegado*.

## 15. Pruebas realizadas

| Prueba | Resultado |
|---|---|
| App 0.1.21 instalada y enlaces `cabina://` (18-12-2026, Mac, la app de Aplicaciones) | La 0.1.20 encontró la 0.1.21, comprobó su firma, la descargó y, con *Reiniciar ahora*, se cambió sola y se abrió (firma de código válida, sin cuarentena, sin copias sobrantes); abajo a la izquierda, "App 0.1.21 · Web 18 dic 2026". Con la 0.1.20 nadie abría `cabina://`; con la 0.1.21, macOS los abre con Cabina. App abierta: un enlace de sala con contraseña la trae delante con la sala y *Con contraseña* puestos ("Ya tienes la llave de esta sala") y sin entrar; uno con `entrar`, `nombre` y `daw` pone la sala, pero ni entra ni cambia el nombre; cuatro mal formados (`../`, vacío, guion delante, más de 40 caracteres) no hacen nada. App cerrada: el enlace la abre ya con la sala puesta. La sala del enlace no se guarda (solo viene de la dirección) y la llave solo se guarda al entrar. **Sin probar**: el aviso del navegador al pasar el enlace, *¿Cambiar de sala?* dentro de una sala y Windows |
| Aviso de compartir y volver a Cabina (18-12-2026, Mac, app en desarrollo) | **Antes del arreglo**: al compartir, Cabina pasaba a app de fondo (sin Dock, fuera de Cmd+Tab y sin menú) y no volvía ni al dejar de compartir. **Después**: sigue siendo una app normal; el aviso se ve encima de otras apps y de una a pantalla completa; Cabina sale en Cmd+Tab; esconderlo y sacarlo funciona; *Dejar de compartir* lo cierra. El aviso del control remoto usa lo mismo (sin probar aparte) |
| Permiso de Chrome para los plugins (18-12-2026, Chrome 159 en Mac con un perfil nuevo, Cabina Send simulado y la web en una dirección que Chrome tomaba por pública) | El aviso sale al conectar, también sin plugin. Sin pedir: la entrada lo explica y no lo pide sola; *Conectar con el plugin* lo saca y pasa a *Pedirlo otra vez*; tras permitir y recargar, "Cabina Send conectado". Bloqueado: *Cómo arreglarlo* abre `#lna`; al permitirlo en la configuración del sitio se cierra sola y conecta. En la sala, bloqueado: *Emitir DAW* abre `#lna` y lo dice junto al DAW; al permitirlo, emite solo ("plugin · DAW a 48 kHz"). Con un aviso a la vista, permitir en la configuración no lo responde: hay que responder o recargar |
| Audio del sistema como entrada del DAW (18-12-2026, Chrome con la captura de pantalla simulada) | Pide pantalla entera con audio del sistema y `restrictOwnAudio`; solo queda viva la pista de audio ("Audio del sistema · 2 ch · 48 kHz"). Compartiendo pantalla a la vez: no pide audio y la casilla está apagada con su explicación (y `lock` en el aviso flotante, probado en `compartir.html`: apagada y a media luz, y vuelve al quitarlo); marcarla avisa y no captura nada. Cambiar la calidad no vuelve a pedir la pantalla. Al parar el DAW, la casilla vuelve. Si la pantalla llevaba el audio, pasa al DAW con aviso; si se cancela al elegir, la pantalla lo conserva. App de Windows imitada: llama a `loopback()` una vez y luego a `getDisplayMedia` sin más, avisa de que va también lo que suena en Cabina y manda `lock` al aviso |
| *Instalar la app* y enlaces de sala (18-12-2026, Chrome; la app imitada en una copia de la web; `salaDe` en Node) | El botón sale en la cabecera de la sala y abre la ventana de descarga, sin *Abrir esta sala en la app* (eso solo antes de entrar). Con el enlace de una sala con contraseña: `cabina://sala?sala=…&privada=1#k=…`; *Abrir esta sala en la app* saca el aviso y la página sigue; al perder el foco se recuerda y, al recargar, pasa sola; *Seguir en el navegador* lo para en esa pestaña y *No abrir más* lo quita. App imitada: enlaces de otra web o mal formados, ignorados; en la portada pone la sala, sin `entrar` ni nombre; en la misma sala, "Ya estás en esa sala."; en otra, pregunta; *Quedarme aquí* no hace nada y *Salir e ir* lleva a la portada de la nueva. `salaDe`: convierte los buenos y tira `entrar`, `nombre` y `daw`; rechaza otro esquema, `javascript:`, `../`, espacios, más de 40 caracteres, guion al principio y vacío; tira las llaves malas y la de una sala pública. Con la app de verdad, ver la fila de la 0.1.21 |
| Vista de sesión (15-12-2026, Chrome a 844 × 390 y 390 × 844 con pantalla táctil; quien graba imitado, fuera de la sala; micro simulado; base WAV de 24 s a 120 BPM) | Se abre sola al girar a horizontal y no en vertical (allí sale "Gira el móvil…"). Con base: 12 compases y los golpes de la base caen en sus líneas; la toma 1 crece en rojo con el cursor ("Compás 3 · 0:05") y queda en verde al parar; la toma 2 (4 s) empieza también donde la base. Sin base: regla en segundos y la vista pasa de 10 a 20 s al grabar más. *Cerrar vista* la quita (el aviso fijo sigue) y al girar otra vez vuelve. *Escucharme* y el volumen iguales en la vista y en el panel. *Terminar* cierra la cabina, la vista y vuelve el micro con filtros (1 pista). Tempo: 95,5 vale; `'120'`, −5, 1e9, 39, 301, `null`, `NaN`, `Infinity`, `{}`, `[120]` y `true`, ignorados; de otro participante, ignorado (y tampoco puede grabar). Campo *Tempo* de quien graba: 128 → 128, 87,456 → 87,46, `abc`, 500, 39 y vacío → sin tempo. Sin errores en la consola. **Sin probar**: un iPhone real y el estado "enviando/enviada" con dos participantes de verdad |
| Cambios de micro y cámara solapados (15-12-2026, Chrome; `getUserMedia` imitado con retardos, y `switchTalk`, `cleanMic` y `micRaw` los de la página) | **Antes del arreglo**: abrir la cabina (micro sin filtros, 300 ms) y cerrarla enseguida (50 ms) dejaba 2 pistas de micro vivas: la que oía la sala, sin filtros aunque la cabina estuviera cerrada, y otra, que era la que silenciaba el botón. Con más cambios se acumulaban (hasta 5), y con la cámara quedaban 2 pistas de vídeo. **Después**: 1 pista en todos los casos (los dos órdenes de tiempos, tres a la vez, uno que falla en medio y un error dentro). La que oye la sala es la que silencia el botón y la que graba la cabina, y manda la última petición (cabina cerrada → micro con filtros). Si un cambio falla, la cola sigue. Sin probar con micros de verdad: cada cambio hace lo mismo que antes |
| Motivos de *no* raros (15-12-2026, Chrome) | `vox-no` y `ctl-no` con `__proto__`, `toString`, `constructor`, `hasOwnProperty`, `42`, `null`, `['no']` y `{}`: sale el mensaje normal de *no*, sin errores (antes, error o "[object Undefined]") |
| App con Electron 44.12.1 (15-12-2026, Mac, `npm start` con datos aparte) | Arranca, carga la web publicada y firmada (se ve "Web 10 nov 2026") y el puente con la app (`CABINA_APP`) funciona. Los datos de la app instalada, sin tocar. **Sin probar**: la app compilada (fusibles), las ventanas propias y Windows |
| Cabina de voz (14-12-2026, dos Chrome sin interfaz con micro y cámara simulados, servidor PeerJS local y la web tal cual) | Petición y aceptación; antes de aceptar, `vox-rec`, `vox-set` y un `vox-ok` no pedido no hacen nada. Micro de quien canta sin cancelación de eco, reducción de ruido ni control de ganancia, y con ellos otra vez al cerrar. Autotune ajustado desde quien graba; `key: 99`, `scale: '__proto__'`, `speed: 1e9` y `tune: 'si'`, ignorados. Base de 3 s (WAV) mandada y cargada. Toma: WAV mono de 24 bit a 48 kHz. Con la "voz" siendo la propia base 40 ms tarde y la latencia en 40 ms, **la toma empieza a la vez que la base: 0 muestras de desfase** (residuo −93 dB). Estado a la vista en los dos mientras graba; a quien canta también le queda la toma. Si cierra mientras graba, la toma se le queda a ella y el panel del otro desaparece. Tras un *No*, la siguiente petición en 30 s se rechaza sola. Aviso fijo encima de la barra a 390 px. Sin errores en la consola |
| Procesador `cabina-voz` (14-12-2026, Node, tal y como va en `index.html`) | Afinación: +35 ¢ y −40 ¢ a La, 228 Hz en La menor a La, y Fa# en pentatónica menor de La a Sol, con menos de 0,1 ¢ de error. Con velocidad 0, el vibrato de 21 ¢ se queda en 4 ¢ (efecto robot); con 120 ms se respeta. Apagado, la escucha es idéntica al micro; sin *Escucharme* no suena nada. La toma empieza en el fotograma pedido y guarda la entrada tal cual (error < 1e-7). Medida con un bucle de 1234 muestras: 25,71 ms exactos; sin señal de vuelta no da número. **Sin probar**: un iPhone real |
| Descargas, comentarios y pantalla completa (3-12-2026, Chrome) | Portada: nada se abre solo; el botón azul es *Activar micro y cámara*; *Ver la app* abre la ventana de descarga con Mac primero; Escape y *Ahora no* la cierran. Con `?sala=`: sin tarjeta de la app, con el enlace *App de escritorio*. *Comentarios* en la entrada y en la sala. Pantalla compartida: etiqueta, botones con icono, logo al entrar en pantalla completa y controles que se esconden (el navegador de pruebas no concede la pantalla completa de verdad: se imitó con un estilo). Sin errores en la consola |
| Seguridad de la web (3-12-2026, Chrome, participante imitado desde la consola) | Con la CSP por huellas la página funciona; un `<script>` y un `onerror=` metidos en la página no se ejecutan. Nombres con caracteres de dirección y "Tú" llegan limpios ("Anónimo"); mensajes sin tipo, ignorados; 25 mensajes de golpe → 20; una imagen recibida no se dibuja hasta pulsar *Ver la imagen*; un audio no se carga hasta darle a reproducir; un `.exe` llega como binario |
| Grabar por trozos (3-12-2026, Chrome, tono de 1 kHz) | 2,16 s → WAV válido (RIFF, estéreo, 48 kHz, 24 bit), 1000 Hz medidos y pico 0,5 exacto; 11,5 s (un trozo de 500 bloques y 75 sueltos) sin ningún salto entre trozos |
| App endurecida (3-12-2026, Mac, compilada aquí como en GitHub) | Universal: fusibles puestos, huella del paquete en `Info.plist` igual a la real, firma ad-hoc válida. Arranca y comprueba la web firmada en 1 s. Con `ELECTRON_RUN_AS_NODE`, `NODE_OPTIONS=--require` y `--inspect` arranca normal sin ejecutar nada ni abrir el depurador; con `--remote-debugging-port` se cierra sola sin abrir el puerto; con un byte de `main.js` cambiado dentro del paquete, "ASAR Integrity Violation" y no arranca; con el paquete rehecho, "Integrity check failed" y no arranca. Windows (compilado en el Mac, sin ejecutar): fusibles puestos, recurso de huella igual a la del paquete, versión e iconos bien. Ventanas propias con los fusibles y la CSP nueva (en un Electron 44.12.0 con los mismos fusibles): aviso de control remoto, sin conexión, elegir pantalla (con miniaturas) y aviso de compartir funcionan igual que sin fusibles; un nombre con HTML se ve como texto; *Reintentar* con `javascript:` no hace nada; una página `file://` sin CSP lee `/etc/hosts` sin el fusible y no con él. **Sin probar**: la app en un Windows real |
| Firma propia y auditorías (29-10-2026) | App con la web firmada: carga, entra en sala, reducción de ruido fuerte (archivos comprobados), copiar enlace; con `index.html` alterado sin firmar, no carga y lo explica. Página del plugin (compilada aparte y abierta en Chrome): con la web firmada carga Cabina; con una copia alterada se niega. Web con CSP y librerías propias: sala de dos, reducción de ruido fuerte, perrito y fuentes funcionan sin avisos, y la página solo pide cosas a su propio servidor. Salas: las 7 pruebas anteriores siguen bien. Con la web publicada: la app la carga firmada y el relevo funciona dentro; la página del plugin (servida en 127.0.0.1:47800) la comprueba y carga, con relevo. Actualización firmada de punta a punta: una app 0.1.11 compilada aquí (ya corregida) encontró la 0.1.12 publicada, comprobó la firma y la descargó. Plugins compilados por GitHub sin errores (JUCE 8.0.16-security, CFG). **Sin probar**: el plugin real con FL Studio y la app en Windows |
| Pantalla compartida, IP y archivos (10-11-2026, Chrome con dos participantes y la app) | Aviso al compartir; con *Audio del sistema* vuelve a compartir con audio y al otro le llega y suena; *Dejar de compartir* lo quita a los dos; en la app, la cápsula flotante aparece y su botón deja de compartir; "IP visible" en ámbar cuando el relevo no responde; 101 MB rechazado; 30 MB con el porcentaje avanzando de verdad. Sin errores en la consola. **Sin probar**: el audio del sistema en Windows |
| Aviso de compartir, moverlo y esconderlo (10-11-2026, Chrome) | Se arrastra y se guarda la posición; llevado más allá del borde se queda dentro; la flecha lo esconde hacia el borde más cercano (derecha o izquierda) con la pestaña a su altura y el foco pasa a ella; la pestaña lo trae de vuelta; doble clic lo devuelve al centro; al volver a compartir se ve; en 390 px de ancho cabe. Sin errores en la consola |
| Aviso flotante de la app y DAW al entrar (10-11-2026, modo de desarrollo) | Al entrar con el plugin elegido no se emite (botón *Emitir DAW*); al compartir solo está el aviso flotante (el de la página no sale); la flecha lo lleva al borde derecho como pestaña (60 × 62 pegada al borde) y la pestaña lo trae a donde estaba; su casilla vuelve a compartir con audio y el aviso nuevo sale en el mismo sitio y marcado; *Dejar de compartir* lo cierra y para el ayudante. Sin errores. **Sin probar a mano**: arrastrarlo con el ratón |
| Audio del sistema en la app de Mac (10-11-2026, modo de desarrollo, macOS 26) | Al compartir con la casilla, el otro recibe la pista de audio y su nivel sube cuando suena algo en el Mac (0,40 → 0,59 con `say`); lo que suena en Cabina queda fuera (0,21 frente a 1,52 sin excluirla); al dejar de compartir el ayudante se cierra. **Sin probar**: el permiso de macOS en la app instalada |
| Estética nueva (30-10-2026, Chrome a 1440 × 900 y 390 × 844, y la app) | Entrada, sala con DAW entrante, chat con archivo, menú del micro, aviso de los plugins, persona sin cámara y móvil, sin errores en la consola; en la app, cabecera de 46 px con el logo y el nombre centrados a 23 px |
| Salas públicas y con contraseña (29-10-2026, Chrome, 8 participantes) | Pública: dos que escriben el nombre se juntan. Con contraseña: la buena entra; la mala vuelve a la entrada con "Contraseña incorrecta" y la sala sigue igual; el mismo nombre en pública es otra sala; con el enlace de *Invitar* no se pide contraseña y se entra; quien vuelve escribiendo solo el nombre entra (clave recordada); sin contraseña no deja entrar. Sin errores en la consola |
| Salas con clave (27-10-2026, Chrome, varios participantes y un intruso) | Con el enlace se ven y llega el chat; con el mismo nombre y sin enlace se acaba en otra sala; un intruso que conoce el ID de la sala pero no la clave no aparece, no recibe nada (ni chat, ni voz) y se le echa a los 10 s; al salir la anfitriona los otros dos se vuelven a ver; quien vuelve escribiendo solo el nombre entra en la misma sala (clave recordada) |
| Seguridad (27-10-2026, Chrome) | Fuentes sin Google; PeerJS con comprobación de integridad; un `.html` recibido llega como binario y una imagen sigue viéndose; dentro de un iframe, Cabina no arranca |
| Sintaxis JavaScript de la web | OK |
| Ajuste de SDP para Opus estéreo 510 kbps | OK: añade `stereo=1; sprop-stereo=1; maxaveragebitrate=510000; useinbandfec=1; usedtx=0` y deja otros códecs intactos |
| Remuestreo `cabina-in` a 44,1 / 48 / 96 kHz → 48 kHz | Seno de 441 Hz reproducido a 441 Hz, sin cortes ni discontinuidades |
| Remuestreo `cabina-out` 48 → 44,1 kHz | 1 s → ~44 100 frames |
| Compilación de ambos plugins (VST3, Linux/GCC 13, JUCE 8.0.9) | OK, sin avisos en el código de Cabina |
| Servidor WebSocket frente a un cliente WebSocket estándar (Node.js 22) | OK: handshake, hello JSON, 50 bloques de audio intactos hacia la web, 20 mensajes de vuelta (incluidos de 400 KB, longitud de 64 bits), cierre y parada limpios |
| Prueba de extremo a extremo (Cabina Send simulado con tonos de 997 Hz en L y 3001 Hz en R → web → WebRTC → web → Cabina Retorno simulado), Chrome sin interfaz | Llega igual que sale: nivel exacto, estéreo sin cruzarse (diafonía < −73 dB). Ruido + distorsión: 24 bit a 48 kHz −125 dB, 24 bit a 44,1 kHz −91 dB, 16 bit −86 dB, Opus −60 dB (normal en un tono puro) |
| La misma, con atascos de 30–90 ms por segundo en las páginas | Antes: 3–6 cortes / 15 s en el emisor y 3 en el Retorno, con cualquier calidad. Con colchones adaptables: 1 corte al principio en el emisor y 0 en el Retorno en 25 s |
| Compartir pantalla con 3 navegadores | Se ve en los demás; quien entra después también la recibe; al parar desaparece |
| Pulsar *Entrar* dos veces | Una sola entrada |
| Archivo aleatorio de 12 MB por el chat | Llega idéntico (SHA-256) en 3 s; el emisor ve "Enviado a 1 persona" |
| Emitir con Cabina Send cerrado → abrirlo → cerrarlo → reabrirlo | Espera, empieza sola, avisa al cerrarse y sigue sola al volver; el oyente no deja de recibir y el nivel llega exacto |
| Reducción de ruido normal ↔ fuerte | La cadena RNNoise se monta, se quita y se vuelve a montar sin errores |
| Abrir Cabina desde el plugin (página de carga del plugin servida igual que en C++, Safari imitado en Chrome) | Aviso con el enlace correcto; la página del plugin carga la web, es segura, trae nombre y sala, emite sin ventanita, y *Copiar enlace* da el enlace público; un oyente en la web normal recibe el DAW |
| Espejo | Por defecto los demás te ven en espejo, igual que tú; al quitarlo, cambia para ti y para ellos |
| Safari que ya permite hablar con 127.0.0.1 / que lo bloquea (imitados en Chrome) | El primero emite directamente sin cambiar de página; el segundo muestra el aviso y, al pulsarlo, entra solo en la sala y emite |
| Filtro de perrito (cámara de prueba con un retrato) | Detecta la cara, dibuja orejas, nariz y lengua; el otro participante lo recibe; al quitarlo vuelve la cámara normal |
| Brillo al hablar | Sigue los pitidos del micro de prueba; con el micro silenciado no se enciende |
| Estado de conexión y volumen por persona | Punto verde con la latencia; el volumen se aplica y se recuerda por nombre |
| Cambiar de micro dentro de la sala (3 micros de prueba, ruido normal y fuerte) | El otro sigue oyendo en todos los casos |
| Sala con 4 navegadores: corte de red, la anfitriona sale, entra alguien nuevo, la anfitriona nueva cierra la pestaña | Siempre se vuelven a ver todos (en 6–15 s); quien entra después llega a la misma sala |
| Archivos WAV, PNG y FLP por el chat | Tarjetas con extensión y estado; el WAV se puede escuchar y el PNG se ve; quien envía ve "Enviado a 2 personas" |
| Pantalla compartida con 3 personas | Cámaras pequeñas y centradas bajo la pantalla |
| App de escritorio en Mac (cargando la web publicada y la local) con Cabina Send simulado | Conecta con el plugin; pegando el enlace entero entra en la sala buena; un oyente en Chrome recibe el DAW; compartir pantalla con la ventana propia llega al oyente; cancelar no da error |
| App sin barra de título (Mac) y actualización de una 0.1.1 a una 0.1.2 servida en local | El semáforo queda dentro de la cabecera, centrado; la 0.1.1 descarga la nueva, avisa, se cambia sola y se abre la 0.1.2 con la firma válida. Windows sin probar en real |
| App empaquetada (`.dmg` universal, firma ad-hoc) | `codesign --verify --deep --strict` correcto; arranca y carga Cabina |

Pendiente de probar en real: sesión entre dos ordenadores en redes distintas, y los plugins en Reaper en Mac y Windows.

## 16. Hoja de ruta

**Corto plazo**
- [x] Cabina de voz: grabar a alguien en su casa (iPhone y auriculares) con base, autotune en su escucha y tomas que llegan a tiempo (14-12-2026).
- [ ] Probar la cabina de voz en un iPhone real: latencia de Safari, micro de los EarPods y de uno USB-C, auriculares con adaptador.
- [ ] Cabina de voz: que quien graba oiga la escucha de quien canta (con el autotune), no solo la llamada.
- [ ] Cabina de voz: compresión, EQ y reverb en la escucha, ajustables desde quien graba.
- [x] Vista de sesión en el móvil (fase 1 del "modo DAW"): pistas, compases, cursor y tomas en horizontal, solo para mirar (15-12-2026).
- [ ] Vista de sesión, fase 2: empezar desde un compás, claqueta y preescucha, bucle y pinchar un trozo (manda quien graba; el móvil lo refleja).
- [ ] Vista de sesión, fase 3: elegir la mejor toma o combinar trozos, y que quien graba vea la misma línea de tiempo (con picos por el canal de datos, sin mandar el audio mientras se graba).
- [ ] Cabina de voz: llevar las tomas directas a la pista (Cabina Retorno o arrastrándolas desde el plugin) en vez de descargarlas.
- [ ] Prueba real con 2–3 colegas; ajustar el colchón del Retorno según los resultados.
- [x] Lista de orígenes permitidos en los plugins (solo la URL de Cabina) (27-10-2026).
- [ ] Leer el WebSocket de los plugins en un Worker y pasarlo directo al `AudioWorklet` (`MessageChannel`), para no depender del hilo principal. Antes, comprobar que el permiso de red local de Chrome lo permite desde un Worker.
- [ ] Botón "marcar tiempo" en el chat que inserte la posición del transporte del DAW (el plugin la conoce).

**Medio plazo**
- [x] **Relevo (TURN) de Cloudflare** y opción de ocultar la IP (29-10-2026).
- [ ] Servidor PeerJS propio.
- [x] Compartir archivos arrastrando (stems, bounces) por el canal de datos.
- [x] Interfaz ordenada: barra de controles abajo, chat que se abre y se cierra solo, prueba de dispositivos antes de entrar y textos más cortos (27-10-2026).
- [ ] Cuenta de desarrollador de Apple para firmar los plugins (el flujo ya está listo, §10.1).
- [ ] Lo necesario para venderla: ver `COMERCIALIZACION.md`.
- [ ] Talkback desde el plugin (botón para hablar sin salir del DAW).

**Largo plazo**
- [ ] SFU para salas grandes.
- [x] App de escritorio (Electron) que carga la web y habla con los plugins sin los límites del navegador (26-10-2026).
- [x] App de escritorio sin barra de título y que se actualiza sola (27-10-2026).
- [x] La app instala y mantiene al día los plugins, firmados (29-10-2026).
- [x] Dar control del ordenador a otro participante desde la app (ratón y teclado; en Mac, permiso de accesibilidad) (28-10-2026).
- [x] Enlaces `cabina://` para abrir una sala en la app; desde el navegador, la web hace de puente (18-12-2026).
- [ ] Abrir los enlaces https de sala directamente en la app, sin pasar por la web (en Mac, *Associated Domains*: necesita la cuenta de desarrollador de Apple).

## 17. Solución de problemas

| Síntoma | Causa probable | Solución |
|---|---|---|
| "No encuentro el plugin Cabina Send" o "Abre Cabina Send en el máster" | Plugin no cargado, o Chrome no deja a la web hablar con él | Cargar el plugin en el máster; en Chrome o Edge, pulsar *Permitir* en su aviso (fila siguiente) |
| Chrome o Edge: "Chrome no deja a esta página hablar con los plugins" (con webs anteriores al 18-12-2026, solo "Abre Cabina Send", aunque el plugin estuviera abierto) | El permiso *Aplicaciones en el dispositivo* está bloqueado para la web: a mano, o por Chrome tras cerrar su aviso varias veces | Pulsar el icono a la izquierda de la dirección y activar *Aplicaciones en el dispositivo* (o en *Configuración del sitio*, *Permitir*). Cabina conecta sola; si había un aviso de Chrome a la vista, responderlo o recargar |
| Al cambiar a otra app mientras se comparte, no se puede volver a Cabina y el aviso flotante desaparece | App anterior al 18-12-2026: el aviso sacaba a Cabina del Dock y de Cmd+Tab | Actualizar la app (se instala al cerrar Cabina; si no se llega a ella, cerrarla desde el Monitor de Actividad) |
| Los enlaces de sala se abren en el navegador aunque tengas la app | Desde ese navegador aún no se ha abierto ninguna sala en la app, o la app es anterior al 18-12-2026 | Actualizar la app; luego, con el enlace de una sala: *App de escritorio* → *Abrir esta sala en la app* (una vez) |
| El plugin dice "Puerto ocupado" | Otro proyecto o instancia lo está usando | Cerrar la otra instancia |
| Safari: "no puede conectarse al servidor 127.0.0.1" | Cabina Send no está en el máster o no escucha (en la ventana del plugin debe poner la dirección `127.0.0.1:47800`) | Poner el plugin en el máster; si estaba y no escucha, quitarlo y volver a ponerlo; plugins de antes del 23-10-2026: reinstalar |
| Safari: tras *Abrir Cabina desde el plugin*, página en blanco o "no encontrado" | FL Studio (o el DAW) se abrió antes de instalar el plugin nuevo y sigue usando el viejo en memoria (responde en `/puente`, no en `/`) | Cerrar el DAW del todo y volver a abrirlo |
| Safari: se abre sola una ventanita con ese error | Web anterior al 23-10-2026 (ventanita puente) | Recargar la web; ahora se abre Cabina desde el plugin |
| Llega en mono | Safari, o cable virtual configurado en mono | Usar Chrome; revisar el dispositivo en Audio MIDI |
| kbps muy por debajo de 400 | Red congestionada; WebRTC baja la calidad solo | Cable de red en vez de wifi; cerrar descargas |
| Suena desfasado, como con un canal de más | El micro de quien emite capta el DAW (altavoces, monitorización directa, loopback de la interfaz) y llega dos veces | Auriculares o silenciar el micro. La web avisa al emisor si lo detecta |
| "% retocado" alto en el DAW entrante | WebRTC estira o rellena audio por pérdidas o jitter de la red | Cable de red; probar el modo sin pérdidas |
| Eco o acoples | Altavoces en lugar de auriculares | Auriculares |
| No conecta con alguien concreto | Router o NAT estricto | Debería salvarlo el relevo de Cloudflare; comprobar que `https://cabina-turn.portal-masters-tests.workers.dev` responde (desde la web) y que los secretos del Worker siguen puestos |
| En el DAW suena a trozos | El colchón del Retorno se vacía | Debería adaptarse solo en unos segundos (la ventana del plugin muestra el colchón). Si sigue, subir el valor inicial de `returnBuffer` en `PluginProcessor.h` (0.06 → 0.12) |
| Al emitir, la web pone "N cortes" junto al plugin | La página del emisor se atasca (segundo plano, ordenador cargado) | El colchón crece solo; si siguen apareciendo, dejar la ventana de Cabina visible o cerrar pestañas pesadas |
| Alguien aparece dos veces en la sala | Pulsó *Entrar* dos veces con una web anterior al 22-10-2026 | Que recargue la web y vuelva a entrar |
| Suena con efecto phaser al probar en un solo ordenador | Se oyen a la vez el DAW directo y lo que llega por Cabina | Silenciar una de las dos |
| En Safari todo suena más bajo o "enlatado" con el micro abierto | Procesado de voz de macOS (versión anterior al 21-10-2026) | Recargar la web; usar auriculares |

## 18. Licencias

- **JUCE 8**: doble licencia, AGPLv3 o comercial. Para uso personal entre colegas, sin vender, encaja en la AGPLv3 publicando el código (el repositorio de GitHub sirve). Si algún día se vende, revisar las condiciones de licencia de JUCE.
- **PeerJS**: MIT (copia en `web/vendor/peerjs.LICENSE`).
- **web-noise-suppressor** (RNNoise): MIT; RNNoise es BSD.
- **MediaPipe tasks-vision** y el modelo Face Landmarker: Apache 2.0.
- **Logo de Cabina** (`web/icono.png`, `app/build/icon.png`, `app/build/icon-win.png`): propio, diseñado por Pleiss el 27-10-2026 (sustituye al de 1st, blanco sobre círculo azul). Dos C enfrentadas que forman una cápsula partida arriba y abajo en el centro, con una cápsula rellena dentro, en el azul de Cabina sobre negro. **Acabado de cristal líquido** (3-12-2026, como los iconos de macOS 26; sustituye al del 27-10-2026, con aros azules planos): forma de icono de macOS (superelipse; en la app de Mac con el margen de 824/1024 y la sombra de macOS) con un canto de cristal; fondo casi negro con un azul profundo arriba y una luz azul de estudio detrás de la cápsula, con toques cian e índigo; las dos C de **cristal esmerilado blanco** (más opacas en los cantos, una línea de luz en el borde de arriba, luz refractada en el de abajo y, cerca de la cápsula, recogen su azul); la cápsula, de **gel azul que brilla** (de `#7690FF` a `#1E32E2`, núcleo más claro abajo, reflejo suave arriba, canto de luz y halo que ilumina las C); un grano casi invisible para que los degradados no hagan bandas. Proporciones, las del logotipo de la web: línea central de las C de 65 de ancho (el 70 % del lado de la forma), radio 14,5, trazo 4,4 (algo más grueso que en la web, para que se lea en pequeño), hueco entre las C de 12; cápsula de 30 × 15. Se dibuja con campos de distancia (bordes exactos a cualquier tamaño) con supermuestreo y se reduce: `python3 app/build/icono.py` desde la raíz (necesita **numpy** y Pillow). Mac con el margen de macOS; Windows y la web (180 × 180) con un margen pequeño (hasta el 28-10-2026 la forma ocupaba todo y quedaba cortada por los bordes). La web pide el icono como `icono.png?v=4` (constante `ICONO`): los navegadores guardan el de la pestaña mucho tiempo. **Al cambiar el icono, subir el número.** El fondo del instalador de Mac (`background.tiff`) no lleva el icono (lo pinta el Finder), así que no hay que rehacerlo.
- **hitmarker.mp3**: CC0 (aruscio28, Freesound 322640).
- **Inter** y **JetBrains Mono** (`web/fuentes/`): SIL Open Font License 1.1.
- **Iconos** de la barra: trazos de Lucide, ISC.
- **Electron**, **electron-builder** y **electron-updater**: MIT. Electron incluye Chromium (licencias BSD y otras, listadas en la propia app).
- El código de Cabina es tuyo. Si lo publicas, AGPLv3 por coherencia con JUCE.
