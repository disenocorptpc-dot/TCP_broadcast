// grinch-easter-egg.js — Guiño Navideño Temporal (Manos 3D del Grinch con Letreros) para TPC Broadcast
// Capa independiente (z-index: 520, pointer-events: none) sincronizada en vivo vía Firebase / admin.html.
// Cada aparición sostiene un letrero navideño con frases rotativas (editables desde Admin).
// Se oculta y pausa automáticamente ante cualquier Screen Takeover o Alerta de Emergencia / SASMEX.

const ASSETS = {
    arriba: './assets/grinch/letrero-arriba.webp',
    lateral: './assets/grinch/letrero-lateral.webp',
    enchufe: './assets/grinch/apagon-enchufe.webp'
};

const FINALE_555_CONFIG = {
    hour: 17,
    minute: 55,
    durationMs: 300000, // 5 minutos completos (5:55 PM -> 6:00 PM)
    badge: '⚡ 5:55 PM · SEÑAL INTERRUMPIDA',
    titlePre: '¡FELIZ ',
    titleAccent: 'NO',
    titlePost: ' NAVIDAD!',
    subtitle: 'Oficina desconectada · Ya váyanse a disfrutar la noche.'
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
        const test555 = (params.get('grinch555') || '').toLowerCase();
        if (test555 === '1' || test555 === 'true' || test555 === 'on') {
            return { mode: 'on', frequency: null, instant: false, test555: true };
        }
        const val = (params.get('grinch') || '').toLowerCase();
        if (val === 'demo') return { mode: 'on', frequency: 'demo', instant: true, test555: false };
        if (val === '1' || val === 'true' || val === 'on') return { mode: 'on', frequency: null, instant: true, test555: false };
        if (val === '0' || val === 'false' || val === 'off') return { mode: 'off', frequency: null, instant: false, test555: false };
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
        this.lastFinaleTriggerAt = 0;
        this.preloaded = false;
        this.finaleActive = false;
        this.finaleClockTimer = null;
        this.finaleEl = null;
        this.finaleCleanupTimer = null;
    }

    init(initialMode = 'off', initialFrequency = 'frequent') {
        this.frequency = initialFrequency;
        this.setConfig({ mode: initialMode, frequency: initialFrequency });
    }

    setConfig({ mode, frequency, messages, triggerAt, finale555At } = {}) {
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
            if (urlOverride && urlOverride.test555 && !this._test555Scheduled) {
                this._test555Scheduled = true;
                setTimeout(() => this.triggerFinale555(), 1800);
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

        // Disparo manual de respaldo del Apagón 5:55 PM desde admin.html
        const fts = Number(finale555At) || 0;
        if (fts > this.lastFinaleTriggerAt) {
            const ageMs = Date.now() - fts;
            this.lastFinaleTriggerAt = fts;
            if (ageMs < 20000) {
                this.triggerFinale555();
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

            /* === CIERRE ESPECIAL 5:55 PM — EL APAGÓN DEL ENCHUFE (5 MINUTOS) === */
            #tpc-grinch-finale {
                position: fixed;
                inset: 0;
                z-index: 620;
                pointer-events: none;
                overflow: hidden;
                display: flex;
                align-items: center;
                justify-content: center;
                transition: opacity 1.2s ease;
            }
            #tpc-grinch-finale.fading-out {
                opacity: 0;
            }
            .grinch-blackout-bg {
                position: absolute;
                inset: 0;
                background: #000000;
                opacity: 0;
                animation: grinchFlickerBlackout 2.8s linear forwards;
            }
            @keyframes grinchFlickerBlackout {
                0%    { opacity: 0; }
                5%    { opacity: 0.96; }
                9%    { opacity: 0.08; }
                15%   { opacity: 0.98; }
                20%   { opacity: 0.15; }
                25%   { opacity: 0.95; }
                30%   { opacity: 0.04; }
                38%   { opacity: 0.98; }
                44%   { opacity: 0.22; }
                50%   { opacity: 1; }
                56%   { opacity: 0.12; }
                63%   { opacity: 1; }
                69%   { opacity: 0.35; }
                75%   { opacity: 1; }
                81%   { opacity: 0.18; }
                88%   { opacity: 1; }
                100%  { opacity: 1; }
            }
            .grinch-finale-stage {
                position: relative;
                width: 100vw;
                height: 100vh;
                display: flex;
                align-items: center;
                justify-content: flex-end;
                padding: 4vw 6vw;
                box-sizing: border-box;
            }
            .grinch-finale-hand {
                position: absolute;
                left: -2vw;
                bottom: -3vh;
                width: min(56vw, 84vh);
                max-width: 960px;
                transform-origin: bottom left;
                filter: drop-shadow(0 28px 50px rgba(0, 0, 0, 0.95));
                opacity: 0;
                animation:
                    grinchPlugEnter 1.3s cubic-bezier(0.22, 1, 0.36, 1) 3.0s forwards,
                    grinchPlugFloat 6.5s ease-in-out 4.3s infinite;
            }
            .grinch-finale-hand img {
                display: block;
                width: 100%;
                height: auto;
            }
            @keyframes grinchPlugEnter {
                0%   { transform: translate(-42%, 46%) rotate(-12deg) scale(0.92); opacity: 0; }
                100% { transform: translate(0%, 0%) rotate(0deg) scale(1); opacity: 1; }
            }
            @keyframes grinchPlugFloat {
                0%   { transform: translate(0%, 0%) rotate(0deg) scale(1); }
                35%  { transform: translate(1.0%, -1.4%) rotate(-1.1deg) scale(1.008); }
                70%  { transform: translate(0.2%, 0.8%) rotate(1.1deg) scale(1); }
                100% { transform: translate(0%, 0%) rotate(0deg) scale(1); }
            }
            .grinch-plug-sparks {
                position: absolute;
                left: 59%;
                top: 76%;
                width: 120px;
                height: 120px;
                pointer-events: none;
            }
            .grinch-spark {
                position: absolute;
                width: 7px;
                height: 7px;
                border-radius: 50%;
                background: #fde68a;
                box-shadow: 0 0 14px 4px rgba(251, 191, 36, 0.9);
                opacity: 0;
                animation: grinchSparkPop 1.6s ease-out infinite;
            }
            .grinch-spark:nth-child(1) { left: 40%; top: 35%; animation-delay: 0.1s; --dx: -36px; --dy: -24px; }
            .grinch-spark:nth-child(2) { left: 50%; top: 45%; animation-delay: 0.55s; --dx: 42px; --dy: -18px; }
            .grinch-spark:nth-child(3) { left: 45%; top: 55%; animation-delay: 0.95s; --dx: 28px; --dy: 38px; }
            .grinch-spark:nth-child(4) { left: 38%; top: 50%; animation-delay: 1.25s; --dx: -32px; --dy: 32px; }
            @keyframes grinchSparkPop {
                0%   { transform: translate(0, 0) scale(0.4); opacity: 0; }
                20%  { opacity: 1; }
                100% { transform: translate(var(--dx), var(--dy)) scale(0); opacity: 0; }
            }
            .grinch-finale-copy {
                position: relative;
                z-index: 2;
                max-width: 48vw;
                text-align: right;
                display: flex;
                flex-direction: column;
                align-items: flex-end;
                gap: 18px;
                opacity: 0;
                animation: grinchFinaleCopyEnter 1.1s cubic-bezier(0.22, 1, 0.36, 1) 3.7s forwards;
            }
            @keyframes grinchFinaleCopyEnter {
                0%   { transform: translateY(28px); opacity: 0; }
                100% { transform: translateY(0); opacity: 1; }
            }
            .grinch-finale-badge {
                display: inline-flex;
                align-items: center;
                gap: 8px;
                padding: 8px 18px;
                border-radius: 9999px;
                background: rgba(184, 143, 105, 0.14);
                border: 1px solid rgba(184, 143, 105, 0.45);
                color: #e6c6a2;
                font-family: 'JetBrains Mono', 'Plus Jakarta Sans', monospace;
                font-size: clamp(0.85rem, 1.2vw, 1.15rem);
                font-weight: 700;
                letter-spacing: 0.14em;
                text-transform: uppercase;
            }
            .grinch-finale-title {
                margin: 0;
                font-family: 'Plus Jakarta Sans', 'Public Sans', system-ui, sans-serif;
                font-size: clamp(3rem, 6.2vw, 6.4rem);
                font-weight: 900;
                line-height: 0.98;
                letter-spacing: -0.02em;
                color: #f8f6ef;
                text-shadow: 0 12px 38px rgba(0, 0, 0, 0.85);
            }
            .grinch-finale-title .no-accent {
                color: #84cc16;
                text-shadow: 0 0 32px rgba(132, 204, 22, 0.55), 0 10px 30px rgba(0, 0, 0, 0.85);
            }
            .grinch-finale-sub {
                margin: 0;
                font-family: 'Plus Jakarta Sans', 'Public Sans', system-ui, sans-serif;
                font-size: clamp(1.15rem, 2.0vw, 2.05rem);
                font-weight: 500;
                line-height: 1.35;
                color: rgba(237, 236, 228, 0.86);
                max-width: 36ch;
            }
            .grinch-finale-divider {
                width: 96px;
                height: 3px;
                border-radius: 999px;
                background: linear-gradient(90deg, transparent, #B88F69);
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
        this._startFinaleClock();
    }

    _stop() {
        this.running = false;
        this._clearTimers();
        this._stopFinaleClock();
        this._clearFinale();
        this._clearActiveProp();
        if (this.layerEl && this.layerEl.parentNode) {
            this.layerEl.parentNode.removeChild(this.layerEl);
        }
        this.layerEl = null;
    }

    _startFinaleClock() {
        if (this.finaleClockTimer) return;
        this.finaleClockTimer = setInterval(() => {
            if (!this.running || this.finaleActive) return;
            const now = new Date();
            // Solo dispara automáticamente hoy 24 de diciembre a las 17:55 (hora local de la TV)
            if (
                now.getMonth() === 11 &&
                now.getDate() === 24 &&
                now.getHours() === FINALE_555_CONFIG.hour &&
                now.getMinutes() === FINALE_555_CONFIG.minute
            ) {
                const key = `tpc_grinch_555_${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
                try {
                    if (sessionStorage.getItem(key)) return;
                    sessionStorage.setItem(key, '1');
                } catch (_) { /* noop */ }
                this.triggerFinale555();
            }
        }, 1000);
    }

    _stopFinaleClock() {
        if (this.finaleClockTimer) {
            clearInterval(this.finaleClockTimer);
            this.finaleClockTimer = null;
        }
    }

    _clearFinale() {
        this.finaleActive = false;
        if (this.finaleCleanupTimer) {
            clearTimeout(this.finaleCleanupTimer);
            this.finaleCleanupTimer = null;
        }
        if (this.finaleEl && this.finaleEl.parentNode) {
            this.finaleEl.parentNode.removeChild(this.finaleEl);
        }
        this.finaleEl = null;
    }

    triggerFinale555() {
        if (isBlockedByOverlay()) return;
        this._preloadAssets();
        this._injectStyles();
        this._clearActiveProp();
        this._clearFinale();

        this.finaleActive = true;
        const durationMs = FINALE_555_CONFIG.durationMs;

        const root = document.createElement('div');
        root.id = 'tpc-grinch-finale';
        root.setAttribute('aria-hidden', 'true');
        root.innerHTML = `
            <div class="grinch-blackout-bg"></div>
            <div class="grinch-finale-stage">
                <div class="grinch-finale-hand">
                    <img src="${ASSETS.enchufe}" alt="">
                    <div class="grinch-plug-sparks">
                        <span class="grinch-spark"></span>
                        <span class="grinch-spark"></span>
                        <span class="grinch-spark"></span>
                        <span class="grinch-spark"></span>
                    </div>
                </div>
                <div class="grinch-finale-copy">
                    <div class="grinch-finale-badge">${FINALE_555_CONFIG.badge}</div>
                    <h1 class="grinch-finale-title">${FINALE_555_CONFIG.titlePre}<span class="no-accent">${FINALE_555_CONFIG.titleAccent}</span>${FINALE_555_CONFIG.titlePost}</h1>
                    <div class="grinch-finale-divider"></div>
                    <p class="grinch-finale-sub">${FINALE_555_CONFIG.subtitle}</p>
                </div>
            </div>
        `;
        document.body.appendChild(root);
        this.finaleEl = root;

        const guard = setInterval(() => {
            if (isBlockedByOverlay()) {
                clearInterval(guard);
                this._clearFinale();
            }
        }, 300);

        this.finaleCleanupTimer = setTimeout(() => {
            clearInterval(guard);
            if (this.finaleEl) {
                this.finaleEl.classList.add('fading-out');
                setTimeout(() => {
                    this._clearFinale();
                    if (this.running) this._scheduleNext();
                }, 1300);
            } else {
                this._clearFinale();
                if (this.running) this._scheduleNext();
            }
        }, durationMs);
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

        if (isBlockedByOverlay() || this.finaleActive) {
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
