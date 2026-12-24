// grinch-easter-egg.js — Guiño Navideño Temporal (Manos 3D del Grinch con Letreros) para TPC Broadcast
// Capa independiente (z-index: 520, pointer-events: none) sincronizada en vivo vía Firebase / admin.html.
// Cada aparición sostiene un letrero navideño con frases rotativas (editables desde Admin).
// Se oculta y pausa automáticamente ante cualquier Screen Takeover o Alerta de Emergencia / SASMEX.

const ASSETS = {
    arriba: './assets/grinch/letrero-arriba.webp',
    lateral: './assets/grinch/letrero-lateral.webp'
};

const POSES = ['arriba', 'lateral-der', 'lateral-izq'];

const DEFAULT_MESSAGES = [
    '¡A TRABAJAR! NO HAY NAVIDAD SIN PULSE',
    '¿YA ACTUALIZASTE PULSE… O ME ROBO LA POSADA?',
    'CERO VILLANCICOS HASTA CERRAR TU ODP',
    '¿SE VAN TEMPRANO? PRIMERO SUBAN A PULSE',
    'HOY NO HAY SANTA… SOLO ENTREGABLES',
    'MENOS PONCHE, MÁS PULSE'
];

const FREQ_RANGES_MS = {
    demo: [6500, 8500],
    frequent: [45000, 90000],
    subtle: [120000, 240000]
};

function getUrlOverride() {
    try {
        const params = new URLSearchParams(window.location.search);
        const val = (params.get('grinch') || '').toLowerCase();
        if (val === 'demo') return { mode: 'on', frequency: 'demo', instant: true };
        if (val === '1' || val === 'true' || val === 'on') return { mode: 'on', frequency: null, instant: true };
        if (val === '0' || val === 'false' || val === 'off') return { mode: 'off', frequency: null, instant: false };
    } catch (_) { /* noop */ }
    return null;
}

function isBlockedByOverlay() {
    const takeover = document.getElementById('screen-takeover-overlay');
    if (takeover && takeover.classList.contains('active')) return true;
    const emergency = document.getElementById('emergency-takeover-overlay');
    if (emergency && emergency.classList.contains('active')) return true;
    const celebration = document.getElementById('celebration-overlay');
    if (celebration && celebration.classList.contains('active')) return true;
    return false;
}

function rand(min, max) {
    return min + Math.random() * (max - min);
}

class GrinchEasterEggEngine {
    constructor() {
        this.mode = 'off';           // 'on' | 'off'
        this.frequency = 'frequent'; // 'frequent' | 'subtle' | 'demo'
        this.messages = [...DEFAULT_MESSAGES];
        this.running = false;
        this.layerEl = null;
        this.styleEl = null;
        this.nextTimer = null;
        this.activeCleanupTimer = null;
        this.poseIndex = 0;
        this.msgIndex = 0;
        this.lastTriggerAt = 0;
        this.preloaded = false;
    }

    init(initialMode = 'off', initialFrequency = 'frequent') {
        this.frequency = initialFrequency;
        this.setConfig({ mode: initialMode, frequency: initialFrequency });
    }

    setConfig({ mode, frequency, messages, triggerAt } = {}) {
        const urlOverride = getUrlOverride();

        if (mode === 'on' || mode === 'off') {
            this.mode = mode;
        }
        if (frequency && FREQ_RANGES_MS[frequency]) {
            this.frequency = frequency;
        }
        if (Array.isArray(messages)) {
            const clean = messages.map((m) => String(m || '').trim()).filter(Boolean);
            this.messages = clean.length > 0 ? clean : [...DEFAULT_MESSAGES];
        }

        const effectiveMode = urlOverride ? urlOverride.mode : this.mode;
        if (urlOverride && urlOverride.frequency) {
            this.frequency = urlOverride.frequency;
        }

        if (effectiveMode === 'on') {
            if (!this.running) {
                this._start(Boolean(urlOverride && urlOverride.instant));
            }
        } else if (this.running) {
            this._stop();
        }

        // Disparo manual inmediato desde admin.html ("Asomar ahora")
        const ts = Number(triggerAt) || 0;
        if (ts > this.lastTriggerAt) {
            const ageMs = Date.now() - ts;
            this.lastTriggerAt = ts;
            if (ageMs < 15000 && effectiveMode === 'on') {
                this.trigger();
            }
        }
    }

    _preloadAssets() {
        if (this.preloaded) return;
        this.preloaded = true;
        Object.values(ASSETS).forEach((src) => {
            const img = new Image();
            img.src = src;
        });
    }

