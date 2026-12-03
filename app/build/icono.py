# Icono de Cabina con acabado de cristal líquido, el de los iconos de macOS 26 (rediseñado el 3-12-2026).
# El dibujo es el logotipo de la web (dos C enfrentadas y una cápsula dentro, con sus proporciones; el trazo,
# algo más grueso para que se lea en pequeño):
#  - fondo casi negro con un azul profundo arriba y una luz azul de estudio detrás de la cápsula;
#  - las dos C, de cristal esmerilado blanco: más opaco en los cantos, una línea de luz en el borde de arriba
#    y luz refractada en el de abajo; cerca de la cápsula recogen su azul;
#  - la cápsula, de gel azul que brilla: canto de luz, reflejo suave arriba, núcleo más claro abajo y halo;
#  - la forma de los iconos de macOS (superelipse) con un canto de cristal y, en Mac, la sombra de macOS.
# Se dibuja con campos de distancia (bordes exactos a cualquier tamaño), con supermuestreo, y se reduce.
# Necesita numpy y Pillow. Desde la raíz del repositorio: python3 app/build/icono.py
import numpy as np
from PIL import Image

F32 = np.float32
LUZ = np.array([-0.30, -0.95], F32) / np.hypot(-0.30, -0.95)   # de dónde viene la luz: arriba, algo a la izquierda


def blur(a, s):
    """Desenfoque gaussiano (por FFT) de un campo 2D; s en píxeles."""
    p = int(3 * s) + 2
    b = np.pad(a, p)
    f = np.fft.rfft2(b)
    fy = np.fft.fftfreq(b.shape[0])[:, None]
    fx = np.fft.rfftfreq(b.shape[1])[None, :]
    f *= np.exp(-2 * np.pi ** 2 * s * s * (fx * fx + fy * fy))
    return np.fft.irfft2(f, s=b.shape)[p:-p, p:-p].astype(F32)


def ramp(t, stops):
    """Degradado: t (0..1) → color RGB 0..1, entre (posición, (r, g, b)) en 0..255."""
    pos = [p for p, _ in stops]
    return np.stack([np.interp(t, pos, [c[i] / 255 for _, c in stops]) for i in range(3)], -1).astype(F32)


def rgb(*c):
    return np.array(c, F32) / 255


def gauss(X, Y, sx, sy):
    return np.exp(-0.5 * ((X / sx) ** 2 + (Y / sy) ** 2)).astype(F32)


def cover(sd):
    """Cuánto de cada píxel cubre la forma (borde suavizado de un píxel)."""
    return np.clip(0.5 - sd, 0, 1)


def over(C, col, a):
    """Pinta col (color o mapa de colores) encima de C con opacidad a."""
    C *= (1 - a)[..., None]
    C += np.broadcast_to(col, C.shape) * a[..., None]


def sd_superellipse(X, Y, a, n=5.0):
    """Distancia (aproximada cerca del borde) a la forma de los iconos de Apple: superelipse de exponente 5."""
    ax, ay = np.abs(X) / a + 1e-9, np.abs(Y) / a + 1e-9
    s = ax ** n + ay ** n
    k = s ** (1 / n - 1)
    return ((s ** (1 / n) - 1) * a / (np.hypot(ax ** (n - 1) * k, ay ** (n - 1) * k) + 1e-9)).astype(F32)


def sd_capsule(X, Y, W, H):
    r = H / 2
    qx = np.maximum(np.abs(X) - (W / 2 - r), 0)
    return (np.hypot(qx, Y) - r).astype(F32)


def sd_ces(X, Y, Wc, R, gap, sw):
    """Las dos C: la línea central de cada una es un tramo arriba, medio círculo de radio R y un tramo abajo;
    Wc es el ancho de punta a punta de esa línea y gap, la distancia entre las puntas de una C y la otra."""
    AX = -np.abs(X)                    # son simétricas: se mide contra la de la izquierda
    xa, xg = -(Wc / 2 - R), -gap / 2   # centro del arco y punta
    px = np.clip(AX, xa, xg)
    d = np.minimum(np.hypot(AX - px, Y + R), np.hypot(AX - px, Y - R))
    d = np.where(AX <= xa, np.minimum(d, np.abs(np.hypot(AX - xa, Y) - R)), d)
    return (d - sw / 2).astype(F32)


