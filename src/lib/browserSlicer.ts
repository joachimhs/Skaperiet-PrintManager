import * as THREE from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js';
import type { SlicerTuning } from '$lib/slicerTuning';
import { applyTopDomeClosure } from '$lib/topDomeClosure';
import {
    buildGeometryFromParts,
    getCombinedPartBounds,
    type StlPart,
} from '$lib/stlObjects';

export interface SlicerProfile {
    id: string;
    name: string;
    description: string;
    defaults: {
        layerHeightMm: number;
        infillPercent: number;
        infillPattern?: string;
        supports: boolean;
        brim: boolean;
    };
    params: Record<string, unknown>;
}

export interface InfillPatternOption {
    id: string;
    label: string;
    hint: string;
}

/** Infill-mønstre som er støttet direkte i three-slicer WASM-kjernen (KERNEL_PATTERNS). */
export const INFILL_PATTERNS: InfillPatternOption[] = [
    { id: 'adaptivecubic', label: 'Adaptiv kubisk (anbefalt)', hint: 'Tett nær vegger og topp, grovere i midten — sparer tid og plast' },
    { id: 'supportcubic', label: 'Støttekubisk (Support Cubic)', hint: 'Ekstra lett — tett kun rett under toppflater' },
    { id: 'cubic', label: 'Kubisk (Cubic)', hint: 'Jevn 3D-styrke i hele figuren' },
    { id: 'crosshatch', label: 'Kryssskravering (Crosshatch)', hint: 'Sterkt og stillegående uten kryssende linjer' },
    { id: 'honeycomb', label: 'Bikube (Honeycomb)', hint: 'Sterkt og flott bikubemønster' },
    { id: 'grid', label: 'Rutenett (Grid)', hint: 'Raskt og stabilt til det meste' },
    { id: 'gyroid', label: 'Gyroid', hint: 'Sterkt i alle retninger uten kryssende linjer' },
    { id: 'rectilinear', label: 'Linjer (Rectilinear)', hint: 'Enkelt og raskt mønster' },
    { id: 'triangles', label: 'Triangler', hint: 'Ekstra stivt ved belastning' },
    { id: 'concentric', label: 'Konsentrisk', hint: 'Følger ytterformen på figuren' },
    { id: 'zigzag', label: 'Sikksakk (Zigzag)', hint: 'Sammenhengende raskt fyll' },
];

export type PrimeMode = 'line' | 'skirt';
export type SupportStyle = 'grid' | 'tree';

export interface SliceOverrides {
    layerHeightMm: number;
    adaptiveLayerHeight: boolean;
    adaptiveMinLayerHeightMm?: number;
    adaptiveMaxLayerHeightMm?: number;
    infillPercent: number;
    infillPattern: string;
    primeMode: PrimeMode;
    slowFirstLayer: boolean;
    supports: boolean;
    supportStyle: SupportStyle;
    brim: boolean;
    strongWalls: boolean;
    zHop: boolean;
    ironing: boolean;
    vaseMode: boolean;
    colorChangeLayers?: number[];
}

/**
 * Fjerner Neptune 4 sin purge-linje langs venstre kant fra start-G-koden
 * når brukeren i stedet velger «Runde rundt figuren» (skirt).
 */
export function stripPurgeLineFromStartGcode(startGcode: string): string {
    if (!startGcode) return '';
    return startGcode
        .split('\n')
        .filter((line) => {
            const lower = line.toLowerCase();
            if (
                lower.includes('draw the first line') ||
                lower.includes('draw the second line') ||
                lower.includes('move to start position') ||
                lower.includes('move to side a little')
            ) {
                return false;
            }
            if (/^\s*g1\s+x3\.[14]\s+y(20|80)/i.test(line)) {
                return false;
            }
            return true;
        })
        .join('\n');
}

export interface SlicedLayer {
    z: number;
    idx: number;
    paths?: Float32Array;
}

export interface LayerMetrics {
    layerHeightMm: number;
    infillPercent: number;
    fillKind: 'solid' | 'infill' | 'mixed' | 'none';
}

export interface SliceOutcome {
    gcode: string;
    layerCount: number;
    estimatedTimeSec: number;
    filamentMm: number;
    filamentGrams: number;
    warnings: string[];
    layers: SlicedLayer[];
}

export interface PreparedStl {
    /** Binær STL sentrert rundt (0, 0) i X/Y med bunnen i Z = 0, skalert etter ønsket prosent. */
    buffer: ArrayBuffer;
    /** Geometri i Three.js Y-opp-rom for forhåndsvisning på byggeplaten. */
    previewGeometry: THREE.BufferGeometry;
    /** Størrelse i mm: [bredde X, dybde Y, høyde Z]. */
    sizeMm: [number, number, number];
}

/**
 * Klipper bort all geometri under `cutZ` (i Z-opp STL-rom) ved hjelp av
 * Sutherland–Hodgman-klipping per trekant, slik at modellen får en helt flat
 * bunn ved `Z = cutZ` (som deretter legges på `Z = 0`).
 */
