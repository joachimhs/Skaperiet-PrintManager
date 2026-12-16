/**
 * Post-prosesserer `three-slicer` (WASM) G-kode og 3D-forhåndsvisningsbaner for å gi
 * PrusaSlicer-aktig brolegging og sammenhengende, vegg-til-vegg topplag på buede/skrå topper
 * (f.eks. kuler og kupler), der `three-slicer` ellers legger frittsvevende små stubber over hulrom.
 */

export interface LayerLike {
    z: number;
    idx: number;
    paths?: Float32Array;
}

export interface TopDomeClosureOptions {
    lineWidthMm: number;
    flowRatio: number;
    filamentDiameterMm: number;
    bottomShellLayers: number;
    retractLengthMm: number;
    retractSpeedMmS: number;
    travelSpeedMmS: number;
    bridgeSpeedMmS: number;
    topSurfaceSpeedMmS: number;
    fanSpeedPercent: number;
    slowDownLayerTimeSec: number;
    /** Minste ønskede vertikale skalltykkelse (mm) under buede/skrå topper (tilsvarer PrusaSlicer ensure_vertical_shell_thickness). */
    minVerticalShellMm?: number;
    vaseMode?: boolean;
}

type Pt2 = [number, number];

interface InteriorRegion {
    outer: Pt2[];
    holes: Pt2[][];
    area: number;
    /** Areal minus eventuelle indre hull (mm²). */
    netArea: number;
    centroid: Pt2;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
}

interface PolyInfo {
    pts: Pt2[];
    area: number;
    signedArea: number;
    sign: 1 | -1;
    perim: number;
    closedDist: number;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
}

interface LayerGeometry {
    /** Indre kaviteter (innenfor innerste veggløkke) som kan inneholde infill. */
    regions: InteriorRegion[];
    /** Ytterste solide konturer på laget (brukes for å måle vertikal skalltykkelse mot lag over). */
    outerShells: InteriorRegion[];
}

function pointInPolygon2D(px: number, py: number, poly: Pt2[]): boolean {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const xi = poly[i][0];
        const yi = poly[i][1];
        const xj = poly[j][0];
        const yj = poly[j][1];
        const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi;
        if (intersect) inside = !inside;
    }
    return inside;
}

function pointInRegion(px: number, py: number, reg: InteriorRegion): boolean {
    if (px < reg.minX || px > reg.maxX || py < reg.minY || py > reg.maxY) return false;
    if (!pointInPolygon2D(px, py, reg.outer)) return false;
    for (const h of reg.holes) {
        if (pointInPolygon2D(px, py, h)) return false;
    }
    return true;
}

function pointInAnyRegion(px: number, py: number, regions: InteriorRegion[]): boolean {
    for (const reg of regions) {
        if (pointInRegion(px, py, reg)) return true;
    }
    return false;
}

