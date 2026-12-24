// christmas-snow.js — Efecto Navideño Elegante para TPC Broadcast (The Palace Company)
// Nieve atmosférica 60fps + acumulación orgánica en tiempo real sobre los bordes superiores
// de las tarjetas (.widget), el escenario central (.video-container) y la barra inferior (.ticker-bar).

const SURFACE_SELECTORS = [
    '.video-container',
    '.widget',
    '.ticker-bar'
];

const COL_STEP_PX = 6;          // Resolución horizontal del heightmap por superficie (px)
const MAX_SNOW_HEIGHT = 9.5;    // Espesor máximo elegante de nieve acumulada (px)
const TICKER_MAX_HEIGHT = 7.5;  // Espesor ligeramente más sutil para el ticker inferior
const BASE_FLAKE_COUNT = 125;   // Copos simultáneos (calibrado para 1080p/4K sin recargar)

function isChristmasSeason(date = new Date()) {
    const m = date.getMonth(); // 0 = Ene, 11 = Dic
    const d = date.getDate();
    return m === 11 || (m === 0 && d <= 6); // 1 Dic – 6 Ene
}

function getUrlOverride() {
    try {
        const params = new URLSearchParams(window.location.search);
        const val = params.get('christmas') ?? params.get('snow');
        if (val === '1' || val === 'true' || val === 'on') return 'on';
        if (val === '0' || val === 'false' || val === 'off') return 'off';
    } catch (_) { /* noop */ }
    return null;
}

class ChristmasSnowEngine {
    constructor() {
        this.mode = 'auto'; // 'auto' | 'on' | 'off'
        this.running = false;
        this.rafId = null;
        this.canvas = null;
        this.ctx = null;
        this.badgeEl = null;
        this.dpr = 1;
        this.width = 0;
        this.height = 0;
        this.flakes = [];
        this.surfaces = [];
        this.lastFrameTime = 0;
        this.windPhase = Math.random() * Math.PI * 2;
        this.resizeObserver = null;
        this.surfaceSyncTimer = null;

        this._boundResize = () => this._handleResize();
        this._boundFrame = (ts) => this._tick(ts);
    }

    init(initialMode = 'auto') {
        this.setMode(initialMode);
        window.addEventListener('resize', this._boundResize, { passive: true });
    }

    setMode(mode) {
        const normalized = (mode === 'on' || mode === 'off' || mode === 'auto') ? mode : 'auto';
        this.mode = normalized;
        const urlOverride = getUrlOverride();
        const effectiveMode = urlOverride || this.mode;
        const shouldRun = effectiveMode === 'on' || (effectiveMode === 'auto' && isChristmasSeason());

        if (shouldRun && !this.running) {
            this._start();
        } else if (!shouldRun && this.running) {
            this._stop();
        }
    }

    _start() {
        if (this.running) return;
        this.running = true;

        this._mountCanvas();
        this._mountHeaderBadge();
        this._handleResize();
        this._initFlakes();
        this._seedInitialSnowdrifts();

        this.lastFrameTime = performance.now();
        this.rafId = requestAnimationFrame(this._boundFrame);

        // Re-sincronizar rectángulos cada 2.5s por si algún widget cambia de altura
        this.surfaceSyncTimer = setInterval(() => this._syncSurfaces(true), 2500);
    }

    _stop() {
        this.running = false;
        if (this.rafId) {
            cancelAnimationFrame(this.rafId);
            this.rafId = null;
        }
        if (this.surfaceSyncTimer) {
            clearInterval(this.surfaceSyncTimer);
            this.surfaceSyncTimer = null;
        }
        if (this.canvas && this.canvas.parentNode) {
            this.canvas.parentNode.removeChild(this.canvas);
        }
        if (this.badgeEl && this.badgeEl.parentNode) {
            this.badgeEl.parentNode.removeChild(this.badgeEl);
        }
        this.canvas = null;
        this.ctx = null;
        this.badgeEl = null;
        this.flakes = [];
        this.surfaces = [];
    }