    _injectStyles() {
        if (this.styleEl) return;
        const style = document.createElement('style');
        style.id = 'tpc-grinch-styles';
        style.textContent = `
            #tpc-grinch-layer {
                position: fixed;
                inset: 0;
                pointer-events: none;
                z-index: 520;
                overflow: hidden;
            }
            .grinch-prop {
                position: fixed;
                pointer-events: none;
                will-change: transform, opacity;
                filter: drop-shadow(0 20px 30px rgba(0, 0, 0, 0.72));
                user-select: none;
            }
            .grinch-prop img {
                display: block;
                width: 100%;
                height: auto;
            }
            .grinch-sign-text {
                position: absolute;
                display: flex;
                align-items: center;
                justify-content: center;
                text-align: center;
                padding: 4px 10px;
                box-sizing: border-box;
                font-family: 'Plus Jakarta Sans', 'Public Sans', system-ui, sans-serif;
                font-weight: 800;
                text-transform: uppercase;
                letter-spacing: 0.03em;
                line-height: 1.15;
                color: #1c2e1f;
                text-shadow: 0 1px 0 rgba(255, 252, 240, 0.75);
                overflow-wrap: break-word;
            }
            .grinch-sign-text .accent-word {
                color: #9b1c1c;
            }

            /* 1. Letrero colgado desde el borde superior (baja + balanceo + sube) */
            @keyframes grinchArribaAnim {
                0%   { transform: translateY(-106%) rotate(-1.5deg); }
                16%  { transform: translateY(-3%) rotate(2.2deg); }
                34%  { transform: translateY(-1%) rotate(-1.8deg); }
                54%  { transform: translateY(-2%) rotate(1.1deg); }
                78%  { transform: translateY(-2%) rotate(-0.4deg); }
                100% { transform: translateY(-108%) rotate(1.5deg); }
            }

            /* 2. Letrero entrando por el borde derecho */
            @keyframes grinchLatDerAnim {
                0%   { transform: translateX(106%) rotate(-3deg); }
                18%  { transform: translateX(2%) rotate(1.2deg); }
                34%  { transform: translateX(0%) rotate(-0.8deg); }
                80%  { transform: translateX(1%) rotate(0.3deg); }
                100% { transform: translateX(108%) rotate(3.5deg); }
            }

            /* 3. Letrero entrando por el borde izquierdo */
            @keyframes grinchLatIzqAnim {
                0%   { transform: translateX(-106%) rotate(3deg); }
                18%  { transform: translateX(-2%) rotate(-1.2deg); }
                34%  { transform: translateX(0%) rotate(0.8deg); }
                80%  { transform: translateX(-1%) rotate(-0.3deg); }
                100% { transform: translateX(-108%) rotate(-3.5deg); }
            }
        `;
        document.head.appendChild(style);
        this.styleEl = style;
    }

    _mountLayer() {
        if (this.layerEl) return;
        const div = document.createElement('div');
        div.id = 'tpc-grinch-layer';
        div.setAttribute('aria-hidden', 'true');
        document.body.appendChild(div);
        this.layerEl = div;
    }

    _start(instantFirst = false) {
        if (this.running) return;
        this.running = true;
        this._preloadAssets();
        this._injectStyles();
        this._mountLayer();

        const firstDelay = instantFirst ? 1500 : rand(12000, 25000);
        this._scheduleNext(firstDelay);
    }

    _stop() {
        this.running = false;
        this._clearTimers();
        this._clearActiveProp();
        if (this.layerEl && this.layerEl.parentNode) {
            this.layerEl.parentNode.removeChild(this.layerEl);
        }
        this.layerEl = null;
    }

    _clearTimers() {
        if (this.nextTimer) {
            clearTimeout(this.nextTimer);
            this.nextTimer = null;
        }
        if (this.activeCleanupTimer) {
            clearTimeout(this.activeCleanupTimer);
            this.activeCleanupTimer = null;
        }
    }

    _clearActiveProp() {
        if (this.layerEl) {
            this.layerEl.innerHTML = '';
        }
    }

    _scheduleNext(overrideMs = null) {
        if (!this.running) return;
        if (this.nextTimer) clearTimeout(this.nextTimer);
        const [minMs, maxMs] = FREQ_RANGES_MS[this.frequency] || FREQ_RANGES_MS.frequent;
        const delay = overrideMs !== null ? overrideMs : rand(minMs, maxMs);
        this.nextTimer = setTimeout(() => {
            this.trigger();
        }, delay);
    }

    _formatMessageHtml(text) {
        const escaped = String(text)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
        // Resaltar palabras clave (PULSE, ODP, NAVIDAD, TRABAJAR) en rojo navideño elegante
        return escaped.replace(/\b(PULSE|ODP|NAVIDAD|TRABAJAR|TRABAJEN)\b/gi, '<span class="accent-word">$1</span>');
    }

