// screen-takeover.js — Módulo compartido para Proyección Temporal / Prueba de Pantalla (Broadcast TV)
import { app } from './firebase-config.js';
import { doc, getDoc, setDoc, deleteDoc } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";
import { getStorage, ref as storageRef, uploadBytesResumable, getDownloadURL } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-storage.js";

const TAKEOVER_IMG_DOC = "screen_test_active";
const TAKEOVER_CHUNK_PREFIX = "screen_test_chunk_";
const MAX_FIRESTORE_DOC_CHARS = 700_000; // Margen seguro bajo límite 1MB de Firestore
const MAX_FALLBACK_VIDEO_BYTES = 3.5 * 1024 * 1024; // ~3.5 MB para fallback chunked en Firestore

/**
 * Optimiza una imagen en el navegador para proyección nítida en TV 1080p/4K
 * respetando el límite de Firestore (< 700KB en base64).
 */
export function compressImageForTakeover(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("No se pudo leer el archivo de imagen."));
        reader.onload = (e) => {
            const img = new Image();
            img.onerror = () => reject(new Error("El archivo no es una imagen válida."));
            img.onload = () => {
                const naturalWidth = img.width;
                const naturalHeight = img.height;
                const isVertical = naturalHeight > naturalWidth;

                const canvas = document.createElement('canvas');
                let width = naturalWidth;
                let height = naturalHeight;
                const maxDim = 2560;

                if (width > maxDim || height > maxDim) {
                    if (width > height) {
                        height = Math.round((height * maxDim) / width);
                        width = maxDim;
                    } else {
                        width = Math.round((width * maxDim) / height);
                        height = maxDim;
                    }
                }

                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                ctx.fillStyle = '#000000';
                ctx.fillRect(0, 0, width, height);
                ctx.drawImage(img, 0, 0, width, height);

                let quality = 0.88;
                let dataUrl = canvas.toDataURL('image/jpeg', quality);

                // Reducir calidad progresivamente si supera 700KB en base64
                while (dataUrl.length > MAX_FIRESTORE_DOC_CHARS && quality > 0.45) {
                    quality -= 0.08;
                    dataUrl = canvas.toDataURL('image/jpeg', quality);
                }

                // Si aún pesa demasiado, bajar ligeramente resolución a 1920px
                if (dataUrl.length > MAX_FIRESTORE_DOC_CHARS && Math.max(width, height) > 1920) {
                    const scale = 1920 / Math.max(width, height);
                    canvas.width = Math.round(width * scale);
                    canvas.height = Math.round(height * scale);
                    const ctx2 = canvas.getContext('2d');
                    ctx2.fillStyle = '#000000';
                    ctx2.fillRect(0, 0, canvas.width, canvas.height);
                    ctx2.drawImage(img, 0, 0, canvas.width, canvas.height);
                    dataUrl = canvas.toDataURL('image/jpeg', 0.78);
                }

                const approxKb = Math.round((dataUrl.length * 0.75) / 1024);
                resolve({
                    dataUrl,
                    width: canvas.width,
                    height: canvas.height,
                    naturalWidth,
                    naturalHeight,
                    isVertical,
                    approxKb
                });
            };
            img.src = e.target.result;
        };
        reader.readAsDataURL(file);
    });
}

/**
 * Normaliza una URL pegada por el usuario y detecta el mejor modo de renderizado en TV.
 */
export function normalizeMediaUrl(rawUrl, muted = true) {
    const trimmed = (rawUrl || '').trim();
    if (!trimmed) throw new Error("Ingresa una URL válida.");

    let urlStr = trimmed;
    if (!/^https?:\/\//i.test(urlStr)) {
        urlStr = 'https://' + urlStr;
    }

    let parsed;
    try {
        parsed = new URL(urlStr);
    } catch {
        throw new Error("El formato de la URL no es válido.");
    }

    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.toLowerCase();

    // 1. Imagen directa
    if (/\.(jpg|jpeg|png|webp|gif|svg|avif)$/i.test(path)) {
        return { renderKind: 'image', url: urlStr, label: parsed.pathname.split('/').pop() || host };
    }

    // 2. Video directo
    if (/\.(mp4|webm|mov|m4v|ogg)$/i.test(path)) {
        return { renderKind: 'video', url: urlStr, label: parsed.pathname.split('/').pop() || host };
    }

    // 3. YouTube (watch, youtu.be, shorts, embed)
    let ytId = null;
    if (host.includes('youtu.be')) {
        ytId = parsed.pathname.replace('/', '').split('/')[0];
    } else if (host.includes('youtube.com')) {
        if (parsed.searchParams.get('v')) {
            ytId = parsed.searchParams.get('v');
        } else if (parsed.pathname.startsWith('/shorts/')) {
            ytId = parsed.pathname.split('/shorts/')[1]?.split('/')[0];
        } else if (parsed.pathname.startsWith('/embed/')) {
            ytId = parsed.pathname.split('/embed/')[1]?.split('/')[0];
        }
    }
    if (ytId) {
        const muteParam = muted ? '1' : '0';
        return {
            renderKind: 'iframe',
            url: `https://www.youtube.com/embed/${ytId}?autoplay=1&mute=${muteParam}&loop=1&playlist=${ytId}&controls=0&rel=0&modestbranding=1&playsinline=1`,
            label: `YouTube (${ytId})`
        };
    }

    // 4. Vimeo
    if (host.includes('vimeo.com')) {
        const match = parsed.pathname.match(/\/(\d+)/);
        if (match) {
            const muteParam = muted ? '1' : '0';
            return {
                renderKind: 'iframe',
                url: `https://player.vimeo.com/video/${match[1]}?autoplay=1&loop=1&muted=${muteParam}&background=1`,
                label: `Vimeo (${match[1]})`
            };
        }
    }

    // 5. Figma (prototipos o archivos)
    if (host.includes('figma.com') && !path.startsWith('/embed')) {
        return {
            renderKind: 'iframe',
            url: `https://www.figma.com/embed?embed_host=share&url=${encodeURIComponent(urlStr)}`,
            label: 'Prototipo Figma'
        };
    }

    // 6. Cualquier otra web / presentación / Canva / Google Slides
    return {
        renderKind: 'iframe',
        url: urlStr,
        label: host
    };
}