    _mountCanvas() {
        if (this.canvas) return;
        const canvas = document.createElement('canvas');
        canvas.id = 'tpc-christmas-snow-canvas';
        canvas.setAttribute('aria-hidden', 'true');
        Object.assign(canvas.style, {
            position: 'fixed',
            inset: '0',
            width: '100vw',
            height: '100vh',
            pointerEvents: 'none',
            zIndex: '500',
            transition: 'opacity 0.6s ease'
        });
        document.body.appendChild(canvas);
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d', { alpha: true });
    }

    _mountHeaderBadge() {
        const headerRight = document.querySelector('.app-header .header-right');
        if (!headerRight || this.badgeEl) return;

        const year = new Date().getFullYear();
        const badge = document.createElement('div');
        badge.id = 'tpc-holiday-badge';
        badge.innerHTML = `
            <span style="display:inline-flex;align-items:center;gap:7px;padding:4px 12px;border-radius:9999px;
                background:rgba(13, 27, 40, 0.72);
                border:1px solid rgba(184, 143, 105, 0.28);
                box-shadow:0 4px 14px rgba(0,0,0,0.28);
                font-family:'Public Sans',sans-serif;
                font-size:0.72rem;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;
                color:#EDECE4;backdrop-filter:blur(10px);">
                <span style="color:#CFE4F7;font-size:0.85rem;line-height:1;">❄</span>
                <span style="color:#B88F69;">Felices Fiestas</span>
                <span style="color:rgba(237,236,228,0.45);">·</span>
                <span style="color:#EDECE4;opacity:0.9;">${year}</span>
            </span>
        `;
        headerRight.appendChild(badge);
        this.badgeEl = badge;
    }

    _handleResize() {
        if (!this.canvas || !this.ctx) return;
        this.dpr = Math.min(window.devicePixelRatio || 1, 2);
        this.width = window.innerWidth;
        this.height = window.innerHeight;
        this.canvas.width = Math.round(this.width * this.dpr);
        this.canvas.height = Math.round(this.height * this.dpr);
        this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        this._syncSurfaces(true);
    }