    trigger(forcedPose = null, forcedMessage = null) {
        if (!this.running || !this.layerEl) {
            if (!forcedPose) return;
            this._preloadAssets();
            this._injectStyles();
            this._mountLayer();
        }

        if (isBlockedByOverlay()) {
            this._clearActiveProp();
            this._scheduleNext(15000);
            return;
        }

        const pose = forcedPose || POSES[this.poseIndex % POSES.length];
        this.poseIndex += 1;

        const pool = this.messages.length > 0 ? this.messages : DEFAULT_MESSAGES;
        const message = forcedMessage || pool[this.msgIndex % pool.length];
        this.msgIndex += 1;

        this._clearActiveProp();
        if (this.activeCleanupTimer) clearTimeout(this.activeCleanupTimer);

        const durationMs = 5600; // Tiempo cómodo para leer el letrero completo

        if (pose === 'arriba') {
            this._spawnArriba(durationMs, message);
        } else if (pose === 'lateral-der') {
            this._spawnLateral('right', durationMs, message);
        } else {
            this._spawnLateral('left', durationMs, message);
        }

        const guardInterval = setInterval(() => {
            if (isBlockedByOverlay()) {
                clearInterval(guardInterval);
                this._clearActiveProp();
            }
        }, 300);

        this.activeCleanupTimer = setTimeout(() => {
            clearInterval(guardInterval);
            this._clearActiveProp();
            if (this.running) this._scheduleNext();
        }, durationMs + 150);
    }

    _spawnArriba(durationMs, message) {
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        // Casi toda la pantalla (aspect ratio de letrero-arriba.webp ≈ 960x660 -> 0.6875)
        const maxByHeight = (vh * 0.88) / 0.6875;
        const width = Math.round(Math.min(vw * 0.82, maxByHeight));

        const baseLeft = (vw - width) / 2;
        const jitter = Math.min(vw * 0.04, Math.max(0, baseLeft - 16));
        const leftPx = Math.max(16, Math.min(vw - width - 16, baseLeft + rand(-jitter, jitter)));

        const wrap = document.createElement('div');
        wrap.className = 'grinch-prop';
        wrap.style.top = '0px';
        wrap.style.left = `${Math.round(leftPx)}px`;
        wrap.style.width = `${width}px`;
        wrap.style.transformOrigin = 'top center';
        wrap.style.animation = `grinchArribaAnim ${durationMs}ms cubic-bezier(0.22, 1, 0.36, 1) forwards`;

        const img = document.createElement('img');
        img.src = ASSETS.arriba;
        img.alt = '';
        wrap.appendChild(img);

        const textBox = document.createElement('div');
        textBox.className = 'grinch-sign-text';
        // Área exacta del pergamino en letrero-arriba.webp
        textBox.style.left = '11%';
        textBox.style.width = '78%';
        textBox.style.top = '61%';
        textBox.style.height = '31%';
        textBox.style.fontSize = `${Math.round(Math.max(22, Math.min(56, width * 0.044)))}px`;
        textBox.innerHTML = `<span>${this._formatMessageHtml(message)}</span>`;
        wrap.appendChild(textBox);

        this.layerEl.appendChild(wrap);
    }

    _spawnLateral(side, durationMs, message) {
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        // Casi toda la pantalla (aspect ratio de letrero-lateral.webp ≈ 1020x680 -> 0.6667)
        const maxByHeight = (vh * 0.88) / 0.6667;
        const width = Math.round(Math.min(vw * 0.88, maxByHeight));
        const estHeight = width * 0.6667;

        // Centrado verticalmente para que quepa completo en pantalla
        const topPx = Math.max(12, Math.round((vh - estHeight) / 2));

        const wrap = document.createElement('div');
        wrap.className = 'grinch-prop';
        wrap.style.top = `${topPx}px`;
        wrap.style.width = `${width}px`;

        const img = document.createElement('img');
        img.src = ASSETS.lateral;
        img.alt = '';

        const textBox = document.createElement('div');
        textBox.className = 'grinch-sign-text';
        textBox.style.top = '17%';
        textBox.style.height = '29%';
        textBox.style.width = '62%';
        textBox.style.fontSize = `${Math.round(Math.max(22, Math.min(54, width * 0.037)))}px`;
        textBox.innerHTML = `<span>${this._formatMessageHtml(message)}</span>`;

        if (side === 'right') {
            wrap.style.right = '0px';
            wrap.style.transformOrigin = 'right center';
            wrap.style.animation = `grinchLatDerAnim ${durationMs}ms cubic-bezier(0.22, 1, 0.36, 1) forwards`;
            textBox.style.left = '5%';
        } else {
            wrap.style.left = '0px';
            wrap.style.transformOrigin = 'left center';
            wrap.style.animation = `grinchLatIzqAnim ${durationMs}ms cubic-bezier(0.22, 1, 0.36, 1) forwards`;
            // Espejear solo la imagen para que el brazo salga de la izquierda y el texto quede al derecho
            img.style.transform = 'scaleX(-1)';
            textBox.style.left = '33%';
        }

        wrap.appendChild(img);
        wrap.appendChild(textBox);
        this.layerEl.appendChild(wrap);
    }
}

export const grinchEgg = new GrinchEasterEggEngine();
export { DEFAULT_MESSAGES as GRINCH_DEFAULT_MESSAGES };
window.grinchEgg = grinchEgg;