/**
 * Sube un archivo de video a Firebase Storage (con progreso) y si Storage no está
 * habilitado o bloqueado por reglas, intenta fallback chunked en Firestore para videos <= 3.5MB.
 */
async function uploadVideoPayload(db, file, takeoverId, onProgress) {
    // Intento 1: Firebase Storage (soporta videos grandes en 1080p)
    try {
        const storage = getStorage(app);
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
        const fileRef = storageRef(storage, `screen_tests/${takeoverId}_${safeName}`);

        const downloadUrl = await new Promise((resolve, reject) => {
            const task = uploadBytesResumable(fileRef, file, {
                contentType: file.type || 'video/mp4'
            });

            // Timeout de seguridad si Storage no responde rápido por reglas/CORS
            const stallTimer = setTimeout(() => {
                try { task.cancel(); } catch {}
                reject(new Error("TIMEOUT_STORAGE"));
            }, 18000);

            task.on(
                'state_changed',
                (snap) => {
                    if (snap.totalBytes > 0) {
                        clearTimeout(stallTimer);
                        const pct = Math.round((snap.bytesTransferred / snap.totalBytes) * 100);
                        if (onProgress) onProgress(`Subiendo video... ${pct}%`);
                    }
                },
                (err) => {
                    clearTimeout(stallTimer);
                    reject(err);
                },
                async () => {
                    clearTimeout(stallTimer);
                    try {
                        const url = await getDownloadURL(task.snapshot.ref);
                        resolve(url);
                    } catch (e) {
                        reject(e);
                    }
                }
            );
        });

        return { storageMode: 'storage', url: downloadUrl, chunkCount: 0 };
    } catch (storageErr) {
        console.warn("[ScreenTakeover] Firebase Storage no disponible, intentando fallback Firestore:", storageErr?.message || storageErr);
    }

    // Intento 2: Fallback chunked en Firestore para clips cortos (<= 3.5 MB)
    if (file.size > MAX_FALLBACK_VIDEO_BYTES) {
        throw new Error(
            `El video pesa ${(file.size / (1024 * 1024)).toFixed(1)} MB y Firebase Storage no aceptó la subida directa. ` +
            `Para videos mayores a 3.5 MB, súbelo a YouTube/Vimeo o usa la pestaña "URL / Link" con el enlace directo.`
        );
    }

    if (onProgress) onProgress("Preparando video para TV...");
    const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("No se pudo leer el archivo de video."));
        reader.onload = (e) => resolve(e.target.result);
        reader.readAsDataURL(file);
    });

    const chunkSize = 600_000;
    const totalChunks = Math.ceil(dataUrl.length / chunkSize);

    for (let i = 0; i < totalChunks; i++) {
        if (onProgress) onProgress(`Enviando bloque ${i + 1}/${totalChunks}...`);
        const part = dataUrl.slice(i * chunkSize, (i + 1) * chunkSize);
        await setDoc(doc(db, "projects/broadcast_gallery/images", `${TAKEOVER_CHUNK_PREFIX}${i}`), {
            id: takeoverId,
            index: i,
            part,
            createdAt: Date.now()
        });
    }

    return { storageMode: 'firestore_chunks', url: '', chunkCount: totalChunks };
}

/**
 * Inicia una proyección temporal full-screen en todas las pantallas Broadcast.
 */