    _syncSurfaces(preserveSnow = true) {
        const prevMap = new Map();
        if (preserveSnow) {
            for (const s of this.surfaces) {
                prevMap.set(s.el, s);
            }
        }

        const nextSurfaces = [];
        const nodes = document.querySelectorAll(SURFACE_SELECTORS.join(','));

        nodes.forEach((el) => {
            const rect = el.getBoundingClientRect();
            if (rect.width < 40 || rect.height < 20) return;
            if (rect.top < 0 || rect.top > this.height) return;

            const style = window.getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) < 0.1) return;

            const radiusTopLeft = parseFloat(style.borderTopLeftRadius) || 0;
            const radiusTopRight = parseFloat(style.borderTopRightRadius) || 0;
            const isTicker = el.classList.contains('ticker-bar');

            // Inset horizontal ligero para que la nieve abrace la curva del borde superior
            const insetL = isTicker ? 0 : Math.min(radiusTopLeft * 0.42, 10);
            const insetR = isTicker ? 0 : Math.min(radiusTopRight * 0.42, 10);
            const left = rect.left + insetL;
            const right = rect.right - insetR;
            const span = Math.max(20, right - left);
            const cols = Math.max(8, Math.ceil(span / COL_STEP_PX));
            const maxH = isTicker ? TICKER_MAX_HEIGHT : MAX_SNOW_HEIGHT;

            const prev = prevMap.get(el);
            let heights;
            if (prev && prev.cols === cols) {
                heights = prev.heights;
            } else if (prev && prev.heights.length > 0) {
                heights = new Float32Array(cols);
                for (let i = 0; i < cols; i++) {
                    const srcIdx = Math.min(prev.heights.length - 1, Math.round((i / (cols - 1)) * (prev.heights.length - 1)));
                    heights[i] = Math.min(maxH, prev.heights[srcIdx]);
                }
            } else {
                heights = new Float32Array(cols);
            }

            nextSurfaces.push({
                el,
                isTicker,
                left,
                right,
                top: rect.top,
                span,
                cols,
                maxH,
                radius: Math.max(radiusTopLeft, radiusTopRight),
                heights,
                sparkles: prev ? prev.sparkles : this._createSurfaceSparkles(cols)
            });
        });

        this.surfaces = nextSurfaces;
    }

    _createSurfaceSparkles(cols) {
        const count = Math.max(2, Math.floor(cols / 28));
        const arr = [];
        for (let i = 0; i < count; i++) {
            arr.push({
                t: 0.08 + Math.random() * 0.84,
                phase: Math.random() * Math.PI * 2,
                speed: 0.8 + Math.random() * 1.4,
                warm: Math.random() < 0.25 // Toque sutil dorado champagne Palace
            });
        }
        return arr;
    }

    _seedInitialSnowdrifts() {
        // Semilla inicial delicada (~35%-50% de altura) para que se vea hermoso desde el segundo 0
        for (const s of this.surfaces) {
            const seedPhaseA = Math.random() * Math.PI * 2;
            const seedPhaseB = Math.random() * Math.PI * 2;
            for (let i = 0; i < s.cols; i++) {
                const u = i / (s.cols - 1);
                const edgeFade = s.isTicker ? 1 : Math.sin(Math.min(1, Math.max(0, u)) * Math.PI);
                const taper = s.isTicker ? 1 : Math.pow(edgeFade, 0.28);
                const wave =
                    0.55 +
                    0.22 * Math.sin(u * Math.PI * 5 + seedPhaseA) +
                    0.14 * Math.sin(u * Math.PI * 11 + seedPhaseB);
                s.heights[i] = Math.min(s.maxH * 0.55, s.maxH * 0.42 * wave * taper);
            }
        }
    }

    _initFlakes() {
        const areaFactor = Math.min(1.4, Math.max(0.75, (this.width * this.height) / (1920 * 1080)));
        const count = Math.round(BASE_FLAKE_COUNT * areaFactor);
        this.flakes = [];
        for (let i = 0; i < count; i++) {
            this.flakes.push(this._spawnFlake(true));
        }
    }

    _spawnFlake(randomY = false) {
        // 3 capas de profundidad: 0 = lejano/fino, 1 = medio, 2 = cercano/suave
        const r = Math.random();
        const layer = r < 0.52 ? 0 : (r < 0.86 ? 1 : 2);
        const radius = layer === 0
            ? (0.9 + Math.random() * 0.9)
            : layer === 1
                ? (1.5 + Math.random() * 1.1)
                : (2.2 + Math.random() * 1.3);
        const speedY = layer === 0
            ? (18 + Math.random() * 16)
            : layer === 1
                ? (30 + Math.random() * 20)
                : (42 + Math.random() * 22);
        const alpha = layer === 0
            ? (0.35 + Math.random() * 0.28)
            : layer === 1
                ? (0.58 + Math.random() * 0.28)
                : (0.72 + Math.random() * 0.24);

        return {
            x: Math.random() * this.width,
            y: randomY ? Math.random() * this.height : (-6 - Math.random() * 40),
            prevY: -10,
            r: radius,
            vy: speedY,
            vx: (Math.random() - 0.5) * 8,
            swayAmp: 6 + Math.random() * 12,
            swaySpeed: 0.45 + Math.random() * 0.75,
            phase: Math.random() * Math.PI * 2,
            alpha,
            layer,
            warmTint: Math.random() < 0.1 // 10% con destello champagne muy sutil
        };
    }

    _isObstructedByOverlay() {
        const takeover = document.getElementById('screen-takeover-overlay');
        if (takeover && takeover.classList.contains('active')) return true;
        const emergency = document.getElementById('emergency-overlay');
        if (emergency && emergency.classList.contains('active')) return true;
        return false;
    }

    _depositSnow(surface, x, amount) {
        const u = (x - surface.left) / surface.span;
        if (u < 0 || u > 1) return;

        const idx = Math.min(surface.cols - 1, Math.max(0, Math.round(u * (surface.cols - 1))));
        const edgeFade = surface.isTicker
            ? 1
            : Math.pow(Math.sin(Math.min(1, Math.max(0, u)) * Math.PI), 0.35);
        const localCap = surface.maxH * (0.28 + 0.72 * edgeFade);

        // Depósito suave en campana (columna central + vecinas inmediatas)
        const weights = [
            { d: -2, w: 0.16 },
            { d: -1, w: 0.55 },
            { d: 0,  w: 1.0  },
            { d: 1,  w: 0.55 },
            { d: 2,  w: 0.16 }
        ];

        for (const { d, w } of weights) {
            const k = idx + d;
            if (k >= 0 && k < surface.cols) {
                const next = surface.heights[k] + amount * w;
                surface.heights[k] = Math.min(localCap, next);
            }
        }
    }

    _relaxSnowdrifts() {
        // Relajación suave estilo avalancha + sublimación imperceptible para mantener forma viva 24/7
        for (const s of this.surfaces) {
            const h = s.heights;
            const n = s.cols;
            for (let i = 1; i < n - 1; i++) {
                const avg = (h[i - 1] + h[i] * 2 + h[i + 1]) * 0.25;
                h[i] += (avg - h[i]) * 0.04;
                // Sublimación ultra-lenta cerca del tope para que el manto respire y nunca quede plano/rígido
                if (h[i] > s.maxH * 0.72) {
                    h[i] -= 0.0012;
                }
            }
            if (!s.isTicker && n > 2) {
                h[0] *= 0.85;
                h[n - 1] *= 0.85;
            }
        }
    }

    _tick(ts) {
        if (!this.running) return;
        this.rafId = requestAnimationFrame(this._boundFrame);

        const dt = Math.min(0.05, Math.max(0.001, (ts - this.lastFrameTime) / 1000));
        this.lastFrameTime = ts;

        const obstructed = this._isObstructedByOverlay();
        if (this.canvas) {
            this.canvas.style.opacity = obstructed ? '0' : '1';
        }
        if (obstructed || document.hidden) return;

        const ctx = this.ctx;
        ctx.clearRect(0, 0, this.width, this.height);

        // Brisa global suave
        this.windPhase += dt * 0.22;
        const globalWind = Math.sin(this.windPhase) * 9;

        // 1. Actualizar y dibujar copos
        for (let i = 0; i < this.flakes.length; i++) {
            const f = this.flakes[i];
            f.prevY = f.y;
            f.phase += f.swaySpeed * dt;
            f.x += (f.vx + globalWind * (0.4 + f.layer * 0.3) + Math.sin(f.phase) * f.swayAmp) * dt;
            f.y += f.vy * dt;

            // Wrap horizontal
            if (f.x < -10) f.x = this.width + 10;
            if (f.x > this.width + 10) f.x = -10;

            // Colisión con el borde superior de cada superficie (sólo una fracción de copos aterriza
            // para que también siga cayendo nieve por el resto de la pantalla)
            let landed = false;
            if (f.layer <= 1 && f.y > 40) {
                for (let j = 0; j < this.surfaces.length; j++) {
                    const s = this.surfaces[j];
                    if (f.x >= s.left && f.x <= s.right) {
                        const hitY = s.top + 1;
                        if (f.prevY <= hitY && f.y >= hitY) {
                            // 42% se queda en el borde superior (ticker atrapa 85%)
                            const catchProb = s.isTicker ? 0.85 : 0.42;
                            if (Math.random() < catchProb) {
                                this._depositSnow(s, f.x, 0.22 + f.r * 0.14);
                                this.flakes[i] = this._spawnFlake(false);
                                landed = true;
                                break;
                            }
                        }
                    }
                }
            }
            if (landed) continue;

            if (f.y > this.height + 12) {
                this.flakes[i] = this._spawnFlake(false);
                continue;
            }

            // Dibujar copo
            ctx.beginPath();
            ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
            if (f.warmTint) {
                ctx.fillStyle = `rgba(246, 231, 206, ${f.alpha.toFixed(3)})`;
            } else if (f.layer === 2) {
                ctx.fillStyle = `rgba(235, 245, 255, ${f.alpha.toFixed(3)})`;
            } else {
                ctx.fillStyle = `rgba(255, 255, 255, ${f.alpha.toFixed(3)})`;
            }
            ctx.fill();
        }

        // 2. Relajar montañitas suavemente
        this._relaxSnowdrifts();

        // 3. Dibujar mantos de nieve acumulados sobre cada borde superior
        const timeSec = ts * 0.001;
        for (let j = 0; j < this.surfaces.length; j++) {
            this._drawSurfaceSnowdrift(ctx, this.surfaces[j], timeSec);
        }
    }

    _drawSurfaceSnowdrift(ctx, s, timeSec) {
        const h = s.heights;
        const n = s.cols;
        if (n < 3) return;

        const baseY = s.top + 1.5; // Se asienta justo sobre el borde superior de la tarjeta
        const stepX = s.span / (n - 1);

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(s.left, baseY);

        // Curva superior suave con puntos medios cuadráticos
        const firstY = baseY - h[0];
        ctx.lineTo(s.left, firstY);

        for (let i = 0; i < n - 1; i++) {
            const x0 = s.left + i * stepX;
            const y0 = baseY - h[i];
            const x1 = s.left + (i + 1) * stepX;
            const y1 = baseY - h[i + 1];
            const midX = (x0 + x1) * 0.5;
            const midY = (y0 + y1) * 0.5;
            ctx.quadraticCurveTo(x0, y0, midX, midY);
        }

        const lastX = s.left + (n - 1) * stepX;
        const lastY = baseY - h[n - 1];
        ctx.lineTo(lastX, lastY);

        // Base ligeramente curva hacia abajo (efecto de nieve abrazando el borde)
        ctx.lineTo(lastX, baseY);
        ctx.closePath();

        // Degradado vertical nieve pura -> marfil frío -> sombra glaciar en la base
        const grad = ctx.createLinearGradient(0, baseY - s.maxH, 0, baseY + 1);
        grad.addColorStop(0, 'rgba(255, 255, 255, 0.96)');
        grad.addColorStop(0.55, 'rgba(229, 240, 250, 0.92)');
        grad.addColorStop(1, 'rgba(182, 206, 228, 0.78)');

        ctx.shadowColor = 'rgba(195, 224, 255, 0.22)';
        ctx.shadowBlur = 6;
        ctx.shadowOffsetY = -1;
        ctx.fillStyle = grad;
        ctx.fill();

        // Borde superior iluminado (rim light lunar muy fino)
        ctx.shadowBlur = 0;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
        ctx.lineWidth = 0.85;
        ctx.stroke();

        // Micro-destellos discretos sobre la nieve (cristales de hielo + champagne)
        for (const sp of s.sparkles) {
            const colIdx = Math.min(n - 1, Math.max(0, Math.round(sp.t * (n - 1))));
            if (h[colIdx] < 2.2) continue;
            const twinkle = Math.pow(Math.max(0, Math.sin(timeSec * sp.speed + sp.phase)), 8);
            if (twinkle < 0.08) continue;

            const sx = s.left + colIdx * stepX;
            const sy = baseY - h[colIdx] * 0.65;
            ctx.beginPath();
            ctx.arc(sx, sy, 1.3 + twinkle * 0.9, 0, Math.PI * 2);
            ctx.fillStyle = sp.warm
                ? `rgba(245, 222, 185, ${(twinkle * 0.85).toFixed(3)})`
                : `rgba(255, 255, 255, ${(twinkle * 0.9).toFixed(3)})`;
            ctx.fill();
        }

        ctx.restore();
    }
}

export const christmasSnow = new ChristmasSnowEngine();