def hacia_fuera(sd):
    """Dirección (unitaria) en la que crece la distancia: hacia fuera de la forma."""
    gy, gx = np.gradient(sd)
    n = np.hypot(gx, gy) + 1e-6
    return gx / n, gy / n


def luces(sd, ancho):
    """Línea de luz en el canto que mira a la luz y luz refractada en el de enfrente (0..1)."""
    ux, uy = hacia_fuera(sd)
    cara = ux * LUZ[0] + uy * LUZ[1]
    dentro = np.clip(-sd, 0, None)
    return (np.exp(-dentro / ancho) * np.clip(cara, 0, 1) ** 1.4,
            np.exp(-dentro / (ancho * 1.8)) * np.clip(-cara, 0, 1) ** 1.4)


def icon(size, mac=True, ss=None):
    ss = ss or (2 if size >= 512 else 4)
    N = size * ss
    yy, xx = (np.mgrid[0:N, 0:N].astype(F32) + F32(0.5))
    U = N * (824 / 1024 if mac else 0.92)   # lado de la forma (rejilla de macOS: 824 de 1024); todo va en función de él
    X, Y = xx - N / 2, yy - N / 2

    sq = sd_superellipse(X, Y, U / 2)
    cuerpo = cover(sq)

    # ---------- Fondo: azul profundo arriba, casi negro abajo, luz de estudio detrás de la cápsula ----------
    C = ramp(np.clip(Y / U + 0.5, 0, 1), [(0, (15, 19, 48)), (0.5, (6, 8, 21)), (1, (2, 3, 7))])
    C += rgb(36, 64, 255) * (gauss(X, Y, U * 0.21, U * 0.13) * 0.64 + gauss(X, Y + U * 0.02, U * 0.40, U * 0.28) * 0.11)[..., None]
    C += rgb(70, 160, 255) * (gauss(X + U * 0.32, Y + U * 0.46, U * 0.30, U * 0.15) * 0.10)[..., None]
    C += rgb(96, 56, 235) * (gauss(X - U * 0.32, Y - U * 0.48, U * 0.34, U * 0.17) * 0.10)[..., None]

    # ---------- El dibujo: el logotipo de la web (viewBox 72×36), escalado ----------
    s = U * 0.70 / 65                  # la línea central de las C mide 65 de ancho en el logotipo
    R, gap, sw = 14.5 * s, 12 * s, 4.4 * s
    CW, CH = 30 * s, 15 * s
    rsd = sd_ces(X, Y, 65 * s, R, gap, sw)
    csd = sd_capsule(X, Y, CW, CH)
    aros, cap = cover(rsd), cover(csd)

    # Sombra suave del dibujo sobre el fondo
    dibujo = np.maximum(aros, cap)
    sombra = blur(np.roll(dibujo, int(U * 0.022), axis=0), U * 0.028)
    C *= (1 - 0.62 * sombra)[..., None]

    # Halo azul de la cápsula sobre el fondo
    halo = blur(cap, U * 0.045) * 0.55 + blur(cap, U * 0.13) * 0.55
    C += rgb(52, 88, 255) * halo[..., None]

    # ---------- Las C: cristal esmerilado blanco ----------
    prof = np.clip(-rsd / (sw / 2), 0, 1)                  # 0 en el canto, 1 en el centro del trazo
    t = np.clip((Y + R + sw / 2) / (2 * R + sw), 0, 1)     # 0 arriba de las C, 1 abajo
    col = ramp(t, [(0, (246, 248, 255)), (0.55, (214, 224, 255)), (1, (160, 180, 255))])
    cerca = np.exp(-np.maximum(csd, 0) / (U * 0.07))       # lo que está cerca de la cápsula se tiñe de su azul
    col = col + (rgb(90, 122, 255) - col) * (cerca * 0.40)[..., None]
    over(C, col, aros * (0.58 - 0.16 * t + 0.16 * (1 - prof) ** 3))
    # brillo de tubo: la luz se refleja en la parte de arriba de cada trazo
    ux, uy = hacia_fuera(rsd)
    nz = np.sqrt(1 - (1 - prof) ** 2)
    h = np.array([-0.137, -0.411, 0.889], F32)
    brillo = np.clip((ux * h[0] + uy * h[1]) * (1 - prof) + nz * h[2], 0, 1) ** 70
    over(C, rgb(255, 255, 255), aros * brillo * 0.55)
    arriba, abajo = luces(rsd, U * 0.0040)
    over(C, rgb(255, 255, 255), aros * np.clip(arriba * 1.25, 0, 1))
    over(C, rgb(186, 208, 255), aros * abajo * 0.80)

    # ---------- La cápsula: gel azul que brilla ----------
    t = np.clip((Y + CH / 2) / CH, 0, 1)
    col = ramp(t, [(0, (118, 144, 255)), (0.5, (60, 88, 255)), (1, (30, 50, 226))])
    cprof = np.clip(-csd / (CH * 0.30), 0, 1)
    col *= (0.78 + 0.22 * np.sqrt(1 - (1 - cprof) ** 2))[..., None]               # cantos algo más hondos
    col += rgb(110, 148, 255) * (gauss(X, Y - CH * 0.25, CW * 0.28, CH * 0.20) * 0.50)[..., None]  # la luz se junta abajo
    over(C, np.clip(col, 0, 1), cap)
    refl = sd_capsule(X, Y + CH * 0.20, CW - CH * 0.36, CH * 0.38)                 # reflejo ancho y suave arriba
    over(C, rgb(255, 255, 255), cap * np.clip(-refl / (CH * 0.12), 0, 1) * np.clip(0.45 - Y / CH, 0, 1) * 0.30)
    arriba, abajo = luces(csd, U * 0.0040)
    over(C, rgb(255, 255, 255), cap * np.clip(arriba * 1.25, 0, 1))
    over(C, rgb(170, 198, 255), cap * abajo * 0.80)

    # Un poco de la luz de la cápsula cae sobre las C
    C += rgb(60, 96, 255) * (aros * blur(cap, U * 0.03) * 0.35)[..., None]

    # ---------- Canto de cristal de la forma ----------
    arriba, abajo = luces(sq, U * 0.0042)
    over(C, rgb(255, 255, 255), cuerpo * arriba * 0.42)
    over(C, rgb(150, 176, 255), cuerpo * abajo * 0.20)

    C = np.clip(C, 0, 1)
    A = cuerpo
    if mac:  # sombra de la forma, como las de macOS
        sh = blur(np.roll(cuerpo, int(N * 0.012), axis=0), N * 0.016) * 0.42
        A = cuerpo + sh * (1 - cuerpo)
    P = C * cuerpo[..., None]                      # color premultiplicado (la sombra es negra)

    # Reducir (media de cada bloque, en premultiplicado) y pasar a 8 bits con un grano casi invisible
    P = P.reshape(size, ss, size, ss, 3).mean((1, 3))
    A = A.reshape(size, ss, size, ss).mean((1, 3))
    rng = np.random.default_rng(7)
    out = P / np.maximum(A, 1e-6)[..., None] * 255 + (rng.random((size, size, 3)) - rng.random((size, size, 3))) * 0.9
    rgba = np.dstack([np.clip(np.round(out), 0, 255), np.clip(np.round(A * 255), 0, 255)]).astype(np.uint8)
    return Image.fromarray(rgba, 'RGBA')


if __name__ == '__main__':
    icon(1024).save('app/build/icon.png')                     # Mac: con el margen y la sombra de macOS
    icon(1024, mac=False).save('app/build/icon-win.png')      # Windows: sin margen
    icon(180, mac=False).save('web/icono.png')                # pestaña de la web