export async function startScreenTakeover({
    db,
    docRef,
    mediaType,        // 'image' | 'video' | 'url'
    imageDataUrl,     // si mediaType === 'image'
    videoFile,        // si mediaType === 'video'
    rawUrl,           // si mediaType === 'url'
    orientation,      // 'horizontal' | 'vertical' | 'vertical_rot90' | 'vertical_rot270'
    fit,              // 'contain' | 'cover'
    muted,            // boolean
    durationMinutes,  // number (ej. 2, 5, 10, 15, 30)
    startedBy,        // string
    label,            // string
    onProgress
}) {
    if (!db || !docRef) throw new Error("Firebase no está conectado.");

    const takeoverId = `st_${Date.now()}`;
    const durationMs = Math.max(1, Number(durationMinutes) || 5) * 60 * 1000;
    const startedAt = Date.now();
    const expiresAt = startedAt + durationMs;

    let renderKind = mediaType;
    let storageMode = 'url';
    let finalUrl = '';
    let chunkCount = 0;
    let finalLabel = label || '';

    if (mediaType === 'image') {
        if (!imageDataUrl) throw new Error("Selecciona una imagen primero.");
        if (onProgress) onProgress("Enviando imagen a la pantalla...");
        await setDoc(doc(db, "projects/broadcast_gallery/images", TAKEOVER_IMG_DOC), {
            id: takeoverId,
            dataUrl: imageDataUrl,
            createdAt: startedAt
        });
        renderKind = 'image';
        storageMode = 'firestore';
    } else if (mediaType === 'video') {
        if (!videoFile) throw new Error("Selecciona un archivo de video primero.");
        const uploaded = await uploadVideoPayload(db, videoFile, takeoverId, onProgress);
        renderKind = 'video';
        storageMode = uploaded.storageMode;
        finalUrl = uploaded.url;
        chunkCount = uploaded.chunkCount;
        if (!finalLabel) finalLabel = videoFile.name;
    } else if (mediaType === 'url') {
        const normalized = normalizeMediaUrl(rawUrl, muted);
        renderKind = normalized.renderKind;
        storageMode = 'url';
        finalUrl = normalized.url;
        if (!finalLabel) finalLabel = normalized.label;
    } else {
        throw new Error("Tipo de contenido no soportado.");
    }

    if (onProgress) onProgress("Activando pantalla en vivo...");

    const takeoverPayload = {
        active: true,
        id: takeoverId,
        mediaType,
        renderKind,
        storageMode,
        url: finalUrl,
        chunkCount,
        orientation: orientation || 'horizontal',
        fit: fit || 'contain',
        muted: muted !== false,
        startedBy: (startedBy || 'Equipo Diseño').trim(),
        label: finalLabel || 'Prueba de pantalla',
        startedAt,
        durationMinutes: Math.max(1, Number(durationMinutes) || 5),
        expiresAt
    };

    await setDoc(docRef, { screenTakeover: takeoverPayload }, { merge: true });
    return takeoverPayload;
}

/**
 * Extiende el tiempo restante de una proyección activa.
 */
export async function extendScreenTakeover({ docRef, currentTakeover, extraMinutes = 5 }) {
    if (!docRef || !currentTakeover || !currentTakeover.active) return;
    const baseTime = Math.max(Date.now(), Number(currentTakeover.expiresAt) || Date.now());
    const newExpiresAt = baseTime + (extraMinutes * 60 * 1000);
    await setDoc(docRef, {
        screenTakeover: {
            ...currentTakeover,
            expiresAt: newExpiresAt,
            durationMinutes: (currentTakeover.durationMinutes || 0) + extraMinutes
        }
    }, { merge: true });
}

/**
 * Detiene inmediatamente la proyección temporal y devuelve las TVs al Broadcast normal.
 */
export async function stopScreenTakeover({ db, docRef }) {
    if (!docRef) return;
    await setDoc(docRef, {
        screenTakeover: {
            active: false,
            stoppedAt: Date.now()
        }
    }, { merge: true });

    // Limpieza silenciosa del documento temporal de imagen en Firestore
    if (db) {
        deleteDoc(doc(db, "projects/broadcast_gallery/images", TAKEOVER_IMG_DOC)).catch(() => {});
    }
}

/**
 * Hidrata el origen multimedia real (dataUrl o URL) para que index.html lo proyecte.
 */
export async function loadTakeoverMediaSource(db, takeover) {
    if (!takeover) return null;

    if (takeover.storageMode === 'url' || takeover.storageMode === 'storage') {
        return takeover.url || null;
    }

    if (takeover.storageMode === 'firestore') {
        const snap = await getDoc(doc(db, "projects/broadcast_gallery/images", TAKEOVER_IMG_DOC));
        if (snap.exists()) {
            return snap.data().dataUrl || null;
        }
        return null;
    }

    if (takeover.storageMode === 'firestore_chunks' && takeover.chunkCount > 0) {
        const parts = [];
        for (let i = 0; i < takeover.chunkCount; i++) {
            const snap = await getDoc(doc(db, "projects/broadcast_gallery/images", `${TAKEOVER_CHUNK_PREFIX}${i}`));
            if (!snap.exists()) return null;
            parts.push(snap.data().part || '');
        }
        return parts.join('');
    }

    return null;
}

/**
 * Formatea milisegundos restantes en MM:SS para los paneles de control.
 */
export function formatRemainingTime(expiresAt) {
    const diff = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
    const mins = Math.floor(diff / 60);
    const secs = diff % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