function extractLayerGeometry(paths: Float32Array | undefined): LayerGeometry {
    if (!paths || paths.length < 8) return { regions: [], outerShells: [] };

    const wallLoops: Pt2[][] = [];
    let curLoop: Pt2[] = [];
    const flushLoop = () => {
        if (curLoop.length >= 4) wallLoops.push(curLoop);
        curLoop = [];
    };

    for (let i = 0; i + 7 < paths.length; i += 8) {
        const role = Math.floor(paths[i + 3]) & 15;
        if (role !== 1) {
            if (curLoop.length > 0) flushLoop();
            continue;
        }
        const x0 = paths[i];
        const y0 = paths[i + 1];
        const x1 = paths[i + 4];
        const y1 = paths[i + 5];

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
    }
    if (curLoop.length > 0) flushLoop();

    const polyInfo: PolyInfo[] = wallLoops
        .map((pts) => {
            let area2 = 0;
            let perim = 0;
            let minX = Infinity;
            let maxX = -Infinity;
            let minY = Infinity;
            let maxY = -Infinity;
            for (let k = 0; k < pts.length; k++) {
                const [x, y] = pts[k];
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
                if (k < pts.length - 1) {
                    area2 += x * pts[k + 1][1] - pts[k + 1][0] * y;
                    perim += Math.hypot(pts[k + 1][0] - x, pts[k + 1][1] - y);
                }
            }
            const closedDist = Math.hypot(
                pts[0][0] - pts[pts.length - 1][0],
                pts[0][1] - pts[pts.length - 1][1],
            );
            const signedArea = area2 / 2;
            return {
                pts,
                area: Math.abs(signedArea),
                signedArea,
                sign: (signedArea >= 0 ? 1 : -1) as 1 | -1,
                perim,
                closedDist,
                minX,
                maxX,
                minY,
                maxY,
            };
        })
        // Kun ekte lukkede veggløkker: Arachne lager åpne veggbuer langs tynne vegger,
        // og en åpen bue må aldri lukkes over et hult indre rom.
        .filter((p) => p.closedDist <= 0.5 && p.area > 0.5 && p.perim > 1.5)
        .sort((a, b) => b.area - a.area);

    if (polyInfo.length === 0) return { regions: [], outerShells: [] };

    const parent = new Array<number>(polyInfo.length).fill(-1);
    const isConcentricChild = new Array<boolean>(polyInfo.length).fill(false);
    const hasConcentricChild = new Array<boolean>(polyInfo.length).fill(false);

    for (let i = 1; i < polyInfo.length; i++) {
        const pt = polyInfo[i].pts[0];
        for (let j = i - 1; j >= 0; j--) {
            if (
                pt[0] >= polyInfo[j].minX &&
                pt[0] <= polyInfo[j].maxX &&
                pt[1] >= polyInfo[j].minY &&
                pt[1] <= polyInfo[j].maxY &&
                pointInPolygon2D(pt[0], pt[1], polyInfo[j].pts)
            ) {
                parent[i] = j;
                // Samme omløpsretning (fortegn på signert areal) som forelderen betyr
                // konsentrisk veggløkke; motsatt omløpsretning betyr ekte hull (eller øy i hull).
                // Dette feiler aldri når en indre vegg går rundt et hull eller hakk i modellen.
                if (polyInfo[i].sign === polyInfo[j].sign) {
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

    const regions: InteriorRegion[] = [];
    const outerShells: InteriorRegion[] = [];

    for (let i = 0; i < polyInfo.length; i++) {
        if (contourDepth[i] % 2 !== 0) continue;
        const p = polyInfo[i];

        if (!hasConcentricChild[i]) {
            // Indre kavitet (innenfor innerste veggløkke). Ekte gjennomgående hull inni kaviteten
            // har dybde depth+1 og motsatt omløpsretning; vi bruker ytterste veggløkke av hullet.
            const holes: Pt2[][] = [];
            let holeArea = 0;
            for (let h = i + 1; h < polyInfo.length; h++) {
                if (
                    contourDepth[h] === contourDepth[i] + 1 &&
                    !isConcentricChild[h] &&
                    pointInPolygon2D(polyInfo[h].pts[0][0], polyInfo[h].pts[0][1], p.pts)
                ) {
                    holes.push(polyInfo[h].pts);
                    holeArea += polyInfo[h].area;
                }
            }
            const cx = (p.minX + p.maxX) / 2;
            const cy = (p.minY + p.maxY) / 2;
            regions.push({
                outer: p.pts,
                holes,
                area: p.area,
                netArea: Math.max(0.1, p.area - holeArea),
                centroid: [cx, cy],
                minX: p.minX,
                maxX: p.maxX,
                minY: p.minY,
                maxY: p.maxY,
            });
        }

        if (!isConcentricChild[i]) {
            // Ytterste veggløkke på denne konturen (brukes til å måle vertikal skalltykkelse mot lag over).
            // For hullets faktiske åpning (luft) bruker vi den innerste hull-løkken (!hasConcentricChild).
            const airHoles: Pt2[][] = [];
            let holeArea = 0;
            for (let h = i + 1; h < polyInfo.length; h++) {
                if (
                    contourDepth[h] === contourDepth[i] + 1 &&
                    !hasConcentricChild[h] &&
                    pointInPolygon2D(polyInfo[h].pts[0][0], polyInfo[h].pts[0][1], p.pts)
                ) {
                    airHoles.push(polyInfo[h].pts);
                    holeArea += polyInfo[h].area;
                }
            }
            const cx = (p.minX + p.maxX) / 2;
            const cy = (p.minY + p.maxY) / 2;
            outerShells.push({
                outer: p.pts,
                holes: airHoles,
                area: p.area,
                netArea: Math.max(0.1, p.area - holeArea),
                centroid: [cx, cy],
                minX: p.minX,
                maxX: p.maxX,
                minY: p.minY,
                maxY: p.maxY,
            });
        }
    }

    return { regions, outerShells };
}

interface VerticalExposure {
    exposedPerimFraction: number;
    uncoveredAreaFraction: number;
}

/**
 * Måler hvor stor andel av en indre kavitet `reg` som IKKE er dekket av modellens
 * solide ytterkonturer `upperOuterShells` ved `z + minVerticalShellMm`.
 * På loddrette vegger og bratte skråflater er begge tallene 0; på slake kule-/kuppelskuldre
 * blir ytterkanten (og mot toppen hele kaviteten) udekket.
 */
function measureVerticalExposure(
    reg: InteriorRegion,
    upperOuterShells: InteriorRegion[],
): VerticalExposure {
    if (upperOuterShells.length === 0) {
        return { exposedPerimFraction: 1, uncoveredAreaFraction: 1 };
    }

    // 1. Sjekk punkter langs omkretsen av reg.outer (med ca. 1,5 mm mellomrom)
    let perimTotal = 0;
    let perimExposed = 0;
    let accum = 0;
    const pts = reg.outer;
    for (let k = 0; k < pts.length; k++) {
        const a = pts[k];
        const b = pts[(k + 1) % pts.length];
        const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (k === 0 || accum >= 1.5) {
            perimTotal += 1;
            if (!pointInAnyRegion(a[0], a[1], upperOuterShells)) {
                perimExposed += 1;
            }
            accum = 0;
        }
        accum += segLen;
    }

    // 2. Sjekk et jevnt rutenett inni reg (opptil ~8x8 punkter)
    const spanX = Math.max(0.5, reg.maxX - reg.minX);
    const spanY = Math.max(0.5, reg.maxY - reg.minY);
    const stepsX = Math.max(3, Math.min(9, Math.ceil(spanX / 2.5)));
    const stepsY = Math.max(3, Math.min(9, Math.ceil(spanY / 2.5)));
    let areaTotal = 0;
    let areaExposed = 0;
    for (let ix = 0; ix < stepsX; ix++) {
        const px = reg.minX + ((ix + 0.5) / stepsX) * spanX;
        for (let iy = 0; iy < stepsY; iy++) {
            const py = reg.minY + ((iy + 0.5) / stepsY) * spanY;
            if (!pointInRegion(px, py, reg)) continue;
            areaTotal += 1;
            if (!pointInAnyRegion(px, py, upperOuterShells)) {
                areaExposed += 1;
            }
        }
    }

    const exposedPerimFraction = perimTotal > 0 ? perimExposed / perimTotal : 0;
    const uncoveredAreaFraction = areaTotal > 0 ? areaExposed / areaTotal : exposedPerimFraction;
    return { exposedPerimFraction, uncoveredAreaFraction };
}

interface RegionFillStats {
    sparseLen: number;
    solidLen: number;
    solidSegs: number;
}

function measureRegionFill(paths: Float32Array | undefined, reg: InteriorRegion): RegionFillStats {
    let sparseLen = 0;
    let solidLen = 0;
    let solidSegs = 0;
    if (!paths || paths.length < 8) return { sparseLen, solidLen, solidSegs };

    for (let i = 0; i + 7 < paths.length; i += 8) {
        const role = Math.floor(paths[i + 3]) & 15;
        if (role !== 2 && role !== 3) continue;
        const x0 = paths[i];
        const y0 = paths[i + 1];
        const x1 = paths[i + 4];
        const y1 = paths[i + 5];
        const mx = (x0 + x1) * 0.5;
        const my = (y0 + y1) * 0.5;
        if (!pointInRegion(mx, my, reg)) continue;
        const d = Math.hypot(x1 - x0, y1 - y0);
        if (role === 2) {
            sparseLen += d;
        } else {
            solidLen += d;
            solidSegs += 1;
        }
    }
    return { sparseLen, solidLen, solidSegs };
}

function scanlineIntervals(polys: Pt2[][], y: number): Array<[number, number]> {
    const xs: number[] = [];
    for (const poly of polys) {
        for (let i = 0; i < poly.length; i++) {
            const a = poly[i];
            const b = poly[(i + 1) % poly.length];
            const y0 = a[1];
            const y1 = b[1];
            if ((y0 <= y && y1 > y) || (y1 <= y && y0 > y)) {
                const t = (y - y0) / (y1 - y0);
                xs.push(a[0] + t * (b[0] - a[0]));
            }
        }
    }
    if (xs.length < 2) return [];
    xs.sort((a, b) => a - b);
    const out: Array<[number, number]> = [];
    for (let k = 0; k + 1 < xs.length; k += 2) {
        if (xs[k + 1] > xs[k]) out.push([xs[k], xs[k + 1]]);
    }
    return out;
}

function subtractIntervals(
    base: Array<[number, number]>,
    cut: Array<[number, number]>,
): Array<[number, number]> {
    if (cut.length === 0) return base;
    let cur = base;
    for (const [c0, c1] of cut) {
        const next: Array<[number, number]> = [];
        for (const [a, b] of cur) {
            if (c1 <= a || c0 >= b) {
                next.push([a, b]);
            } else {
                if (c0 > a) next.push([a, c0]);
                if (c1 < b) next.push([c1, b]);
            }
        }
        cur = next;
        if (cur.length === 0) break;
    }
    return cur;
}

/**
 * Genererer sammenhengende, rettlinjede vegg-til-vegg bro-/topplagslinjer (i `angleDeg` grader)
 * for en indre kavitet `reg`, med respekt for eventuelle ekte hull (`reg.holes`).
 * Når `excludeShells` er angitt, trekkes områder som er dypt dekket av lag over fra
 * (brukes for skulder-forsterkning på svært store kuler uten å fylle hele midten).
 */
function generateRectilinearSegments(
    reg: InteriorRegion,
    spacingMm: number,
    insetMm: number,
    angleDeg: number,
    excludeShells?: InteriorRegion[],
    excludeShrinkMm = 0,
): Array<[number, number, number, number]> {
    const rad = (angleDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);

    const rot = (p: Pt2): Pt2 => [p[0] * cos + p[1] * sin, -p[0] * sin + p[1] * cos];
    const unrot = (x: number, y: number): Pt2 => [x * cos - y * sin, x * sin + y * cos];

    const allPolys: Pt2[][] = [reg.outer.map(rot), ...reg.holes.map((h) => h.map(rot))];
    const excludePolysList: Pt2[][][] = excludeShells
        ? excludeShells.map((sh) => [sh.outer.map(rot), ...sh.holes.map((h) => h.map(rot))])
        : [];

    let minY = Infinity;
    let maxY = -Infinity;
    for (const pt of allPolys[0]) {
        if (pt[1] < minY) minY = pt[1];
        if (pt[1] > maxY) maxY = pt[1];
    }

    const segments: Array<[number, number, number, number]> = [];
    let flip = false;

    for (let y = minY + spacingMm * 0.5; y < maxY - spacingMm * 0.25; y += spacingMm) {
        const rawIntervals = scanlineIntervals(allPolys, y);
        if (rawIntervals.length === 0) continue;

        let intervals: Array<[number, number]> = [];
        for (const [a, b] of rawIntervals) {
            const xStart = a + insetMm;
            const xEnd = b - insetMm;
            if (xEnd - xStart >= 0.25) intervals.push([xStart, xEnd]);
        }
        if (intervals.length === 0) continue;

        if (excludePolysList.length > 0) {
            const cuts: Array<[number, number]> = [];
            for (const exPolys of excludePolysList) {
                for (const [u0, u1] of scanlineIntervals(exPolys, y)) {
                    const c0 = u0 + excludeShrinkMm;
                    const c1 = u1 - excludeShrinkMm;
                    if (c1 > c0) cuts.push([c0, c1]);
                }
            }
            intervals = subtractIntervals(intervals, cuts).filter(([a, b]) => b - a >= 0.4);
        }

        const rowSegs: Array<[number, number, number, number]> = [];
        for (const [xStart, xEnd] of intervals) {
            const p0 = unrot(xStart, y);
            const p1 = unrot(xEnd, y);
            rowSegs.push([p0[0], p0[1], p1[0], p1[1]]);
        }

        if (flip) {
            rowSegs.reverse();
            for (const s of rowSegs) {
                segments.push([s[2], s[3], s[0], s[1]]);
            }
        } else {
            for (const s of rowSegs) segments.push(s);
        }
        flip = !flip;
    }

    return segments;
}

function parseBedOffset(gcode: string): [number, number] {
    const m = /;\s*support=.*?\boff=([-\d.]+),([-\d.]+)/.exec(gcode);
    if (m) {
        const ox = Number(m[1]);
        const oy = Number(m[2]);
        if (Number.isFinite(ox) && Number.isFinite(oy)) return [ox, oy];
    }
    return [117.5, 117.5];
}

function emitFillGcode(
    segments: Array<[number, number, number, number]>,
    offX: number,
    offY: number,
    layerHeightMm: number,
    lineWidthMm: number,
    flowRatio: number,
    filamentDiameterMm: number,
    speedMmS: number,
    travelSpeedMmS: number,
    retractLengthMm: number,
    retractSpeedMmS: number,
    isBridge: boolean,
    normalFanPercent: number,
): string[] {
    if (segments.length === 0) return [];
    const filamentArea = Math.PI * (filamentDiameterMm / 2) ** 2;
    const ePerMm = (layerHeightMm * lineWidthMm * flowRatio) / filamentArea;
    const fPrint = Math.max(600, Math.round(speedMmS * 60));
    const fTravel = Math.max(3000, Math.round(travelSpeedMmS * 60));
    const fRetract = Math.max(600, Math.round(retractSpeedMmS * 60));

    const out: string[] = [];
    out.push(isBridge ? ';TYPE:Bridge infill' : ';TYPE:Top surface');
    if (isBridge && normalFanPercent < 99) {
        out.push('M106 S255 ; 100% vifte for bro over hulrom');
    }

    let curX = NaN;
    let curY = NaN;
    let retracted = false;

    const doRetract = () => {
        if (!retracted && retractLengthMm > 0) {
            out.push(`G1 E-${retractLengthMm.toFixed(4)} F${fRetract}`);
            retracted = true;
        }
    };
    const doUnretract = () => {
        if (retracted && retractLengthMm > 0) {
            out.push(`G1 E${retractLengthMm.toFixed(4)} F${fRetract}`);
            retracted = false;
        }
    };

    for (let i = 0; i < segments.length; i++) {
        const [x0, y0, x1, y1] = segments[i];
        const gx0 = x0 + offX;
        const gy0 = y0 + offY;
        const gx1 = x1 + offX;
        const gy1 = y1 + offY;

        if (i === 0) {
            doRetract();
            out.push(`G0 X${gx0.toFixed(3)} Y${gy0.toFixed(3)} F${fTravel}`);
            doUnretract();
            curX = gx0;
            curY = gy0;
        } else {
            const jump = Math.hypot(gx0 - curX, gy0 - curY);
            if (jump <= lineWidthMm * 2.2) {
                // Kort overgang mellom nabo-linjer — ekstruder sammenhengende uten retract
                if (jump > 0.02) {
                    const eJump = jump * ePerMm;
                    out.push(`G1 X${gx0.toFixed(3)} Y${gy0.toFixed(3)} E${eJump.toFixed(5)} F${fPrint}`);
                }
            } else {
                if (jump > 2.0) doRetract();
                out.push(`G0 X${gx0.toFixed(3)} Y${gy0.toFixed(3)} F${fTravel}`);
                doUnretract();
            }
            curX = gx0;
            curY = gy0;
        }

        const len = Math.hypot(gx1 - gx0, gy1 - gy0);
        if (len > 0.01) {
            const eVal = len * ePerMm;
            out.push(`G1 X${gx1.toFixed(3)} Y${gy1.toFixed(3)} E${eVal.toFixed(5)} F${fPrint}`);
            curX = gx1;
            curY = gy1;
        }
    }

    if (isBridge && normalFanPercent < 99) {
        const normalPwm = Math.max(0, Math.min(255, Math.round((normalFanPercent / 100) * 255)));
        out.push(`M106 S${normalPwm} ; tilbake til normal viftehastighet`);
    }

    return out;
}

/**
 * Erstatter fragmenterte topplag og legger inn sammenhengende, vegg-til-vegg bro- og topplag
 * i både G-koden og `layers[i].paths` for alle kule-/kuppeltopper.
 */
export function applyTopDomeClosure<T extends LayerLike>(
    gcode: string,
    layers: T[],
    opts: TopDomeClosureOptions,
): { gcode: string; layers: T[]; patchedLayerCount: number } {
    if (opts.vaseMode || !gcode || layers.length < 3) {
        return { gcode, layers, patchedLayerCount: 0 };
    }

    const lineWidth = Math.max(0.25, opts.lineWidthMm || 0.45);
    const minVerticalShellMm = Math.max(0.6, opts.minVerticalShellMm ?? 1.4);
    const [offX, offY] = parseBedOffset(gcode);

    // 0. Forhåndsekstraher indre kaviteter og ytterkonturer for alle lag
    const layerGeoms: LayerGeometry[] = layers.map((layer) => extractLayerGeometry(layer.paths));

    // 1. Finn hvilke lag og indre kaviteter som trenger sammenhengende bro-/topplag
    interface PatchedLayerPlan {
        /** Regioner der gammel sparse/solid infill fjernes helt og erstattes med nytt topplag. */
        replacedRegions: InteriorRegion[];
        allRegionsReplaced: boolean;
        isBridge: boolean;
        segments: Array<[number, number, number, number]>;
        layerHeightMm: number;
    }

    const plans = new Map<number, PatchedLayerPlan>();
    let prevReplacedRegions: InteriorRegion[] = [];

    for (let i = 0; i < layers.length; i++) {
        const layer = layers[i];
        if (i < opts.bottomShellLayers) {
            prevReplacedRegions = [];
            continue;
        }
        const { regions } = layerGeoms[i];
        if (regions.length === 0) {
            prevReplacedRegions = [];
            continue;
        }

        const prevLayer = i > 0 ? layers[i - 1] : null;
        const prevZ = prevLayer ? prevLayer.z : 0;
        const rawDz = layer.z - prevZ;
        const layerHeightMm = Number.isFinite(rawDz) && rawDz > 0.02 && rawDz < 0.6 ? rawDz : 0.2;

        // Finn lookahead-laget som ligger minst `minVerticalShellMm` over dette laget
        let upperIdx = -1;
        const targetZ = layer.z + minVerticalShellMm;
        for (let j = i + 1; j < layers.length; j++) {
            if (layers[j].z >= targetZ - 1e-4) {
                upperIdx = j;
                break;
            }
        }
        const upperOuterShells = upperIdx >= 0 ? layerGeoms[upperIdx].outerShells : [];

        const toReplace: InteriorRegion[] = [];
        const toReinforceShoulder: InteriorRegion[] = [];
        let layerIsBridge = false;

        for (const reg of regions) {
            const stats = measureRegionFill(layer.paths, reg);
            const prevStats = prevLayer ? measureRegionFill(prevLayer.paths, reg) : null;
            const prevCoveringReg = prevReplacedRegions.find((pr) =>
                pointInRegion(reg.centroid[0], reg.centroid[1], pr),
            );
            const coveredByPrevPatch = Boolean(prevCoveringReg);

            const hasSolid = stats.solidLen > 0.2;
            const hasSparse = stats.sparseLen > 0.2;
            const avgSolidSeg = stats.solidSegs > 0 ? stats.solidLen / stats.solidSegs : 99;
            const isFragmented = hasSolid && stats.solidSegs >= 6 && avgSolidSeg < 2.2;
            const hasMixedSparse = hasSolid && hasSparse;
            const prevHadSparse = Boolean(prevStats && prevStats.sparseLen > 0.2);
            const isFirstSolidOverSparse = hasSolid && prevHadSparse && !coveredByPrevPatch;

            // Hvis forrige lag allerede var et bro-/topplag over en krympende kuppelspiss (liten kavitet),
            // fortsett å tette helt opp til spissen uten å fylle en høy vertikal kropp med 100% solid.
            const expectedFullLen = reg.netArea / Math.max(0.25, lineWidth);
            const isShrinkingApex =
                Boolean(prevCoveringReg) &&
                reg.area < (prevCoveringReg?.area ?? 0) * 0.95 &&
                reg.netArea < 60;
            const incompleteDomeContinuation =
                isShrinkingApex && (hasSparse || stats.solidLen < expectedFullLen * 0.72);

            // Vertikal skalltykkelse (PrusaSlicer ensure_vertical_shell_thickness):
            // Hvis ytterkanten eller arealet til denne kaviteten har mindre enn `minVerticalShellMm`
            // solid modell rett over seg, trenger den solid fyll / skulderstøtte.
            const exposure = measureVerticalExposure(reg, upperOuterShells);
            const needsVerticalShell =
                exposure.exposedPerimFraction >= 0.12 || exposure.uncoveredAreaFraction >= 0.12;
            const fullVerticalClosure =
                needsVerticalShell && (exposure.uncoveredAreaFraction >= 0.45 || reg.netArea <= 180);

            // Unngå å fylle hele tverrsnittet på en stor figur bare fordi et lite sidehull/øye
            // gir noen få mm lokalt solid fyll midt inne i en ellers vertikal kropp.
            const isDomeOrRoofCandidate =
                exposure.uncoveredAreaFraction >= 0.35 ||
                (reg.netArea <= 220 && needsVerticalShell);
            const isFullRoofBridge = isFirstSolidOverSparse && !hasSparse;

            if (
                isFullRoofBridge ||
                incompleteDomeContinuation ||
                fullVerticalClosure ||
                (isDomeOrRoofCandidate && (hasMixedSparse || isFragmented || isFirstSolidOverSparse))
            ) {
                toReplace.push(reg);
                if (
                    isFirstSolidOverSparse ||
                    (!coveredByPrevPatch && (hasMixedSparse || prevHadSparse || fullVerticalClosure))
                ) {
                    layerIsBridge = true;
                }
            } else if (needsVerticalShell) {
                // Svært stor kule/kuppel der bare ytre skulderring er tynn: forsterk ringen og behold sparse i midten
                toReinforceShoulder.push(reg);
            }
        }

        if (toReplace.length > 0 || toReinforceShoulder.length > 0) {
            const angle = i % 2 === 0 ? 45 : -45;
            const spacing = lineWidth * 0.96;
            // Litt overlapp (25% av linjebredde) inn i indre veggløkke for solid forankring
            const inset = lineWidth * 0.25;
            const allSegs: Array<[number, number, number, number]> = [];
            for (const reg of toReplace) {
                allSegs.push(...generateRectilinearSegments(reg, spacing, inset, angle));
            }
            for (const reg of toReinforceShoulder) {
                allSegs.push(
                    ...generateRectilinearSegments(
                        reg,
                        spacing,
                        inset,
                        angle,
                        upperOuterShells,
                        lineWidth * 2.0,
                    ),
                );
            }
            if (allSegs.length > 0) {
                plans.set(layer.idx, {
                    replacedRegions: toReplace,
                    allRegionsReplaced:
                        toReplace.length === regions.length && toReinforceShoulder.length === 0,
                    isBridge: layerIsBridge,
                    segments: allSegs,
                    layerHeightMm,
                });
                prevReplacedRegions = toReplace;
                continue;
            }
        }

        prevReplacedRegions = [];
    }

    if (plans.size === 0) {
        return { gcode, layers, patchedLayerCount: 0 };
    }

    // 2. Oppdater 3D-forhåndsvisningsbanene (`layers[i].paths`)
    const updatedLayers = layers.map((layer) => {
        const plan = plans.get(layer.idx);
        if (!plan || !layer.paths) return layer;

        const kept: number[] = [];
        const p = layer.paths;
        for (let i = 0; i + 7 < p.length; i += 8) {
            const role = Math.floor(p[i + 3]) & 15;
            if (role === 2 || role === 3) {
                if (plan.allRegionsReplaced) continue;
                if (plan.replacedRegions.length > 0) {
                    const mx = (p[i] + p[i + 4]) * 0.5;
                    const my = (p[i + 1] + p[i + 5]) * 0.5;
                    if (plan.replacedRegions.some((r) => pointInRegion(mx, my, r))) continue;
                }
            }
            for (let k = 0; k < 8; k++) kept.push(p[i + k]);
        }
        for (const [x0, y0, x1, y1] of plan.segments) {
            kept.push(x0, y0, layer.z, 3, x1, y1, layer.z, lineWidth);
        }
        return { ...layer, paths: new Float32Array(kept) };
    });

    // 3. Oppdater G-koden lag for lag (erstatt kun gamle solid/sparse infill-blokker i berørte regioner)
    const lines = gcode.split('\n');
    const outLines: string[] = [];
    let curLayerIdx = -1;
    let curType = '';
    let curX = 0;
    let curY = 0;
    let injectedForLayer = false;

    const flushInjection = (layerIdx: number) => {
        const plan = plans.get(layerIdx);
        if (!plan || injectedForLayer) return;
        injectedForLayer = true;

        const totalFillLen = plan.segments.reduce(
            (acc, [x0, y0, x1, y1]) => acc + Math.hypot(x1 - x0, y1 - y0),
            0,
        );
        const baseSpeed = plan.isBridge ? opts.bridgeSpeedMmS : opts.topSurfaceSpeedMmS;
        const coolCap =
            opts.slowDownLayerTimeSec > 0 && totalFillLen > 0
                ? Math.max(18, totalFillLen / opts.slowDownLayerTimeSec)
                : baseSpeed;
        const speed = Math.min(baseSpeed, coolCap);

        const block = emitFillGcode(
            plan.segments,
            offX,
            offY,
            plan.layerHeightMm,
            lineWidth,
            opts.flowRatio,
            opts.filamentDiameterMm,
            speed,
            opts.travelSpeedMmS,
            opts.retractLengthMm,
            opts.retractSpeedMmS,
            plan.isBridge,
            opts.fanSpeedPercent,
        );
        outLines.push(...block);
    };

    for (let li = 0; li < lines.length; li++) {
        const line = lines[li];
        const trimmed = line.trim();

        const layerMatch = /^;\s*LAYER\s+(\d+)\b/i.exec(trimmed);
        if (layerMatch) {
            if (curLayerIdx >= 0) flushInjection(curLayerIdx);
            curLayerIdx = Number(layerMatch[1]);
            curType = '';
            injectedForLayer = false;
            outLines.push(line);
            continue;
        }

        if (/^;\s*end\b/i.test(trimmed)) {
            if (curLayerIdx >= 0) flushInjection(curLayerIdx);
            curLayerIdx = -1;
            curType = '';
            outLines.push(line);
            continue;
        }

        if (trimmed.startsWith(';TYPE:')) {
            curType = trimmed.slice(6).trim().toLowerCase();
            const plan = plans.get(curLayerIdx);
            const isReplaceableRole =
                curType === 'internal solid infill' ||
                curType === 'sparse infill' ||
                curType === 'top surface';
            if (plan && plan.allRegionsReplaced && isReplaceableRole) {
                continue;
            }
            outLines.push(line);
            continue;
        }

        const plan = plans.get(curLayerIdx);
        const isReplaceableRole =
            curType === 'internal solid infill' ||
            curType === 'sparse infill' ||
            curType === 'top surface';

        if (plan && isReplaceableRole) {
            if (plan.allRegionsReplaced) {
                continue;
            }
            // Delvis erstatning (flere øyer på samme lag): behold ekstrudering utenfor erstattede regioner
            if (/^G[01]\s/.test(trimmed)) {
                const xm = /X([-\d.]+)/.exec(trimmed);
                const ym = /Y([-\d.]+)/.exec(trimmed);
                const em = /E([-\d.]+)/.exec(trimmed);
                const nx = xm ? Number(xm[1]) : curX;
                const ny = ym ? Number(ym[1]) : curY;
                const prevX = curX;
                const prevY = curY;
                curX = nx;
                curY = ny;
                if (em && Number(em[1]) > 0 && (xm || ym) && plan.replacedRegions.length > 0) {
                    const mx = (prevX + nx) * 0.5 - offX;
                    const my = (prevY + ny) * 0.5 - offY;
                    if (plan.replacedRegions.some((r) => pointInRegion(mx, my, r))) {
                        continue;
                    }
                }
            }
            outLines.push(line);
            continue;
        }

        if (/^G[01]\s/.test(trimmed)) {
            const xm = /X([-\d.]+)/.exec(trimmed);
            const ym = /Y([-\d.]+)/.exec(trimmed);
            if (xm) curX = Number(xm[1]);
            if (ym) curY = Number(ym[1]);
        }

        outLines.push(line);
    }

    if (curLayerIdx >= 0) flushInjection(curLayerIdx);

    return {
        gcode: outLines.join('\n'),
        layers: updatedLayers,
        patchedLayerCount: plans.size,
    };
}
