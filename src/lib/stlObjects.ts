import * as THREE from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';

export interface StlBounds {
    minX: number;
    minY: number;
    minZ: number;
    maxX: number;
    maxY: number;
    maxZ: number;
}

export interface StlPart {
    /** 0-basert stabil ID innen gjeldende STL-fil. */
    id: number;
    /** Visningsnavn, f.eks. «Objekt 1». */
    label: string;
    /** Farge som Three.js hex-tall. */
    colorHex: number;
    /** Farge som CSS-streng. */
    colorCss: string;
    /** Antall trekanter i denne delen. */
    triangleCount: number;
    /** Flate float32-koordinater (9 tall per trekant) i originalt STL Z-opp rom. */
    positions: Float32Array;
    /** Bounding box i originalt STL Z-opp rom (u-skalert). */
    bounds: StlBounds;
    /** U-skalerte dimensjoner i mm: [bredde X, dybde Y, høyde Z]. */
    sizeMm: [number, number, number];
}

const PART_PALETTE: Array<{ hex: number; css: string }> = [
    { hex: 0x207770, css: '#207770' }, // Skaperiet teal
    { hex: 0xea580c, css: '#ea580c' }, // Oransje
    { hex: 0x2563eb, css: '#2563eb' }, // Blå
    { hex: 0xdb2777, css: '#db2777' }, // Rosa
    { hex: 0xd97706, css: '#d97706' }, // Rav
    { hex: 0x7c3aed, css: '#7c3aed' }, // Lilla
    { hex: 0x16a34a, css: '#16a34a' }, // Grønn
    { hex: 0xdc2626, css: '#dc2626' }, // Rød
    { hex: 0x0891b2, css: '#0891b2' }, // Cyan
    { hex: 0x4f46e5, css: '#4f46e5' }, // Indigo
];

/** Kvantisering for sammenkobling av delte hjørnepunkter (0,0001 mm). */
const VERTEX_QUANT = 1e4;
/** Margin for å avgjøre om et skall er et indre hulrom helt omsluttet av et ytre skall. */
const ENCLOSURE_EPS_MM = 0.05;

function createEmptyBounds(): StlBounds {
    return {
        minX: Infinity,
        minY: Infinity,
        minZ: Infinity,
        maxX: -Infinity,
        maxY: -Infinity,
        maxZ: -Infinity,
    };
}

function expandBoundsByPoint(b: StlBounds, x: number, y: number, z: number): void {
    if (x < b.minX) b.minX = x;
    if (y < b.minY) b.minY = y;
    if (z < b.minZ) b.minZ = z;
    if (x > b.maxX) b.maxX = x;
    if (y > b.maxY) b.maxY = y;
    if (z > b.maxZ) b.maxZ = z;
}

function mergeBounds(target: StlBounds, other: StlBounds): void {
    if (other.minX < target.minX) target.minX = other.minX;
    if (other.minY < target.minY) target.minY = other.minY;
    if (other.minZ < target.minZ) target.minZ = other.minZ;
    if (other.maxX > target.maxX) target.maxX = other.maxX;
    if (other.maxY > target.maxY) target.maxY = other.maxY;
    if (other.maxZ > target.maxZ) target.maxZ = other.maxZ;
}

function boundsVolume(b: StlBounds): number {
    return (
        Math.max(0, b.maxX - b.minX) *
        Math.max(0, b.maxY - b.minY) *
        Math.max(0, b.maxZ - b.minZ)
    );
}

function isStrictlyInside(inner: StlBounds, outer: StlBounds, eps = ENCLOSURE_EPS_MM): boolean {
    return (
        inner.minX > outer.minX + eps &&
        inner.maxX < outer.maxX - eps &&
        inner.minY > outer.minY + eps &&
        inner.maxY < outer.maxY - eps &&
        inner.minZ > outer.minZ + eps &&
        inner.maxZ < outer.maxZ - eps
    );
}

/**
 * Splitter en STL-fil (binær eller ASCII) i separate sammenhengende objekter (shells)
 * ved hjelp av union-find på delte trekant-hjørner.
 * Eventuelle indre hulrom som ligger helt omsluttet av et ytre skall slås sammen med ytterskallet.
 */