function clipGeometryBelowZ(source: THREE.BufferGeometry, cutZ: number): THREE.BufferGeometry {
    const nonIndexed = source.index ? source.toNonIndexed() : source;
    const pos = nonIndexed.getAttribute('position');
    const out: number[] = [];

    const lerp = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] => [
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t,
    ];

    for (let i = 0; i < pos.count; i += 3) {
        const pts: [[number, number, number], [number, number, number], [number, number, number]] = [
            [pos.getX(i), pos.getY(i), pos.getZ(i)],
            [pos.getX(i + 1), pos.getY(i + 1), pos.getZ(i + 1)],
            [pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2)],
        ];
        const a0 = pts[0][2] >= cutZ;
        const a1 = pts[1][2] >= cutZ;
        const a2 = pts[2][2] >= cutZ;
        const nAbove = (a0 ? 1 : 0) + (a1 ? 1 : 0) + (a2 ? 1 : 0);
        if (nAbove === 0) continue;
        if (nAbove === 3) {
            out.push(
                pts[0][0], pts[0][1], pts[0][2] - cutZ,
                pts[1][0], pts[1][1], pts[1][2] - cutZ,
                pts[2][0], pts[2][1], pts[2][2] - cutZ,
            );
            continue;
        }
        const poly: Array<[number, number, number]> = [];
        for (let k = 0; k < 3; k++) {
            const a = pts[k];
            const b = pts[(k + 1) % 3];
            const aIn = a[2] >= cutZ;
            const bIn = b[2] >= cutZ;
            if (aIn) poly.push(a);
            if (aIn !== bIn) {
                const t = (cutZ - a[2]) / (b[2] - a[2]);
                poly.push(lerp(a, b, t));
            }
        }
        if (poly.length >= 3) {
            out.push(
                poly[0][0], poly[0][1], poly[0][2] - cutZ,
                poly[1][0], poly[1][1], poly[1][2] - cutZ,
                poly[2][0], poly[2][1], poly[2][2] - cutZ,
            );
        }
        if (poly.length === 4) {
            out.push(
                poly[0][0], poly[0][1], poly[0][2] - cutZ,
                poly[2][0], poly[2][1], poly[2][2] - cutZ,
                poly[3][0], poly[3][1], poly[3][2] - cutZ,
            );
        }
    }

    if (nonIndexed !== source) nonIndexed.dispose();
    const clipped = new THREE.BufferGeometry();
    clipped.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
    return clipped;
}

/**
 * Skalerer en Z-opp BufferGeometry, sentrerer X/Y rundt origo, kutter eventuelt bunnen
 * ved `cutBottomMm`, og legger bunnen på Z = 0 — klart både for 3D-forhåndsvisning og `three-slicer`.
 * Tar ikke eierskap til `sourceGeom` (kloner den).
 */
export function prepareGeometryForSlicing(
    sourceGeom: THREE.BufferGeometry,
    scalePercent: number,
    cutBottomMm = 0,
): PreparedStl {
    let geom = sourceGeom.clone();
    const factor = Math.max(0.1, Math.min(4.0, (Number(scalePercent) || 100) / 100));
    if (Math.abs(factor - 1) > 1e-4) {
        geom.scale(factor, factor, factor);
    }

    geom.computeBoundingBox();
    const bb = geom.boundingBox!;
    const cx = (bb.min.x + bb.max.x) / 2;
    const cy = (bb.min.y + bb.max.y) / 2;
    const minZ = bb.min.z;
    // STL er Z-opp: sentrer X/Y rundt 0, legg bunnen i Z = 0.
    geom.translate(-cx, -cy, -minZ);

    const safeCut = Math.max(0, Number(cutBottomMm) || 0);
    if (safeCut > 0.01) {
        const clipped = clipGeometryBelowZ(geom, safeCut);
        if (clipped.getAttribute('position').count >= 3) {
            geom.dispose();
            geom = clipped;
        } else {
            clipped.dispose();
        }
    }

    geom.computeBoundingBox();
    geom.computeVertexNormals();

    const finalBox = geom.boundingBox!;
    const sizeMm: [number, number, number] = [
        Math.round((finalBox.max.x - finalBox.min.x) * 10) / 10,
        Math.round((finalBox.max.y - finalBox.min.y) * 10) / 10,
        Math.round((finalBox.max.z - finalBox.min.z) * 10) / 10,
    ];

    // Eksporter ren binær STL i Z-opp for three-slicer
    const exporter = new STLExporter();
    const exportMesh = new THREE.Mesh(geom);
    exportMesh.updateMatrixWorld(true);
    const parsed = exporter.parse(exportMesh, { binary: true }) as unknown as ArrayBuffer | ArrayBufferView;
    const buffer = ArrayBuffer.isView(parsed)
        ? (parsed.buffer.slice(parsed.byteOffset, parsed.byteOffset + parsed.byteLength) as ArrayBuffer)
        : parsed;

    // For Three.js-forhåndsvisning (Y-opp): roter −90° om X slik at STL Z blir Three Y.
    const previewGeometry = geom.clone();
    previewGeometry.rotateX(-Math.PI / 2);
    previewGeometry.computeVertexNormals();
    geom.dispose();

    return { buffer, previewGeometry, sizeMm };
}

/**
 * Leser vilkårlig STL (binær eller ASCII), skalerer den, sentrerer X/Y rundt origo,
 * kutter eventuelt bunnen ved `cutBottomMm`, og legger bunnen på Z = 0 — klart både
 * for 3D-forhåndsvisning og `three-slicer`.
 */
