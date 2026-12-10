// WebGL-deteksjon og robust oppretting av THREE.WebGLRenderer med WebGL 1-støtte.
//
// three.js fjernet WebGL 1-støtten i r163. PrintManager er derfor låst til three 0.162.0
// slik at eldre maskiner (f.eks. eldre macOS / Chrome uten WebGL 2) fortsatt får 3D-visning.
import * as THREE from 'three';

export type WebGLTier = 'webgl2' | 'webgl1' | 'none';

export interface WebGLSupport {
    tier: WebGLTier;
    reason?: string;
}

const LEGACY_MAX_PIXEL_RATIO = 2;
let cached: WebGLSupport | null = null;

export function detectWebGL(): WebGLSupport {
    if (cached) return cached;
    if (typeof document === 'undefined') {
        return { tier: 'none', reason: 'ingen DOM (server-rendering)' };
    }

    const canvas = document.createElement('canvas');
    let reason: string | undefined;
    const onError = (ev: Event) => {
        const msg = (ev as { statusMessage?: string }).statusMessage;
        if (msg) reason = String(msg).trim();
    };
    canvas.addEventListener('webglcontextcreationerror', onError);

    let tier: WebGLTier = 'none';
    let ctx: WebGLRenderingContext | WebGL2RenderingContext | null = null;
    try {
        ctx = canvas.getContext('webgl2');
        if (ctx) {
            tier = 'webgl2';
        } else {
            ctx = (canvas.getContext('webgl') ??
                canvas.getContext('experimental-webgl')) as WebGLRenderingContext | null;
            if (ctx) tier = 'webgl1';
        }
    } catch (err) {
        reason ??= err instanceof Error ? err.message : String(err);
    }

    canvas.removeEventListener('webglcontextcreationerror', onError);
    (ctx?.getExtension('WEBGL_lose_context') as { loseContext?: () => void } | null)?.loseContext?.();

    cached = tier === 'webgl2' ? { tier } : { tier, reason };
    return cached;
}

export function rendererPixelRatio(): number {
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    return detectWebGL().tier === 'webgl1' ? Math.min(dpr, LEGACY_MAX_PIXEL_RATIO) : Math.min(dpr, 2);
}

/**
 * Opprett en THREE.WebGLRenderer (faller automatisk tilbake til WebGL 1 i three 0.162.0
 * og forsøker uten antialias hvis driveren feiler på MSAA). Returnerer null hvis maskinen
 * mangler WebGL helt.
 */
export function createRenderer(options: { antialias?: boolean } = {}): THREE.WebGLRenderer | null {
    const attempts: THREE.WebGLRendererParameters[] =
        options.antialias === false
            ? [{ antialias: false }]
            : [{ antialias: true }, { antialias: false, powerPreference: 'default' }];

    let lastReason: string | undefined;

    for (const attrs of attempts) {
        const canvas = document.createElement('canvas');
        let reason: string | undefined;
        const onError = (ev: Event) => {
            const msg = (ev as { statusMessage?: string }).statusMessage;
            if (msg) reason = String(msg).trim();
        };
        canvas.addEventListener('webglcontextcreationerror', onError);
        try {
            const renderer = new THREE.WebGLRenderer({ ...attrs, canvas });
            renderer.setPixelRatio(rendererPixelRatio());
            return renderer;
        } catch (err) {
            lastReason = reason ?? (err instanceof Error ? err.message : String(err));
        } finally {
            canvas.removeEventListener('webglcontextcreationerror', onError);
        }
    }

    console.warn('[PrintManager] Fikk ikke opprettet WebGL-kontekst:', lastReason ?? 'ukjent årsak');
    return null;
}