export function splitStlIntoParts(rawBuffer: ArrayBuffer): StlPart[] {
    const loader = new STLLoader();
    const parsed = loader.parse(rawBuffer);
    const geom = parsed.index ? parsed.toNonIndexed() : parsed;
    if (geom !== parsed) parsed.dispose();

    const pos = geom.getAttribute('position');
    if (!pos || pos.count < 3) {
        geom.dispose();
        return [];
    }

    const triCount = Math.floor(pos.count / 3);
    const parent = new Int32Array(triCount);
    const rank = new Uint8Array(triCount);
    for (let i = 0; i < triCount; i++) parent[i] = i;

    const find = (x: number): number => {
        let root = x;
        while (parent[root] !== root) root = parent[root];
        let cur = x;
        while (cur !== root) {
            const next = parent[cur];
            parent[cur] = root;
            cur = next;
        }
        return root;
    };

    const union = (a: number, b: number): void => {
        const ra = find(a);
        const rb = find(b);
        if (ra === rb) return;
        if (rank[ra] < rank[rb]) {
            parent[ra] = rb;
        } else if (rank[ra] > rank[rb]) {
            parent[rb] = ra;
        } else {
            parent[rb] = ra;
            rank[ra]++;
        }
    };

    const vertexToTri = new Map<string, number>();
    for (let t = 0; t < triCount; t++) {
        const base = t * 3;
        for (let v = 0; v < 3; v++) {
            const idx = base + v;
            const key = `${Math.round(pos.getX(idx) * VERTEX_QUANT)},${Math.round(pos.getY(idx) * VERTEX_QUANT)},${Math.round(pos.getZ(idx) * VERTEX_QUANT)}`;
            const existing = vertexToTri.get(key);
            if (existing === undefined) {
                vertexToTri.set(key, t);
            } else {
                union(t, existing);
            }
        }
    }
    vertexToTri.clear();

    interface ComponentInfo {
        root: number;
        triIndices: number[];
        bounds: StlBounds;
    }

    const compMap = new Map<number, ComponentInfo>();
    for (let t = 0; t < triCount; t++) {
        const r = find(t);
        let info = compMap.get(r);
        if (!info) {
            info = { root: r, triIndices: [], bounds: createEmptyBounds() };
            compMap.set(r, info);
        }
        info.triIndices.push(t);
        const base = t * 3;
        for (let v = 0; v < 3; v++) {
            const idx = base + v;
            expandBoundsByPoint(info.bounds, pos.getX(idx), pos.getY(idx), pos.getZ(idx));
        }
    }

    let components = Array.from(compMap.values());

    // Slå sammen indre hulrom med det minste ytre skallet som omslutter dem helt
    if (components.length > 1) {
        const mergedInto = new Array<number>(components.length).fill(-1);
        const volumes = components.map((c) => boundsVolume(c.bounds));
        for (let i = 0; i < components.length; i++) {
            let bestHost = -1;
            let bestVol = Infinity;
            for (let j = 0; j < components.length; j++) {
                if (i === j) continue;
                if (isStrictlyInside(components[i].bounds, components[j].bounds) && volumes[j] < bestVol) {
                    bestVol = volumes[j];
                    bestHost = j;
                }
            }
            if (bestHost !== -1) mergedInto[i] = bestHost;
        }

        const resolveHost = (idx: number): number => {
            let cur = idx;
            const seen = new Set<number>();
            while (mergedInto[cur] !== -1 && !seen.has(cur)) {
                seen.add(cur);
                cur = mergedInto[cur];
            }
            return cur;
        };

        const surviving: ComponentInfo[] = [];
        const hostBucket = new Map<number, ComponentInfo>();
        for (let i = 0; i < components.length; i++) {
            const hostIdx = resolveHost(i);
            let bucket = hostBucket.get(hostIdx);
            if (!bucket) {
                bucket = {
                    root: components[hostIdx].root,
                    triIndices: [],
                    bounds: createEmptyBounds(),
                };
                hostBucket.set(hostIdx, bucket);
                surviving.push(bucket);
            }
            for (const tri of components[i].triIndices) bucket.triIndices.push(tri);
            mergeBounds(bucket.bounds, components[i].bounds);
        }
        components = surviving;
    }

    // Sorter fra venstre mot høyre (X), deretter forfra mot bakover (Y)
    components.sort((a, b) => {
        const ax = (a.bounds.minX + a.bounds.maxX) / 2;
        const bx = (b.bounds.minX + b.bounds.maxX) / 2;
        if (Math.abs(ax - bx) > 1.0) return ax - bx;
        const ay = (a.bounds.minY + a.bounds.maxY) / 2;
        const by = (b.bounds.minY + b.bounds.maxY) / 2;
        return ay - by;
    });

    const parts: StlPart[] = components.map((comp, idx) => {
        const out = new Float32Array(comp.triIndices.length * 9);
        let offset = 0;
        for (const t of comp.triIndices) {
            const base = t * 3;
            for (let v = 0; v < 3; v++) {
                const pIdx = base + v;
                out[offset++] = pos.getX(pIdx);
                out[offset++] = pos.getY(pIdx);
                out[offset++] = pos.getZ(pIdx);
            }
        }
        const palette = PART_PALETTE[idx % PART_PALETTE.length];
        const sizeMm: [number, number, number] = [
            Math.round((comp.bounds.maxX - comp.bounds.minX) * 10) / 10,
            Math.round((comp.bounds.maxY - comp.bounds.minY) * 10) / 10,
            Math.round((comp.bounds.maxZ - comp.bounds.minZ) * 10) / 10,
        ];
        return {
            id: idx,
            label: `Objekt ${idx + 1}`,
            colorHex: palette.hex,
            colorCss: palette.css,
            triangleCount: comp.triIndices.length,
            positions: out,
            bounds: comp.bounds,
            sizeMm,
        };
    });

    geom.dispose();
    return parts;
}

/**
 * Beregner samlet bounding box for en liste av STL-deler.
 */
export function getCombinedPartBounds(parts: StlPart[]): StlBounds | null {
    if (parts.length === 0) return null;
    const total = createEmptyBounds();
    for (const part of parts) {
        mergeBounds(total, part.bounds);
    }
    return total;
}

/**
 * Bygger én samlet Three.js `BufferGeometry` (i originalt Z-opp STL-rom) fra alle deler
 * som ikke er i `excludedIds`.
 */
export function buildGeometryFromParts(
    parts: StlPart[],
    excludedIds: ReadonlySet<number>,
): THREE.BufferGeometry {
    let totalFloats = 0;
    for (const part of parts) {
        if (!excludedIds.has(part.id)) {
            totalFloats += part.positions.length;
        }
    }
    const merged = new Float32Array(totalFloats);
    let offset = 0;
    for (const part of parts) {
        if (excludedIds.has(part.id)) continue;
        merged.set(part.positions, offset);
        offset += part.positions.length;
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(merged, 3));
    return geom;
}