export function prepareStlBuffer(
    rawBuffer: ArrayBuffer,
    scalePercent: number,
    cutBottomMm = 0,
): PreparedStl {
    const loader = new STLLoader();
    const geom = loader.parse(rawBuffer);
    try {
        return prepareGeometryForSlicing(geom, scalePercent, cutBottomMm);
    } finally {
        geom.dispose();
    }
}

/**
 * Bygger ferdig STL-buffer og forhåndsvisning fra de valgte (ikke-ekskluderte) delene i en STL-fil.
 */
export function preparePartsForSlicing(
    parts: StlPart[],
    excludedIds: ReadonlySet<number>,
    scalePercent: number,
    cutBottomMm = 0,
): PreparedStl {
    const geom = buildGeometryFromParts(parts, excludedIds);
    try {
        return prepareGeometryForSlicing(geom, scalePercent, cutBottomMm);
    } finally {
        geom.dispose();
    }
}

/**
 * Bygger én Three.js Y-opp forhåndsvisningsgeometri per STL-del, plassert i den samlede
 * modellens sentrerte koordinatsystem slik at delene ikke flytter seg på skjermen når
 * brukeren klikker for å fjerne eller gjenopprette enkelt-objekter.
 */
export function buildSeparatedPreviewGeometries(
    parts: StlPart[],
    scalePercent: number,
    cutBottomMm = 0,
): Map<number, THREE.BufferGeometry> {
    const result = new Map<number, THREE.BufferGeometry>();
    const totalBounds = getCombinedPartBounds(parts);
    if (!totalBounds) return result;

    const factor = Math.max(0.1, Math.min(4.0, (Number(scalePercent) || 100) / 100));
    const cx = ((totalBounds.minX + totalBounds.maxX) / 2) * factor;
    const cy = ((totalBounds.minY + totalBounds.maxY) / 2) * factor;
    const minZ = totalBounds.minZ * factor;
    const safeCut = Math.max(0, Number(cutBottomMm) || 0);

    for (const part of parts) {
        let geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(part.positions), 3));
        if (Math.abs(factor - 1) > 1e-4) {
            geom.scale(factor, factor, factor);
        }
        geom.translate(-cx, -cy, -minZ);
        if (safeCut > 0.01) {
            const clipped = clipGeometryBelowZ(geom, safeCut);
            geom.dispose();
            geom = clipped;
        }
        geom.rotateX(-Math.PI / 2);
        geom.computeVertexNormals();
        result.set(part.id, geom);
    }

    return result;
}

export function estimateFilamentGrams(filamentMm: number, diameterMm = 1.75, density = 1.24): number {
    if (!Number.isFinite(filamentMm) || filamentMm <= 0) return 0;
    const r = diameterMm / 2;
    return Math.round(((filamentMm * Math.PI * r * r) / 1000) * density * 10) / 10;
}

export function formatPrintTime(seconds: number): string {
    if (!Number.isFinite(seconds) || seconds <= 0) return '< 1 min';
    const mins = Math.max(1, Math.round(seconds / 60));
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    if (h === 0) return `${m} min`;
    return m === 0 ? `${h} t` : `${h} t ${m} min`;
}

/**
 * Beregner variabel laghøyde langs Z-aksen fra en binær STL (Z-opp) i formatet
 * `[fraZ_0, høyde_0, fraZ_1, høyde_1, ...]` som `three-slicer` tar i `variable_layer_heights`.
 */
export function computeAdaptiveLayerHeights(
    stlBuffer: ArrayBuffer,
    opts?: { minHeightMm?: number; maxHeightMm?: number; stepMm?: number },
): number[] {
    const minH = opts?.minHeightMm ?? 0.12;
    const maxH = opts?.maxHeightMm ?? 0.28;
    const step = opts?.stepMm ?? 0.02;
    if (stlBuffer.byteLength < 84 || minH >= maxH) return [];

    const dv = new DataView(stlBuffer);
    const count = dv.getUint32(80, true);
    if (count === 0 || 84 + count * 50 > stlBuffer.byteLength) return [];

    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < count; i++) {
        const base = 84 + i * 50;
        for (let v = 0; v < 3; v++) {
            const z = dv.getFloat32(base + 12 + v * 12 + 8, true);
            if (z < minZ) minZ = z;
            if (z > maxZ) maxZ = z;
        }
    }
    const height = maxZ - minZ;
    if (!Number.isFinite(height) || height < 1.6) {
        return [0, minH];
    }

    const binSize = Math.max(0.5, height / 400);
    const numBins = Math.max(2, Math.ceil(height / binSize));
    const totalArea = new Float64Array(numBins);
    const weightedSlope = new Float64Array(numBins);
    const upwardArea = new Float64Array(numBins);
    const upwardWeightedSlope = new Float64Array(numBins);

    for (let i = 0; i < count; i++) {
        const base = 84 + i * 50;
        const ax = dv.getFloat32(base + 12, true);
        const ay = dv.getFloat32(base + 16, true);
        const az = dv.getFloat32(base + 20, true);
        const bx = dv.getFloat32(base + 24, true);
        const by = dv.getFloat32(base + 28, true);
        const bz = dv.getFloat32(base + 32, true);
        const cx = dv.getFloat32(base + 36, true);
        const cy = dv.getFloat32(base + 40, true);
        const cz = dv.getFloat32(base + 44, true);

        const ux = bx - ax, uy = by - ay, uz = bz - az;
        const vx = cx - ax, vy = cy - ay, vz = cz - az;
        const nx = uy * vz - uz * vy;
        const ny = uz * vx - ux * vz;
        const nz = ux * vy - uy * vx;
        const len = Math.hypot(nx, ny, nz);
        if (len < 1e-7) continue;

        const triArea = 0.5 * len;
        const unitNz = nz / len;
        const absNz = Math.abs(unitNz);
        const zLo = Math.min(az, bz, cz) - minZ;
        const zHi = Math.max(az, bz, cz) - minZ;

        // Ignorer helt flate bunn-/toppflater (de har ingen trappetrinn-effekt)
        if (absNz > 0.985) continue;

        // Vekt oppovervendte skråflater/kupler sterkest; nedovervendte overheng teller svakt
        const slopeStrength = unitNz > 0 ? absNz : absNz * 0.45;
        const b0 = Math.max(0, Math.floor(zLo / binSize));
        const b1 = Math.min(numBins - 1, Math.floor(zHi / binSize));
        const span = Math.max(1, b1 - b0 + 1);
        const areaPerBin = triArea / span;

        for (let b = b0; b <= b1; b++) {
            totalArea[b] += areaPerBin;
            weightedSlope[b] += areaPerBin * slopeStrength;
            if (unitNz > 0.35) {
                upwardArea[b] += areaPerBin;
                upwardWeightedSlope[b] += areaPerBin * unitNz;
            }
        }
    }

    const raw = new Float32Array(numBins);
    raw.fill(maxH);
    for (let b = 0; b < numBins; b++) {
        if (totalArea[b] <= 1e-6) continue;
        // Arealvektet gjennomsnittlig helning på denne Z-høyden, men uten at en vertikal
        // finne/støtte på samme Z-høyde vanner ut toppen av en kuppel/kule opp til 0,28 mm.
        const avgSlope = weightedSlope[b] / totalArea[b];
        let effectiveSlope = avgSlope;
        if (upwardArea[b] > 0.5) {
            const upSlope = upwardWeightedSlope[b] / upwardArea[b];
            const upWeight = Math.min(1, Math.max(upwardArea[b] / 4.0, (upwardArea[b] / totalArea[b]) / 0.12));
            effectiveSlope = Math.max(avgSlope, avgSlope + upWeight * (upSlope - avgSlope));
        }
        if (effectiveSlope <= 0.32) {
            raw[b] = maxH;
        } else {
            const t = Math.min(1, Math.max(0, (effectiveSlope - 0.32) / (0.82 - 0.32)));
            // Myk kurve som når minH (0,12 mm) i god tid før toppen av kuler og kupler
            raw[b] = maxH - Math.pow(t, 1.5) * (maxH - minH);
        }
    }

    const smoothed = new Float64Array(numBins);
    for (let b = 0; b < numBins; b++) {
        const prev = raw[Math.max(0, b - 1)];
        const cur = raw[b];
        const next = raw[Math.min(numBins - 1, b + 1)];
        const avg = 0.25 * prev + 0.5 * cur + 0.25 * next;
        const blended = Math.min(avg, cur + step);
        const q = Math.round(blended / step) * step;
        smoothed[b] = Math.round(Math.max(minH, Math.min(maxH, q)) * 100) / 100;
    }

    const bands: number[] = [];
    let lastH = -1;
    for (let b = 0; b < numBins; b++) {
        const h = smoothed[b];
        if (h !== lastH) {
            const fromZ = Math.round(b * binSize * 100) / 100;
            bands.push(fromZ, h);
            lastH = h;
        }
    }
    return bands;
}

/**
 * Setter inn Klipper `PAUSE` for fargeskift rett før de angitte 1-baserte lagnumrene.
 * Idempotent: eventuelle tidligere fargeskift-blokker fjernes først.
 */
export function injectColorChangePauses(
    gcode: string,
    layers: number[],
    command = 'PAUSE',
): string {
    if (!gcode) return gcode;
    const cleaned = gcode.replace(
        /; AKSE_COLOR_CHANGE_START[^\n]*\n[\s\S]*?; AKSE_COLOR_CHANGE_END\n?/g,
        '',
    );
    const uniqueLayers = [...new Set(layers.map((n) => Math.round(n)).filter((n) => Number.isFinite(n) && n >= 2))]
        .sort((a, b) => a - b);
    if (uniqueLayers.length === 0) return cleaned;

    const targetZeroBased = new Set(uniqueLayers.map((n) => n - 1));
    const lines = cleaned.split('\n');
    const out: string[] = [];
    let layerChangeCounter = -1;

    for (const line of lines) {
        const trimmed = line.trim();
        let matchedIdx: number | null = null;
        const m = /^;\s*LAYER(?:\s+|:)(\d+)\b/i.exec(trimmed);
        if (m) {
            matchedIdx = Number(m[1]);
        } else if (/^;\s*LAYER_CHANGE\b/i.test(trimmed)) {
            layerChangeCounter += 1;
            matchedIdx = layerChangeCounter;
        }

        if (matchedIdx !== null && targetZeroBased.has(matchedIdx)) {
            const oneBased = matchedIdx + 1;
            out.push(`; AKSE_COLOR_CHANGE_START lag ${oneBased}`);
            out.push(`M117 Fargeskift (lag ${oneBased})`);
            out.push(`${command} ; Fargeskift / Color change at layer ${oneBased}`);
            out.push('; AKSE_COLOR_CHANGE_END');
        }
        out.push(line);
    }

    return out.join('\n');
}

function pointInPolygon2D(px: number, py: number, poly: Array<[number, number]>): boolean {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const xi = poly[i][0], yi = poly[i][1];
        const xj = poly[j][0], yj = poly[j][1];
        const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi;
        if (intersect) inside = !inside;
    }
    return inside;
}

/**
 * Regner ut faktisk laghøyde (mm) og estimert fyllgrad (%) for et gitt 0-basert lag
 * ut fra `layers[index].z` og `layers[index].paths`.
 */
export function getLayerMetrics(
    layers: SlicedLayer[] | undefined,
    index: number,
    lineWidthMm = 0.45,
): LayerMetrics | null {
    if (!layers || index < 0 || index >= layers.length) return null;
    const layer = layers[index];
    const prevZ = index > 0 ? layers[index - 1].z : 0;
    const rawDz = layer.z - prevZ;
    const layerHeightMm = Number.isFinite(rawDz) && rawDz > 0.001
        ? Math.round(rawDz * 100) / 100
        : 0;

    const paths = layer.paths;
    if (!paths || paths.length < 8) {
        return { layerHeightMm, infillPercent: 0, fillKind: 'none' };
    }

    let infillLen = 0;
    let solidLen = 0;
    let fillMinX = Infinity, fillMaxX = -Infinity, fillMinY = Infinity, fillMaxY = -Infinity;

    const wallLoops: Array<Array<[number, number]>> = [];
    let curLoop: Array<[number, number]> = [];
    const flushLoop = () => {
        if (curLoop.length >= 4) wallLoops.push(curLoop);
        curLoop = [];
    };

    for (let i = 0; i + 7 < paths.length; i += 8) {
        const role = Math.floor(paths[i + 3]) & 15;
        const x0 = paths[i], y0 = paths[i + 1];
        const x1 = paths[i + 4], y1 = paths[i + 5];
        const d = Math.hypot(x1 - x0, y1 - y0);

        if (role === 1) {
            if (curLoop.length === 0) {
                curLoop.push([x0, y0], [x1, y1]);
            } else {
                const last = curLoop[curLoop.length - 1];
                if (Math.hypot(last[0] - x0, last[1] - y0) < 0.08) {
                    curLoop.push([x1, y1]);
                } else {
                    flushLoop();
                    curLoop.push([x0, y0], [x1, y1]);
                }
            }
            continue;
        }

        if (curLoop.length > 0) flushLoop();
        if (role === 2) {
            infillLen += d;
            if (x0 < fillMinX) fillMinX = x0;
            if (x1 < fillMinX) fillMinX = x1;
            if (x0 > fillMaxX) fillMaxX = x0;
            if (x1 > fillMaxX) fillMaxX = x1;
            if (y0 < fillMinY) fillMinY = y0;
            if (y1 < fillMinY) fillMinY = y1;
            if (y0 > fillMaxY) fillMaxY = y0;
            if (y1 > fillMaxY) fillMaxY = y1;
        } else if (role === 3) {
            solidLen += d;
            if (x0 < fillMinX) fillMinX = x0;
            if (x1 < fillMinX) fillMinX = x1;
            if (x0 > fillMaxX) fillMaxX = x0;
            if (x1 > fillMaxX) fillMaxX = x1;
            if (y0 < fillMinY) fillMinY = y0;
            if (y1 < fillMinY) fillMinY = y1;
            if (y0 > fillMaxY) fillMaxY = y0;
            if (y1 > fillMaxY) fillMaxY = y1;
        }
    }
    if (curLoop.length > 0) flushLoop();

    if (infillLen <= 0.01 && solidLen <= 0.01) {
        return { layerHeightMm, infillPercent: 0, fillKind: 'none' };
    }
    if (infillLen <= 0.01 && solidLen > 0.01) {
        return { layerHeightMm, infillPercent: 100, fillKind: 'solid' };
    }

    const polyInfo = wallLoops
        .map((pts) => {
            let area2 = 0;
            let perim = 0;
            for (let k = 0; k < pts.length - 1; k++) {
                area2 += pts[k][0] * pts[k + 1][1] - pts[k + 1][0] * pts[k][1];
                perim += Math.hypot(pts[k + 1][0] - pts[k][0], pts[k + 1][1] - pts[k][1]);
            }
            return { pts, area: Math.abs(area2) / 2, perim };
        })
        .filter((p) => p.area > 0.5 && p.perim > 1)
        .sort((a, b) => b.area - a.area);

    let interiorArea = 0;
    if (polyInfo.length > 0) {
        const parent = new Array<number>(polyInfo.length).fill(-1);
        const isConcentricChild = new Array<boolean>(polyInfo.length).fill(false);
        const hasConcentricChild = new Array<boolean>(polyInfo.length).fill(false);

        for (let i = 1; i < polyInfo.length; i++) {
            const pt = polyInfo[i].pts[0];
            for (let j = i - 1; j >= 0; j--) {
                if (pointInPolygon2D(pt[0], pt[1], polyInfo[j].pts)) {
                    parent[i] = j;
                    const deltaA = polyInfo[j].area - polyInfo[i].area;
                    const approxGap = deltaA / Math.max(1, (polyInfo[j].perim + polyInfo[i].perim) / 2);
                    if (approxGap <= lineWidthMm * 2.2) {
                        isConcentricChild[i] = true;
                        hasConcentricChild[j] = true;
                    }
                    break;
                }
            }
        }

        const contourDepth = new Array<number>(polyInfo.length).fill(0);
        for (let i = 0; i < polyInfo.length; i++) {
            if (parent[i] === -1) {
                contourDepth[i] = 0;
            } else {
                contourDepth[i] = contourDepth[parent[i]] + (isConcentricChild[i] ? 0 : 1);
            }
        }

        for (let i = 0; i < polyInfo.length; i++) {
            if (contourDepth[i] % 2 === 0) {
                if (!hasConcentricChild[i]) interiorArea += polyInfo[i].area;
            } else {
                if (!isConcentricChild[i]) interiorArea -= polyInfo[i].area;
            }
        }
    }

    if (interiorArea <= 1 && Number.isFinite(fillMinX)) {
        interiorArea = Math.max(1, (fillMaxX - fillMinX) * (fillMaxY - fillMinY));
    }

    const fillArea = (infillLen + solidLen) * lineWidthMm;
    const infillPercent = interiorArea > 0
        ? Math.max(1, Math.min(100, Math.round((fillArea / interiorArea) * 100)))
        : 0;
    const fillKind: LayerMetrics['fillKind'] = solidLen > 0.01 ? 'mixed' : 'infill';

    return { layerHeightMm, infillPercent, fillKind };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let workerClient: any = null;

async function getSlicerClient() {
    if (!workerClient) {
        const { createSlicerClient } = await import('three-slicer/client');
        const next = createSlicerClient();
        next.worker?.addEventListener('error', (ev: ErrorEvent) => {
            console.error('[PrintManager slicer] Worker-feil:', ev.message, ev.filename, ev.lineno);
            if (workerClient === next) workerClient = null;
        });
        workerClient = next;
    }
    return workerClient;
}

export function cancelBrowserSlice(): void {
    if (!workerClient) return;
    const stopped = workerClient.cancel?.();
    if (!stopped) {
        workerClient.terminate?.();
        workerClient = null;
    }
}

/**
 * Forskyver alle trekanter i en binær STL inn i strengt positivt X/Y-rom
 * (`minX >= padMm`, `minY >= padMm`). Omgår en feil i `three-slicer` (0.4.5 WASM)
 * der negative/null-kryssende koordinater kan få konturkoblingen til å skjære
 * diagonalt tvers gjennom helt lukkede bokser/figurer.
 */
function shiftBinaryStlToPositiveXY(
    stlBuffer: ArrayBuffer,
    padMm = 5,
): { buffer: ArrayBuffer; shiftX: number; shiftY: number } {
    const copy = stlBuffer.slice(0);
    if (copy.byteLength < 84) return { buffer: copy, shiftX: 0, shiftY: 0 };
    const dv = new DataView(copy);
    const count = dv.getUint32(80, true);
    if (count === 0 || 84 + count * 50 > copy.byteLength) {
        return { buffer: copy, shiftX: 0, shiftY: 0 };
    }

    let minX = Infinity;
    let minY = Infinity;
    for (let i = 0; i < count; i++) {
        const base = 84 + i * 50;
        for (let v = 0; v < 3; v++) {
            const off = base + 12 + v * 12;
            const x = dv.getFloat32(off, true);
            const y = dv.getFloat32(off + 4, true);
            if (x < minX) minX = x;
            if (y < minY) minY = y;
        }
    }

    const shiftX = Number.isFinite(minX) && minX < padMm ? Math.round((padMm - minX) * 100) / 100 : 0;
    const shiftY = Number.isFinite(minY) && minY < padMm ? Math.round((padMm - minY) * 100) / 100 : 0;
    if (shiftX === 0 && shiftY === 0) {
        return { buffer: copy, shiftX: 0, shiftY: 0 };
    }

    for (let i = 0; i < count; i++) {
        const base = 84 + i * 50;
        for (let v = 0; v < 3; v++) {
            const off = base + 12 + v * 12;
            dv.setFloat32(off, dv.getFloat32(off, true) + shiftX, true);
            dv.setFloat32(off + 4, dv.getFloat32(off + 4, true) + shiftY, true);
        }
    }
    return { buffer: copy, shiftX, shiftY };
}

function unshiftLayerPathsXY(layers: SlicedLayer[], shiftX: number, shiftY: number): SlicedLayer[] {
    if (shiftX === 0 && shiftY === 0) return layers;
    return layers.map((layer) => {
        const p = layer.paths;
        if (!p || p.length < 8) return layer;
        const shifted = new Float32Array(p.length);
        shifted.set(p);
        for (let i = 0; i + 7 < shifted.length; i += 8) {
            shifted[i] -= shiftX;
            shifted[i + 1] -= shiftY;
            shifted[i + 4] -= shiftX;
            shifted[i + 5] -= shiftY;
        }
        return { ...layer, paths: shifted };
    });
}

export async function sliceInBrowser(
    stlBuffer: ArrayBuffer,
    profile: SlicerProfile,
    overrides: SliceOverrides,
    onProgress?: (done: number, total: number, phase: 'load' | 'slice') => void,
    printerTuning?: Partial<SlicerTuning> | null,
): Promise<SliceOutcome> {
    const client = await getSlicerClient();

    const mergedBase: Record<string, unknown> = {
        ...profile.params,
        ...(printerTuning ?? {}),
    };
    const baseWallLoops = Math.max(1, Number(mergedBase.wall_loops ?? 4));
    const baseTopShellLayers = Math.max(1, Number(mergedBase.top_shell_layers ?? 7));
    const baseBottomShellLayers = Math.max(1, Number(mergedBase.bottom_shell_layers ?? 4));
    const baseFirstSpeed = Math.max(10, Number(mergedBase.first_layer_speed ?? 25));
    const baseFirstInfillSpeed = Math.max(10, Number(mergedBase.initial_layer_infill_speed ?? 30));
    const baseStartGcode =
        typeof mergedBase.machine_start_gcode === 'string'
            ? mergedBase.machine_start_gcode
            : '';
    const useSkirt = overrides.primeMode === 'skirt';
    const vaseMode = Boolean(overrides.vaseMode);
    const adaptiveMinH = Math.max(
        0.12,
        Math.min(0.28, Number(overrides.adaptiveMinLayerHeightMm ?? 0.12) || 0.12),
    );
    const adaptiveMaxH = Math.max(
        adaptiveMinH,
        Math.min(0.28, Number(overrides.adaptiveMaxLayerHeightMm ?? 0.28) || 0.28),
    );
    const adaptiveBands =
        overrides.adaptiveLayerHeight && adaptiveMaxH > adaptiveMinH + 1e-4
            ? computeAdaptiveLayerHeights(stlBuffer, {
                  minHeightMm: adaptiveMinH,
                  maxHeightMm: adaptiveMaxH,
              })
            : [];
    // Sørg for minst ~1,4 mm solid topptykkelse selv når adaptiv laghøyde går ned til laveste laghøyde
    const effectiveMinLayerHeight = overrides.adaptiveLayerHeight
        ? adaptiveMinH
        : Math.max(0.08, overrides.layerHeightMm);
    const effectiveTopShellLayers = vaseMode
        ? 0
        : Math.max(baseTopShellLayers, Math.ceil(1.4 / effectiveMinLayerHeight));

    const nozzleTemp = Number(mergedBase.nozzle_temp ?? mergedBase.nozzle_temperature ?? 215);
    const firstNozzleTemp = Number(
        mergedBase.first_layer_nozzle_temp ?? mergedBase.nozzle_temperature_initial_layer ?? nozzleTemp,
    );
    const bedTemp = Number(mergedBase.bed_temp ?? mergedBase.bed_temperature ?? 65);
    const firstBedTemp = Number(
        mergedBase.first_layer_bed_temp ?? mergedBase.bed_temperature_initial_layer ?? bedTemp,
    );

    const params: Record<string, unknown> = {
        first_layer_height: 0.28,
        line_width: 0.45,
        nozzle_diameter: 0.4,
        filament_diameter: 1.75,
        wall_generator: 'arachne',
        slow_down_layer_time: 10,
        ...mergedBase,
        nozzle_temp: nozzleTemp,
        first_layer_nozzle_temp: firstNozzleTemp,
        bed_temp: bedTemp,
        first_layer_bed_temp: firstBedTemp,
        layer_height: overrides.adaptiveLayerHeight
            ? adaptiveBands.length >= 2
                ? Math.round(((adaptiveMinH + adaptiveMaxH) / 2) * 100) / 100
                : adaptiveMinH
            : overrides.layerHeightMm,
        ...(adaptiveBands.length >= 2 ? { variable_layer_heights: adaptiveBands } : {}),
        infill_density: vaseMode ? 0 : Math.max(0, Math.min(1, overrides.infillPercent / 100)),
        sparse_infill_pattern: overrides.infillPattern || 'adaptivecubic',
        skirt_loops: useSkirt ? 1 : 0,
        skirt_distance: 5,
        skirt_height: 1,
        ...(baseStartGcode
            ? {
                  machine_start_gcode: useSkirt
                      ? stripPurgeLineFromStartGcode(baseStartGcode)
                      : baseStartGcode,
              }
            : {}),
        enable_support: vaseMode ? false : overrides.supports,
        support_style: overrides.supportStyle === 'tree' ? 'tree' : 'grid',
        brim_width: overrides.brim ? Math.max(6, Number(mergedBase.brim_width ?? 0) || 6) : 0,
        wall_loops: vaseMode ? 1 : overrides.strongWalls ? Math.max(5, baseWallLoops + 1) : baseWallLoops,
        top_shell_layers: effectiveTopShellLayers,
        gcode_role_tags: true,
        spiral_mode: vaseMode,
        ironing_type: overrides.ironing && !vaseMode ? 'top' : 'none',
        first_layer_speed: overrides.slowFirstLayer ? baseFirstSpeed : Math.max(60, baseFirstSpeed),
        initial_layer_infill_speed: overrides.slowFirstLayer ? baseFirstInfillSpeed : Math.max(60, baseFirstInfillSpeed),
        z_hop: overrides.zHop ? 0.4 : 0,
    };

    const gcodeChunks: string[] = [];
    const layers: SlicedLayer[] = [];

    const IDLE_TIMEOUT_MS = 30_000;
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    let onWorkerError: ((ev: ErrorEvent) => void) | null = null;
    let onKernelLoad: ((ev: MessageEvent) => void) | null = null;

    const cleanup = () => {
        if (idleTimer !== null) {
            clearTimeout(idleTimer);
            idleTimer = null;
        }
        if (onWorkerError) client.worker?.removeEventListener('error', onWorkerError);
        if (onKernelLoad) client.worker?.removeEventListener('message', onKernelLoad);
    };

    // Send kopi forskjøvet til strengt positivt X/Y-rom slik at overføring til worker
    // ikke tømmer originalbufferet, og three-slicer unngår negative koordinat-feil.
    // Vi utvider bed_width/bed_depth med 2*shift og flytter bed_origin med -2*shift,
    // slik at G-kodens senter på byggeplaten forblir uendret og over_bed-sjekken stemmer.
    const { buffer: stlCopy, shiftX, shiftY } = shiftBinaryStlToPositiveXY(stlBuffer, 5);
    const baseBedWidth = Number(params.bed_width ?? 235) || 235;
    const baseBedDepth = Number(params.bed_depth ?? 235) || 235;
    const baseBedOriginX = Number(params.bed_origin_x ?? 0) || 0;
    const baseBedOriginY = Number(params.bed_origin_y ?? 0) || 0;
    if (shiftX !== 0 || shiftY !== 0) {
        params.bed_width = baseBedWidth + 2 * shiftX;
        params.bed_depth = baseBedDepth + 2 * shiftY;
        params.bed_origin_x = baseBedOriginX - 2 * shiftX;
        params.bed_origin_y = baseBedOriginY - 2 * shiftY;
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res: any = await new Promise((resolve, reject) => {
        const resetTimer = () => {
            if (idleTimer !== null) clearTimeout(idleTimer);
            idleTimer = setTimeout(() => {
                cleanup();
                client.terminate?.();
                if (workerClient === client) workerClient = null;
                reject(new Error('Sliceren svarte ikke innen 30 sekunder. Prøv igjen.'));
            }, IDLE_TIMEOUT_MS);
        };

        onWorkerError = (ev: ErrorEvent) => {
            cleanup();
            if (workerClient === client) workerClient = null;
            reject(new Error(`Slicer-feil: ${ev.message || 'ukjent feil'}`));
        };
        onKernelLoad = (ev: MessageEvent) => {
            if (ev.data?.type === 'kernelLoad') {
                resetTimer();
                onProgress?.(ev.data.loaded, ev.data.total, 'load');
            }
        };
        client.worker?.addEventListener('error', onWorkerError);
        client.worker?.addEventListener('message', onKernelLoad);
        resetTimer();

        client
            .slice(stlCopy, params, {
                onProgress(done: number, total: number) {
                    resetTimer();
                    onProgress?.(done, total, 'slice');
                },
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                onLayer(layer: any) {
                    resetTimer();
                    if (layer.gcode) gcodeChunks.push(layer.gcode);
                    layers.push({
                        z: layer.z,
                        idx: layer.idx,
                        paths: layer.paths,
                    });
                },
            })
            .then(
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                (r: any) => {
                    cleanup();
                    resolve(r);
                },
                (err: unknown) => {
                    cleanup();
                    reject(err);
                },
            );
    });

    if (res.error) {
        throw new Error(String(res.error));
    }

    const rawGcode = res.gcode ?? gcodeChunks.join('');
    const closed = applyTopDomeClosure(rawGcode, layers, {
        lineWidthMm: Number(params.line_width ?? 0.45) || 0.45,
        flowRatio: Number(params.flow_ratio ?? 1.0) || 1.0,
        filamentDiameterMm: Number(params.filament_diameter ?? 1.75) || 1.75,
        bottomShellLayers: baseBottomShellLayers,
        retractLengthMm: Number(params.retract_length ?? 0.8) || 0.8,
        retractSpeedMmS: Number(params.retract_speed ?? 40) || 40,
        travelSpeedMmS: Number(params.travel_speed ?? 250) || 250,
        bridgeSpeedMmS: 45,
        topSurfaceSpeedMmS: Number(params.top_surface_speed ?? 90) || 90,
        fanSpeedPercent: Number(params.fan_speed ?? 60) || 60,
        slowDownLayerTimeSec: Number(params.slow_down_layer_time ?? 10) || 10,
        minVerticalShellMm: 1.4,
        vaseMode,
    });
    const gcode =
        overrides.colorChangeLayers && overrides.colorChangeLayers.length > 0
            ? injectColorChangePauses(closed.gcode, overrides.colorChangeLayers)
            : closed.gcode;
    const stats = res.stats ?? {};
    const filamentMm = Number(stats.filament_mm ?? 0) || 0;

    return {
        gcode,
        layerCount: Number(stats.layers ?? closed.layers.length) || 0,
        estimatedTimeSec: Number(stats.time_estimate ?? 0) || 0,
        filamentMm,
        filamentGrams: estimateFilamentGrams(filamentMm),
        warnings: Array.isArray(res.warnings) ? res.warnings : [],
        layers: unshiftLayerPathsXY(closed.layers, shiftX, shiftY),
    };
}
