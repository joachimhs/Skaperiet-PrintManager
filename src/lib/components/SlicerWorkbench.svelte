<script lang="ts">
    import { onMount, onDestroy, tick } from 'svelte';
    import * as THREE from 'three';
    import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
    import { saveAs } from 'file-saver';
    import { createRenderer } from '$lib/webgl';
    import { printers, uploadedFiles, fetchUploadedFiles } from '$lib/stores/printerStore';
    import PreviousStlPicker from '$lib/components/PreviousStlPicker.svelte';
    import RecentUploadedFiles from '$lib/components/RecentUploadedFiles.svelte';
    import StudentFilenameModal from '$lib/components/StudentFilenameModal.svelte';
    import PrintChecklistModal from '$lib/components/PrintChecklistModal.svelte';
    import {
        prepareStlBuffer,
        preparePartsForSlicing,
        buildSeparatedPreviewGeometries,
        sliceInBrowser,
        cancelBrowserSlice,
        formatPrintTime,
        getLayerMetrics,
        injectColorChangePauses,
        INFILL_PATTERNS,
        type PrimeMode,
        type SupportStyle,
        type SlicerProfile,
        type SliceOutcome,
        type PreparedStl,
    } from '$lib/browserSlicer';
    import { splitStlIntoParts, type StlPart } from '$lib/stlObjects';

    import type { SlicerTuning } from '$lib/slicerTuning';

    export let selectedPrinterName: string = '';
    export let tuningVersion: number = 0;

    let profiles: SlicerProfile[] = [];
    let defaultTuning: SlicerTuning | null = null;
    let printerTunings: Record<string, SlicerTuning> = {};
    let lastSlicedTuningKey = '';
    $: baseProfile = profiles[0] ?? null;
    $: activeTuning =
        (selectedPrinterName && printerTunings[selectedPrinterName]) || defaultTuning;
    $: activeTuningKey = JSON.stringify(activeTuning ?? null);
    $: if (sliceResult && lastSlicedTuningKey && activeTuningKey !== lastSlicedTuningKey) {
        sliceDirty = true;
    }

    // ── Enkle overstyringer (barna kan ikke skru opp hastigheten) ────────────
    let scalePercent = 100;
    let baseCutMm = 0;
    let adaptiveLayerHeight = true;
    let adaptiveMinLayerHeightMm = 0.12;
    let adaptiveMaxLayerHeightMm = 0.28;
    let layerHeightMm = 0.2;

    const ADAPTIVE_MIN_BOUND = 0.12;
    const ADAPTIVE_MAX_BOUND = 0.28;
    const ADAPTIVE_STEP = 0.04;
    const ADAPTIVE_STOPS = [0.12, 0.16, 0.2, 0.24, 0.28];

    $: adaptiveMinPct =
        ((adaptiveMinLayerHeightMm - ADAPTIVE_MIN_BOUND) /
            (ADAPTIVE_MAX_BOUND - ADAPTIVE_MIN_BOUND)) *
        100;
    $: adaptiveMaxPct =
        ((adaptiveMaxLayerHeightMm - ADAPTIVE_MIN_BOUND) /
            (ADAPTIVE_MAX_BOUND - ADAPTIVE_MIN_BOUND)) *
        100;

    function formatLayerMm(v: number): string {
        return v.toFixed(2).replace('.', ',');
    }

    function handleAdaptiveMinInput(e: Event) {
        const raw = Number((e.currentTarget as HTMLInputElement).value);
        if (!Number.isFinite(raw)) return;
        const clamped = Math.min(adaptiveMaxLayerHeightMm, Math.max(ADAPTIVE_MIN_BOUND, Math.round(raw * 100) / 100));
        adaptiveMinLayerHeightMm = clamped;
        (e.currentTarget as HTMLInputElement).value = String(clamped);
        markDirty();
    }

    function handleAdaptiveMaxInput(e: Event) {
        const raw = Number((e.currentTarget as HTMLInputElement).value);
        if (!Number.isFinite(raw)) return;
        const clamped = Math.max(adaptiveMinLayerHeightMm, Math.min(ADAPTIVE_MAX_BOUND, Math.round(raw * 100) / 100));
        adaptiveMaxLayerHeightMm = clamped;
        (e.currentTarget as HTMLInputElement).value = String(clamped);
        markDirty();
    }
    let infillPercent = 15;
    let infillPattern = 'adaptivecubic';
    let primeMode: PrimeMode = 'line';
    let slowFirstLayer = true;
    let supports = false;
    let supportStyle: SupportStyle = 'grid';
    let brim = false;
    let strongWalls = false;
    let zHop = false;
    let ironing = false;
    let vaseMode = false;
    let colorChangeLayers: number[] = [];

    $: activeInfillPattern =
        INFILL_PATTERNS.find((p) => p.id === infillPattern) ?? INFILL_PATTERNS[0];

    // ── Fil- og slicing-tilstand ─────────────────────────────────────────────
    let fileInput: HTMLInputElement;
    let dragActive = false;
    let showPreviousPicker = false;
    let loadingPrevious = false;
    let previousFilter = '';
    let pendingUpload: {
        originalName: string;
        initialProjectName: string;
        buffer: ArrayBuffer;
    } | null = null;

    let fileName = '';
    let rawStlBuffer: ArrayBuffer | null = null;
    let prepared: PreparedStl | null = null;

    // ── Separering av objekter i STL før slicing ─────────────────────────────
    let stlParts: StlPart[] = [];
    let excludedPartIds: Set<number> = new Set();
    let separateMode = false;
    let hoveredPartId: number | null = null;
    let partActionHint = '';

    $: hasMultipleParts = stlParts.length > 1;
    $: removedPartCount = excludedPartIds.size;
    $: activePartCount = Math.max(0, stlParts.length - removedPartCount);
    $: hoveredPart = hoveredPartId !== null ? stlParts.find((p) => p.id === hoveredPartId) ?? null : null;

    let viewMode: 'model' | 'sliced' | 'first-layer' = 'model';
    let slicing = false;
    let slicePhase: 'load' | 'slice' = 'slice';
    let progressPct = 0;
    let sliceResult: SliceOutcome | null = null;
    let sliceDirty = false;
    let sliceError = '';
    let webglError = false;

    let visibleLayer = 1;
    let singleLayerOnly = false;
    let showTravel = false;
    $: activeLayerMetrics = sliceResult?.layers
        ? getLayerMetrics(sliceResult.layers, visibleLayer - 1)
        : null;

    let sending = false;
    let sendFeedback: { ok: boolean; text: string } | null = null;
    let showPrintChecklist = false;

    $: availablePrinters = [...$printers]
        .filter((p) => p.state?.text === 'Operational')
        .sort((a, b) => (a.number ?? 999) - (b.number ?? 999));
    $: selectedPrinter = $printers.find((p) => p.printer === selectedPrinterName) ?? null;
    $: canStartPrint = Boolean(
        sliceResult &&
            !slicing &&
            !sending &&
            selectedPrinter &&
            selectedPrinter.state?.text === 'Operational',
    );

    // ── Three.js 3D-visning (både STL-modell og slicede lag) ─────────────────
    let canvasHost: HTMLDivElement;
    let renderer: THREE.WebGLRenderer | null = null;
    let scene: THREE.Scene | null = null;
    let camera: THREE.PerspectiveCamera | null = null;
    let controls: OrbitControls | null = null;
    let modelGroup: THREE.Group | null = null;
    let layersGroup: THREE.Group | null = null;
    let plateMat: THREE.MeshBasicMaterial | null = null;
    let lightGrid: THREE.GridHelper | null = null;
    let darkGrid: THREE.GridHelper | null = null;
    let layerLines: Array<THREE.LineSegments | null> = [];
    let layerTravelLines: Array<THREE.LineSegments | null> = [];
    let partMeshes: Map<number, THREE.Mesh> = new Map();
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    let pointerDownPos: { x: number; y: number } | null = null;
    let rafId: number | null = null;
    let resizeObs: ResizeObserver | null = null;

    // Maksimalt distinkte høykontrastfarger mot mørk bakgrunn:
    // (three-slicer koding: 0 = travel, 1 = vegger, 2 = infill, 3 = topp/bunn, 4 = skirt/brim, 5 = støtte)
    const ROLE_COLORS: Record<number, [number, number, number]> = {
        1: [1.0, 0.23, 0.42],  // vegger (korallrød #ff3b6b)
        2: [0.13, 0.90, 0.41], // infill (klar grønn #22e568)
        3: [1.0, 0.84, 0.04],  // topp/bunn (knallgul #ffd60a)
        4: [0.0, 0.83, 1.0],   // skirt / brim (elektrisk cyan #00d4ff)
        5: [0.70, 0.40, 1.0],  // støtte (klar lilla #b366ff)
    };
    const DEFAULT_COLOR: [number, number, number] = [0.38, 0.65, 0.98];
    const TRAVEL_COLOR: [number, number, number] = [0.58, 0.64, 0.72];

    function initViewer() {
        if (!canvasHost || renderer) return;
        const created = createRenderer({ antialias: true });
        if (!created) {
            webglError = true;
            return;
        }

        const w = Math.max(canvasHost.clientWidth, 320);
        const h = Math.max(canvasHost.clientHeight, 360);

        scene = new THREE.Scene();
        scene.background = new THREE.Color(viewMode === 'sliced' ? 0x0f172a : 0xf8fafc);

        camera = new THREE.PerspectiveCamera(40, w / h, 0.5, 2500);
        camera.position.set(140, 120, 150);

        renderer = created;
        renderer.domElement.style.position = 'absolute';
        renderer.domElement.style.inset = '0';
        renderer.domElement.style.width = '100%';
        renderer.domElement.style.height = '100%';
        renderer.domElement.style.display = 'block';
        renderer.setSize(w, h, false);
        canvasHost.appendChild(renderer.domElement);

        controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;

        renderer.domElement.addEventListener('pointerdown', handleCanvasPointerDown);
        renderer.domElement.addEventListener('pointermove', handleCanvasPointerMove);
        renderer.domElement.addEventListener('pointerup', handleCanvasPointerUp);
        renderer.domElement.addEventListener('pointerleave', handleCanvasPointerLeave);

        // Lys for STL-modellen
        const amb = new THREE.AmbientLight(0xffffff, 0.75);
        scene.add(amb);
        const dir1 = new THREE.DirectionalLight(0xffffff, 0.75);
        dir1.position.set(120, 200, 140);
        scene.add(dir1);
        const dir2 = new THREE.DirectionalLight(0xffffff, 0.35);
        dir2.position.set(-120, 100, -100);
        scene.add(dir2);

        // Neptune 4 byggeplate (235×235 mm) — bytter farge mellom lys STL-visning og mørk høykontrast slicer-visning
        const plateGeo = new THREE.PlaneGeometry(235, 235);
        plateMat = new THREE.MeshBasicMaterial({
            color: viewMode === 'sliced' ? 0x1e293b : 0xffffff,
            side: THREE.DoubleSide,
        });
        const plate = new THREE.Mesh(plateGeo, plateMat);
        plate.rotation.x = -Math.PI / 2;
        plate.position.y = -0.15;
        scene.add(plate);

        lightGrid = new THREE.GridHelper(235, 24, 0x94a3b8, 0xe2e8f0);
        darkGrid = new THREE.GridHelper(235, 24, 0x475569, 0x283548);
        lightGrid.visible = viewMode !== 'sliced';
        darkGrid.visible = viewMode === 'sliced';
        scene.add(lightGrid);
        scene.add(darkGrid);

        modelGroup = new THREE.Group();
        layersGroup = new THREE.Group();
        scene.add(modelGroup);
        scene.add(layersGroup);

        let lastW = w;
        let lastH = h;
        resizeObs = new ResizeObserver(() => {
            if (!canvasHost || !renderer || !camera) return;
            const nw = Math.max(canvasHost.clientWidth, 200);
            const nh = Math.max(canvasHost.clientHeight, 200);
            if (nw === lastW && nh === lastH) return;
            lastW = nw;
            lastH = nh;
            camera.aspect = nw / nh;
            camera.updateProjectionMatrix();
            renderer.setSize(nw, nh, false);
        });
        resizeObs.observe(canvasHost);

        const loop = () => {
            rafId = requestAnimationFrame(loop);
            controls?.update();
            if (renderer && scene && camera) renderer.render(scene, camera);
        };
        loop();
    }

    function disposeGroup(group: THREE.Group | null) {
        if (!group) return;
        if (group === modelGroup) partMeshes.clear();
        while (group.children.length > 0) {
            const child = group.children[0] as THREE.Mesh;
            group.remove(child);
            child.geometry?.dispose?.();
            const mat = child.material as THREE.Material | THREE.Material[] | undefined;
            if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
            else mat?.dispose?.();
        }
    }

    let lastSlicedBox: THREE.Box3 | null = null;

    function frameBox(box: THREE.Box3) {
        if (!camera || !controls || box.isEmpty()) return;
        const center = box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3());
        const dist = Math.max(size.x, size.y, size.z, 40) * 1.9;
        controls.target.copy(center);
        camera.position.set(center.x + dist * 0.72, center.y + dist * 0.65, center.z + dist * 0.72);
        controls.update();
    }

    function frameTopDown(box: THREE.Box3 | null) {
        if (!camera || !controls) return;
        const center = box && !box.isEmpty() ? box.getCenter(new THREE.Vector3()) : new THREE.Vector3(0, 0, 0);
        const size = box && !box.isEmpty() ? box.getSize(new THREE.Vector3()) : new THREE.Vector3(80, 10, 80);
        const dist = Math.max(size.x, size.z, 45) * 1.65;
        controls.target.set(center.x, 0.2, center.z);
        // Liten Z-offset så OrbitControls unngår gimbal lock rett over polen
        camera.position.set(center.x, dist, center.z + 0.01);
        controls.update();
    }

    function selectViewMode(mode: 'model' | 'sliced' | 'first-layer') {
        if (mode !== 'model' && separateMode) {
            exitSeparateMode();
        }
        viewMode = mode;
        if (mode === 'first-layer') {
            visibleLayer = 1;
            singleLayerOnly = true;
            frameTopDown(lastSlicedBox);
        } else if (mode === 'sliced') {
            singleLayerOnly = false;
            if (sliceResult) {
                visibleLayer = Math.max(1, sliceResult.layers.length || sliceResult.layerCount);
            }
            if (lastSlicedBox && !lastSlicedBox.isEmpty()) frameBox(lastSlicedBox);
        }
    }

    let hasFramedModel = false;

    function renderModelMesh(prep: PreparedStl, shouldFrame = false) {
        disposeGroup(modelGroup);
        if (!modelGroup) return;
        const mat = new THREE.MeshStandardMaterial({
            color: 0x207770,
            roughness: 0.45,
            metalness: 0.08,
        });
        const mesh = new THREE.Mesh(prep.previewGeometry.clone(), mat);
        modelGroup.add(mesh);
        if (shouldFrame) {
            frameBox(new THREE.Box3().setFromObject(mesh));
            hasFramedModel = true;
        }
    }

    function updatePartMeshMaterials() {
        for (const part of stlParts) {
            const mesh = partMeshes.get(part.id);
            if (!mesh) continue;
            const mat = mesh.material as THREE.MeshStandardMaterial;
            const isExcluded = excludedPartIds.has(part.id);
            const isHovered = hoveredPartId === part.id;
            if (isExcluded) {
                mat.color.setHex(0x94a3b8);
                mat.transparent = true;
                mat.opacity = isHovered ? 0.36 : 0.16;
                mat.depthWrite = false;
                mat.emissive.setHex(isHovered ? 0x334155 : 0x000000);
                mat.emissiveIntensity = isHovered ? 0.25 : 0;
            } else {
                mat.color.setHex(part.colorHex);
                mat.transparent = false;
                mat.opacity = 1;
                mat.depthWrite = true;
                mat.emissive.setHex(isHovered ? part.colorHex : 0x000000);
                mat.emissiveIntensity = isHovered ? 0.35 : 0;
            }
            mat.needsUpdate = true;
        }
    }

    function renderSeparatedParts(shouldFrame = false) {
        disposeGroup(modelGroup);
        if (!modelGroup || stlParts.length === 0) return;

        const geoms = buildSeparatedPreviewGeometries(stlParts, scalePercent, baseCutMm);
        const totalBox = new THREE.Box3();
        for (const part of stlParts) {
            const geom = geoms.get(part.id);
            if (!geom) continue;
            const posAttr = geom.getAttribute('position');
            if (!posAttr || posAttr.count < 3) {
                geom.dispose();
                continue;
            }
            const mat = new THREE.MeshStandardMaterial({
                color: part.colorHex,
                roughness: 0.45,
                metalness: 0.08,
            });
            const mesh = new THREE.Mesh(geom, mat);
            mesh.userData.partId = part.id;
            modelGroup.add(mesh);
            partMeshes.set(part.id, mesh);
            totalBox.expandByObject(mesh);
        }

        updatePartMeshMaterials();
        if (shouldFrame && !totalBox.isEmpty()) {
            frameBox(totalBox);
            hasFramedModel = true;
        }
    }

    function pickPartIdAtEvent(ev: PointerEvent): number | null {
        if (!separateMode || viewMode !== 'model' || !renderer || !camera || partMeshes.size === 0) {
            return null;
        }
        const rect = renderer.domElement.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return null;
        pointerNdc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
        pointerNdc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointerNdc, camera);
        const hits = raycaster.intersectObjects(Array.from(partMeshes.values()), false);
        if (hits.length === 0) return null;
        const partId = hits[0].object.userData?.partId;
        return typeof partId === 'number' ? partId : null;
    }

    function handleCanvasPointerDown(ev: PointerEvent) {
        if (ev.button !== 0 || !separateMode || viewMode !== 'model') return;
        pointerDownPos = { x: ev.clientX, y: ev.clientY };
    }

    function handleCanvasPointerMove(ev: PointerEvent) {
        if (!separateMode || viewMode !== 'model') {
            if (hoveredPartId !== null) hoveredPartId = null;
            if (renderer && renderer.domElement.style.cursor) renderer.domElement.style.cursor = '';
            return;
        }
        const picked = pickPartIdAtEvent(ev);
        if (picked !== hoveredPartId) hoveredPartId = picked;
        if (renderer) renderer.domElement.style.cursor = picked !== null ? 'pointer' : '';
    }

    function handleCanvasPointerUp(ev: PointerEvent) {
        if (!pointerDownPos || ev.button !== 0) {
            pointerDownPos = null;
            return;
        }
        const dist = Math.hypot(ev.clientX - pointerDownPos.x, ev.clientY - pointerDownPos.y);
        pointerDownPos = null;
        if (dist < 6 && separateMode && viewMode === 'model') {
            const picked = pickPartIdAtEvent(ev);
            if (picked !== null) togglePartExcluded(picked);
        }
    }

    function handleCanvasPointerLeave() {
        pointerDownPos = null;
        if (hoveredPartId !== null) hoveredPartId = null;
        if (renderer && renderer.domElement.style.cursor) renderer.domElement.style.cursor = '';
    }

    $: if (separateMode && partMeshes.size > 0) {
        // Reager på endringer i valgte objekter og hover
        excludedPartIds;
        hoveredPartId;
        updatePartMeshMaterials();
    }

    function renderSlicedLayers(outcome: SliceOutcome, shouldFrame = false) {
        disposeGroup(layersGroup);
        layerLines = [];
        layerTravelLines = [];
        if (!layersGroup) return;

        const box = new THREE.Box3();
        for (const layer of outcome.layers) {
            const paths = layer.paths;
            if (!paths || paths.length < 8) {
                layerLines.push(null);
                layerTravelLines.push(null);
                continue;
            }
            const segCount = Math.floor(paths.length / 8);
            const printPos: number[] = [];
            const printCol: number[] = [];
            const travelPos: number[] = [];
            const travelCol: number[] = [];

            for (let s = 0; s < segCount; s++) {
                const base = s * 8;
                const x0 = paths[base];
                const y0 = paths[base + 1];
                const z0 = paths[base + 2];
                const role = Math.floor(paths[base + 3]) & 15;
                const x1 = paths[base + 4];
                const y1 = paths[base + 5];
                const z1 = paths[base + 6];

                if (role === 0) {
                    travelPos.push(x0, z0, -y0, x1, z1, -y1);
                    travelCol.push(
                        TRAVEL_COLOR[0], TRAVEL_COLOR[1], TRAVEL_COLOR[2],
                        TRAVEL_COLOR[0], TRAVEL_COLOR[1], TRAVEL_COLOR[2],
                    );
                } else {
                    const [r, g, b] = ROLE_COLORS[role] ?? DEFAULT_COLOR;
                    printPos.push(x0, z0, -y0, x1, z1, -y1);
                    printCol.push(r, g, b, r, g, b);
                    box.expandByPoint(new THREE.Vector3(x0, z0, -y0));
                    box.expandByPoint(new THREE.Vector3(x1, z1, -y1));
                }
            }

            if (printPos.length >= 6) {
                const geom = new THREE.BufferGeometry();
                geom.setAttribute('position', new THREE.Float32BufferAttribute(printPos, 3));
                geom.setAttribute('color', new THREE.Float32BufferAttribute(printCol, 3));
                const mat = new THREE.LineBasicMaterial({
                    vertexColors: true,
                    transparent: true,
                    opacity: 1,
                });
                const lines = new THREE.LineSegments(geom, mat);
                layersGroup.add(lines);
                layerLines.push(lines);
            } else {
                layerLines.push(null);
            }

            if (travelPos.length >= 6) {
                const geom = new THREE.BufferGeometry();
                geom.setAttribute('position', new THREE.Float32BufferAttribute(travelPos, 3));
                geom.setAttribute('color', new THREE.Float32BufferAttribute(travelCol, 3));
                const mat = new THREE.LineBasicMaterial({
                    vertexColors: true,
                    transparent: true,
                    opacity: 0.5,
                });
                const tLines = new THREE.LineSegments(geom, mat);
                tLines.visible = false;
                layersGroup.add(tLines);
                layerTravelLines.push(tLines);
            } else {
                layerTravelLines.push(null);
            }
        }

        lastSlicedBox = box.isEmpty() ? null : box.clone();
        if (shouldFrame && !box.isEmpty()) {
            frameBox(box);
            hasFramedModel = true;
        }
    }

    $: if (modelGroup && layersGroup) {
        const isSliced = viewMode === 'sliced' || viewMode === 'first-layer';
        modelGroup.visible = !isSliced;
        layersGroup.visible = isSliced;
        if (scene) scene.background = new THREE.Color(isSliced ? 0x0f172a : 0xf8fafc);
        if (plateMat) plateMat.color.setHex(isSliced ? 0x1e293b : 0xffffff);
        if (lightGrid) lightGrid.visible = !isSliced;
        if (darkGrid) darkGrid.visible = isSliced;
    }

    $: {
        const cap = visibleLayer;
        const onlyOne = singleLayerOnly;
        const travelOn = showTravel;
        const highlightDark = !onlyOne && cap > 1;
        for (let i = 0; i < layerLines.length; i++) {
            const isTop = i === cap - 1;
            const visible = onlyOne ? isTop : i < cap;
            const line = layerLines[i];
            if (line) {
                line.visible = visible;
                const mat = line.material as THREE.LineBasicMaterial;
                // Tegn gjeldende øverste lag i mørk farge over lyse underlag så kuttflaten skiller seg tydelig ut
                if (isTop && highlightDark) {
                    mat.color.setHex(0x111827);
                    mat.opacity = 1.0;
                } else {
                    mat.color.setHex(0xffffff);
                    mat.opacity = onlyOne ? 1.0 : 0.85;
                }
            }
            const tLine = layerTravelLines[i];
            if (tLine) {
                tLine.visible = visible && travelOn;
                (tLine.material as THREE.LineBasicMaterial).opacity = isTop || onlyOne ? 0.65 : 0.18;
            }
        }
    }

    // ── Filhåndtering ────────────────────────────────────────────────────────
    function handleInfillNumberInput(e: Event) {
        const raw = Number((e.currentTarget as HTMLInputElement).value);
        if (!Number.isFinite(raw)) return;
        infillPercent = Math.max(0, Math.min(100, Math.round(raw)));
        markDirty();
    }

    function markDirty() {
        if (sliceResult) sliceDirty = true;
    }

    async function loadStlArrayBuffer(name: string, buf: ArrayBuffer) {
        fileName = name;
        rawStlBuffer = buf;
        stlParts = splitStlIntoParts(buf);
        excludedPartIds = new Set();
        separateMode = false;
        hoveredPartId = null;
        partActionHint = '';
        scalePercent = 100;
        baseCutMm = 0;
        colorChangeLayers = [];
        sliceResult = null;
        sliceDirty = false;
        sliceError = '';
        sendFeedback = null;
        showPreviousPicker = false;

        await tick();
        initViewer();
        hasFramedModel = false;
        rebuildPrepared(true);
        await runSlice();
    }

    function rebuildPrepared(shouldFrame = false) {
        if (!rawStlBuffer) return;
        const prevGeometry = prepared?.previewGeometry;
        if (stlParts.length > 0 && excludedPartIds.size > 0) {
            prepared = preparePartsForSlicing(stlParts, excludedPartIds, scalePercent, baseCutMm);
        } else {
            prepared = prepareStlBuffer(rawStlBuffer, scalePercent, baseCutMm);
        }
        prevGeometry?.dispose();

        if (separateMode && hasMultipleParts) {
            renderSeparatedParts(shouldFrame);
        } else {
            renderModelMesh(prepared, shouldFrame);
        }
    }

    function enterSeparateMode() {
        if (!hasMultipleParts) return;
        if (slicing) {
            cancelBrowserSlice();
            slicing = false;
        }
        separateMode = true;
        viewMode = 'model';
        partActionHint = '';
        renderSeparatedParts(false);
    }

    function exitSeparateMode() {
        separateMode = false;
        hoveredPartId = null;
        partActionHint = '';
        if (renderer) renderer.domElement.style.cursor = '';
        if (prepared) renderModelMesh(prepared, false);
    }

    function toggleSeparateMode() {
        if (separateMode) exitSeparateMode();
        else enterSeparateMode();
    }

    function togglePartExcluded(partId: number) {
        partActionHint = '';
        const next = new Set(excludedPartIds);
        if (next.has(partId)) {
            next.delete(partId);
        } else {
            if (stlParts.length - next.size <= 1) {
                partActionHint = 'Minst ett objekt må være igjen i utskriften.';
                return;
            }
            next.add(partId);
        }
        excludedPartIds = next;
        baseCutMm = 0;
        colorChangeLayers = [];
        rebuildPrepared(false);
        if (sliceResult) sliceDirty = true;
    }

    function restoreAllParts() {
        if (excludedPartIds.size === 0) return;
        excludedPartIds = new Set();
        partActionHint = '';
        baseCutMm = 0;
        colorChangeLayers = [];
        rebuildPrepared(false);
        if (sliceResult) sliceDirty = true;
    }

    async function sliceSelectedParts() {
        exitSeparateMode();
        await runSlice();
    }

    function formatScaledPartSize(part: StlPart): string {
        const f = (Number(scalePercent) || 100) / 100;
        const x = Math.round(part.sizeMm[0] * f);
        const y = Math.round(part.sizeMm[1] * f);
        const z = Math.round(part.sizeMm[2] * f);
        return `${x}×${y}×${z} mm`;
    }

    function handleScaleInput() {
        baseCutMm = 0;
        rebuildPrepared(false);
        if (sliceResult) sliceDirty = true;
    }

    async function startFromSelectedLayer() {
        if (!sliceResult || !rawStlBuffer || visibleLayer <= 1 || slicing) return;
        const prevLayer = sliceResult.layers[visibleLayer - 2];
        const cutDelta = prevLayer ? prevLayer.z : (visibleLayer - 1) * layerHeightMm;
        if (!Number.isFinite(cutDelta) || cutDelta <= 0) return;
        baseCutMm = Math.round((baseCutMm + cutDelta) * 100) / 100;
        colorChangeLayers = [];
        rebuildPrepared(false);
        await runSlice();
    }

    async function resetBaseCut() {
        if (!rawStlBuffer || baseCutMm <= 0 || slicing) return;
        baseCutMm = 0;
        colorChangeLayers = [];
        rebuildPrepared(false);
        await runSlice();
    }

    function toggleColorChangeAtLayer(layerNum: number) {
        if (layerNum <= 1) return;
        if (colorChangeLayers.includes(layerNum)) {
            colorChangeLayers = colorChangeLayers.filter((n) => n !== layerNum);
        } else {
            colorChangeLayers = [...colorChangeLayers, layerNum].sort((a, b) => a - b);
        }
    }

    function getFinalGcode(): string {
        if (!sliceResult) return '';
        return injectColorChangePauses(sliceResult.gcode, colorChangeLayers);
    }

    async function handleFileSelect(file: File | undefined | null) {
        if (!file) return;
        if (!file.name.toLowerCase().endsWith('.stl')) {
            sliceError = 'Kun .stl-filer støttes.';
            if (fileInput) fileInput.value = '';
            return;
        }
        sliceError = '';
        const buf = await file.arrayBuffer();
        if (fileInput) fileInput.value = '';
        pendingUpload = {
            originalName: file.name,
            initialProjectName: file.name.replace(/\.stl$/i, ''),
            buffer: buf,
        };
    }

    async function handleConfirmPendingUpload(
        e: CustomEvent<{ firstName: string; projectName: string; baseName: string }>,
    ) {
        if (!pendingUpload) return;
        const { buffer } = pendingUpload;
        const finalName = `${e.detail.baseName}.stl`;
        pendingUpload = null;
        await loadStlArrayBuffer(finalName, buffer);
    }

    function handleCancelPendingUpload() {
        pendingUpload = null;
    }

    function handleDrop(e: DragEvent) {
        e.preventDefault();
        dragActive = false;
        const file = e.dataTransfer?.files?.[0];
        handleFileSelect(file);
    }

    async function openPreviousPicker() {
        showPreviousPicker = !showPreviousPicker;
        if (showPreviousPicker) {
            loadingPrevious = true;
            try {
                await fetchUploadedFiles();
            } finally {
                loadingPrevious = false;
            }
        }
    }

    async function selectPreviousFile(name: string) {
        sliceError = '';
        try {
            const res = await fetch(`/api/stl/${encodeURIComponent(name)}`);
            if (!res.ok) throw new Error('Kunne ikke hente STL-filen.');
            const buf = await res.arrayBuffer();
            await loadStlArrayBuffer(name, buf);
        } catch (err) {
            sliceError = err instanceof Error ? err.message : 'Kunne ikke laste filen.';
        }
    }

    async function runSlice() {
        if (!prepared || !baseProfile || slicing) return;
        if (separateMode) exitSeparateMode();
        slicing = true;
        sliceError = '';
        sendFeedback = null;
        progressPct = 0;
        slicePhase = 'slice';

        try {
            const outcome = await sliceInBrowser(
                prepared.buffer,
                baseProfile,
                {
                    layerHeightMm,
                    adaptiveLayerHeight,
                    adaptiveMinLayerHeightMm,
                    adaptiveMaxLayerHeightMm,
                    infillPercent,
                    infillPattern,
                    primeMode,
                    slowFirstLayer,
                    supports: vaseMode ? false : supports,
                    supportStyle,
                    brim,
                    strongWalls,
                    zHop,
                    ironing: vaseMode ? false : ironing,
                    vaseMode,
                    colorChangeLayers: [...colorChangeLayers],
                },
                (done, total, phase) => {
                    slicePhase = phase;
                    if (total > 0) progressPct = Math.min(100, Math.round((done / total) * 100));
                },
                activeTuning,
            );
            sliceResult = outcome;
            const totalLayers = outcome.layers.length || outcome.layerCount;
            colorChangeLayers = colorChangeLayers.filter((n) => n >= 2 && n <= totalLayers);
            sliceDirty = false;
            lastSlicedTuningKey = activeTuningKey;
            if (viewMode === 'first-layer') {
                visibleLayer = 1;
                singleLayerOnly = true;
                renderSlicedLayers(outcome, false);
                frameTopDown(lastSlicedBox);
            } else {
                visibleLayer = Math.max(1, outcome.layers.length || outcome.layerCount);
                singleLayerOnly = false;
                renderSlicedLayers(outcome, !hasFramedModel);
                viewMode = 'sliced';
            }
        } catch (err) {
            sliceError = err instanceof Error ? err.message : 'Slicing feilet.';
        } finally {
            slicing = false;
        }
    }

    function handleDownloadGcode() {
        if (!sliceResult) return;
        const base = (fileName || 'modell').replace(/\.stl$/i, '');
        saveAs(new Blob([getFinalGcode()], { type: 'text/plain;charset=utf-8' }), `${base}.gcode`);
    }

    function requestStartPrint() {
        if (!sliceResult || !prepared || !selectedPrinter || sending) return;
        sendFeedback = null;
        showPrintChecklist = true;
    }

    async function handleStartPrint() {
        if (!sliceResult || !prepared || !selectedPrinter || sending) return;
        showPrintChecklist = false;
        sending = true;
        sendFeedback = null;
        try {
            const base = (fileName || 'modell').replace(/\.stl$/i, '');
            const gcodeName = `${base}.gcode`;
            const form = new FormData();
            form.append('printer', selectedPrinter.printer);
            form.append('filename', gcodeName);
            form.append('gcode', new Blob([getFinalGcode()], { type: 'text/plain' }), gcodeName);
            form.append('stl', new Blob([prepared.buffer], { type: 'model/stl' }), `${base}.stl`);

            const res = await fetch('/api/print-gcode', { method: 'POST', body: form });
            const data = await res.json().catch(() => ({}));
            sendFeedback = {
                ok: Boolean(res.ok && data?.success),
                text:
                    data?.message ||
                    (res.ok
                        ? `Utskriften er startet på ${selectedPrinter.printer}!`
                        : 'Kunne ikke starte utskriften.'),
            };
        } catch (err) {
            sendFeedback = {
                ok: false,
                text: err instanceof Error ? err.message : 'Nettverksfeil ved oppstart av utskrift.',
            };
        } finally {
            sending = false;
        }
    }

    async function loadProfilesAndTuning() {
        try {
            const res = await fetch('/api/slicer-profiles');
            if (res.ok) {
                const data = await res.json();
                if (Array.isArray(data.profiles) && data.profiles.length > 0) {
                    profiles = data.profiles;
                }
                if (data.defaultTuning) defaultTuning = data.defaultTuning;
                if (data.printerTunings && typeof data.printerTunings === 'object') {
                    printerTunings = data.printerTunings;
                }
            }
        } catch (err) {
            console.error('Kunne ikke hente slicer-profiler:', err);
        }
    }

    let prevTuningVersion = tuningVersion;
    $: if (tuningVersion !== prevTuningVersion) {
        prevTuningVersion = tuningVersion;
        loadProfilesAndTuning();
    }

    let recentPollTimer: ReturnType<typeof setInterval> | null = null;

    async function refreshUploadedFilesList() {
        loadingPrevious = true;
        try {
            await fetchUploadedFiles();
        } finally {
            loadingPrevious = false;
        }
    }

    onMount(async () => {
        await Promise.all([loadProfilesAndTuning(), refreshUploadedFilesList()]);

        // Direkte lenke fra Akse (?stl=Filnavn.stl) laster modellen rett inn i sliceren
        const requestedStl = new URLSearchParams(window.location.search).get('stl');
        if (requestedStl && requestedStl.trim()) {
            await selectPreviousFile(requestedStl.trim());
        }

        // Hold «Nylig innsendte filer» fersk mens eleven er på startskjermen
        recentPollTimer = setInterval(() => {
            if (!rawStlBuffer) {
                fetchUploadedFiles();
            }
        }, 15000);
    });

    onDestroy(() => {
        if (recentPollTimer) clearInterval(recentPollTimer);
        if (slicing) cancelBrowserSlice();
        if (rafId !== null) cancelAnimationFrame(rafId);
        resizeObs?.disconnect();
        if (renderer?.domElement) {
            renderer.domElement.removeEventListener('pointerdown', handleCanvasPointerDown);
            renderer.domElement.removeEventListener('pointermove', handleCanvasPointerMove);
            renderer.domElement.removeEventListener('pointerup', handleCanvasPointerUp);
            renderer.domElement.removeEventListener('pointerleave', handleCanvasPointerLeave);
        }
        prepared?.previewGeometry?.dispose();
        disposeGroup(modelGroup);
        disposeGroup(layersGroup);
        controls?.dispose();
        renderer?.dispose();
    });
</script>

<section
    class="workbench"
    class:drag-active={dragActive}
    aria-label="Slice og skriv ut STL"
    on:dragover|preventDefault={() => (dragActive = true)}
    on:dragleave={() => (dragActive = false)}
    on:drop={handleDrop}
>
    <input
        bind:this={fileInput}
        type="file"
        accept=".stl"
        class="sr-only"
        on:change={(e) => handleFileSelect(e.currentTarget.files?.[0])}
    />

    {#if !rawStlBuffer}
        <div class="dropzone">
            <div class="drop-icon" aria-hidden="true">📦</div>
            <h2>Dra og slipp en STL-fil her</h2>
            <p class="drop-sub">
                Modellen slices rett i nettleseren — du får se hvert enkelt lag og utskriftstid før du starter!
            </p>
            <div class="drop-actions">
                <button type="button" class="btn-primary" on:click={() => fileInput.click()}>
                    Velg STL-fil fra datamaskinen
                </button>
                <button type="button" class="btn-secondary" on:click={openPreviousPicker}>
                    Velg tidligere opplastet STL
                </button>
            </div>
            {#if sliceError}
                <div class="alert error">{sliceError}</div>
            {/if}

            {#if showPreviousPicker}
                <PreviousStlPicker
                    files={$uploadedFiles}
                    bind:filter={previousFilter}
                    loading={loadingPrevious}
                    variant="card"
                    placeholder="Søk i tidligere filer …"
                    on:select={(e) => selectPreviousFile(e.detail.name)}
                    on:close={() => (showPreviousPicker = false)}
                />
            {:else}
                <RecentUploadedFiles
                    files={$uploadedFiles}
                    loading={loadingPrevious}
                    on:select={(e) => selectPreviousFile(e.detail.name)}
                    on:refresh={refreshUploadedFilesList}
                    on:showAll={openPreviousPicker}
                />
            {/if}
        </div>
    {:else}
        <div class="workspace-grid">
            <!-- Venstre: 3D-visning (STL + slicede lag) -->
            <div class="viewer-col">
                <div class="viewer-toolbar">
                    <div class="file-meta">
                        <strong class="fname" title={fileName}>{fileName}</strong>
                        {#if prepared}
                            <span class="dims">
                                {prepared.sizeMm[0]} × {prepared.sizeMm[1]} × {prepared.sizeMm[2]} mm
                                {#if removedPartCount > 0}
                                    · <strong class="parts-subset-note">{activePartCount} av {stlParts.length} objekter</strong>
                                {/if}
                            </span>
                        {/if}
                    </div>

                    <div class="view-tabs" role="tablist">
                        <button
                            type="button"
                            role="tab"
                            aria-selected={viewMode === 'model'}
                            class:active={viewMode === 'model'}
                            on:click={() => selectViewMode('model')}
                        >
                            3D-modell
                        </button>
                        <button
                            type="button"
                            role="tab"
                            aria-selected={viewMode === 'sliced'}
                            class:active={viewMode === 'sliced'}
                            disabled={!sliceResult}
                            on:click={() => selectViewMode('sliced')}
                        >
                            Slicet (lag)
                        </button>
                        <button
                            type="button"
                            role="tab"
                            aria-selected={viewMode === 'first-layer'}
                            class:active={viewMode === 'first-layer'}
                            disabled={!sliceResult}
                            on:click={() => selectViewMode('first-layer')}
                            title="Se rett ovenfra hvordan første lag ligger på byggeplaten"
                        >
                            1. lag (bunn)
                        </button>
                    </div>

                    <div class="toolbar-right">
                        {#if hasMultipleParts}
                            <button
                                type="button"
                                class="btn-separate"
                                class:active={separateMode}
                                on:click={toggleSeparateMode}
                                title="Separer STL-filen i enkelt-objekter så du kan fjerne deler før slicing"
                            >
                                🧩
                                {#if separateMode}
                                    Ferdig
                                {:else if removedPartCount > 0}
                                    Objekter ({activePartCount}/{stlParts.length})
                                {:else}
                                    Separer ({stlParts.length})
                                {/if}
                            </button>
                        {/if}
                        <button type="button" class="btn-ghost" on:click={() => fileInput.click()}>
                            Bytt fil
                        </button>
                        <button type="button" class="btn-ghost" on:click={openPreviousPicker}>
                            Tidligere
                        </button>
                    </div>
                </div>

                {#if showPreviousPicker}
                    <PreviousStlPicker
                        files={$uploadedFiles}
                        bind:filter={previousFilter}
                        loading={loadingPrevious}
                        variant="drawer"
                        placeholder="Søk i tidligere STL-filer …"
                        on:select={(e) => selectPreviousFile(e.detail.name)}
                        on:close={() => (showPreviousPicker = false)}
                    />
                {/if}

                <div
                    class="canvas-wrap"
                    class:dark-canvas={viewMode === 'sliced' || viewMode === 'first-layer'}
                    bind:this={canvasHost}
                >
                    {#if viewMode === 'first-layer' && sliceResult && !slicing}
                        <div class="first-layer-banner">
                            <strong>1. lag på byggeplaten (sett ovenfra)</strong> — ser bunnen liten ut? Skru på Brim eller velg et høyere lag og trykk «Start å print fra dette laget».
                        </div>
                    {:else if separateMode && viewMode === 'model' && !slicing}
                        <div class="separate-banner">
                            {#if hoveredPart}
                                <strong>{hoveredPart.label}</strong> ({formatScaledPartSize(hoveredPart)}) — klikk for å {excludedPartIds.has(hoveredPart.id) ? 'gjenopprette' : 'fjerne'}
                            {:else}
                                <strong>Separer objekter</strong> — klikk på et objekt i 3D eller i listen under for å fjerne det før slicing.
                            {/if}
                        </div>
                    {/if}
                    {#if slicing}
                        <div class="canvas-overlay">
                            <div class="spinner" aria-hidden="true"></div>
                            <span>
                                {slicePhase === 'load' ? 'Laster slicer' : 'Slicer modell'} …
                                {#if progressPct > 0}({progressPct}%){/if}
                            </span>
                        </div>
                    {:else if webglError}
                        <div class="canvas-overlay">
                            <span>Kunne ikke starte 3D-visning (WebGL mangler). Du kan fortsatt slice og skrive ut.</span>
                        </div>
                    {/if}
                </div>

                {#if separateMode && viewMode === 'model' && hasMultipleParts}
                    <div class="parts-bar">
                        <div class="parts-bar-header">
                            <div class="parts-summary">
                                <strong>{activePartCount} av {stlParts.length} objekter</strong> inkludert i printet
                                {#if partActionHint}
                                    <span class="parts-hint">{partActionHint}</span>
                                {/if}
                            </div>
                            <div class="parts-actions">
                                {#if removedPartCount > 0}
                                    <button type="button" class="btn-reset-cut" on:click={restoreAllParts}>
                                        Gjenopprett alle
                                    </button>
                                {/if}
                                <button
                                    type="button"
                                    class="btn-slice-selected"
                                    disabled={slicing || activePartCount === 0}
                                    on:click={sliceSelectedParts}
                                >
                                    ▶ Slice valgte ({activePartCount})
                                </button>
                            </div>
                        </div>
                        <div class="parts-list">
                            {#each stlParts as part (part.id)}
                                {@const isRemoved = excludedPartIds.has(part.id)}
                                <button
                                    type="button"
                                    class="part-chip"
                                    class:removed={isRemoved}
                                    class:hovered={hoveredPartId === part.id}
                                    on:click={() => togglePartExcluded(part.id)}
                                    on:mouseenter={() => (hoveredPartId = part.id)}
                                    on:mouseleave={() => {
                                        if (hoveredPartId === part.id) hoveredPartId = null;
                                    }}
                                    title={isRemoved
                                        ? `Klikk for å ta med ${part.label} igjen`
                                        : `Klikk for å fjerne ${part.label} fra printet`}
                                >
                                    <span class="part-swatch" style:background={isRemoved ? '#94a3b8' : part.colorCss}></span>
                                    <span class="part-name">{part.label}</span>
                                    <span class="part-size">{formatScaledPartSize(part)}</span>
                                    <span class="part-toggle-icon" aria-hidden="true">{isRemoved ? '↩' : '✕'}</span>
                                </button>
                            {/each}
                        </div>
                    </div>
                {:else if sliceResult && (viewMode === 'sliced' || viewMode === 'first-layer') && sliceResult.layers.length > 0}
                    <div class="layer-bar">
                        <div class="layer-controls">
                            <button
                                type="button"
                                class="step-btn"
                                disabled={visibleLayer <= 1}
                                on:click={() => {
                                    visibleLayer = Math.max(1, visibleLayer - 1);
                                    if (viewMode === 'first-layer' && visibleLayer > 1) viewMode = 'sliced';
                                }}
                                aria-label="Forrige lag"
                            >
                                −
                            </button>
                            <input
                                type="range"
                                min="1"
                                max={sliceResult.layers.length}
                                bind:value={visibleLayer}
                                on:input={() => {
                                    if (viewMode === 'first-layer' && visibleLayer > 1) viewMode = 'sliced';
                                }}
                                aria-label="Velg lag"
                            />
                            <button
                                type="button"
                                class="step-btn"
                                disabled={visibleLayer >= sliceResult.layers.length}
                                on:click={() => {
                                    visibleLayer = Math.min(
                                        sliceResult ? sliceResult.layers.length : 1,
                                        visibleLayer + 1,
                                    );
                                    if (viewMode === 'first-layer' && visibleLayer > 1) viewMode = 'sliced';
                                }}
                                aria-label="Neste lag"
                            >
                                +
                            </button>
                        </div>
                        <div class="layer-actions-row">
                            <button
                                type="button"
                                class="btn-cut-layer"
                                disabled={visibleLayer <= 1 || slicing}
                                on:click={startFromSelectedLayer}
                                title="Kutter bort alt under dette laget slik at figuren får flat bunn"
                            >
                                ✂ Start å print fra dette laget
                            </button>
                            <button
                                type="button"
                                class="btn-color-layer"
                                class:active={colorChangeLayers.includes(visibleLayer)}
                                disabled={visibleLayer <= 1 || slicing}
                                on:click={() => toggleColorChangeAtLayer(visibleLayer)}
                                title="Legger inn Klipper-PAUSE før valgt lag — bytt plast på skjermen og trykk Fortsett."
                            >
                                🎨 Fargeskift på dette laget
                            </button>
                            {#if baseCutMm > 0}
                                <span class="cut-badge">Kuttet {baseCutMm.toFixed(1)} mm</span>
                                <button
                                    type="button"
                                    class="btn-reset-cut"
                                    disabled={slicing}
                                    on:click={resetBaseCut}
                                >
                                    Tilbakestill kutt
                                </button>
                            {/if}
                            {#each colorChangeLayers as ccLayer (ccLayer)}
                                <button
                                    type="button"
                                    class="color-badge"
                                    on:click={() => toggleColorChangeAtLayer(ccLayer)}
                                    title="Fjern fargeskift på dette laget"
                                >
                                    🎨 Fargeskift lag {ccLayer} ✕
                                </button>
                            {/each}
                        </div>
                        {#if colorChangeLayers.length > 0}
                            <p class="color-change-hint">
                                Legger inn Klipper-PAUSE før valgt lag — bytt plast på skjermen og trykk Fortsett.
                            </p>
                        {/if}
                        <div class="layer-meta">
                            <span class="layer-count">
                                Lag <strong>{visibleLayer}</strong> av {sliceResult.layers.length}
                                {#if sliceResult.layers[visibleLayer - 1]}
                                    · Z {sliceResult.layers[visibleLayer - 1].z.toFixed(2)} mm
                                {/if}
                                {#if activeLayerMetrics}
                                    {#if activeLayerMetrics.layerHeightMm > 0}
                                        · Laghøyde {activeLayerMetrics.layerHeightMm.toFixed(2)} mm
                                    {/if}
                                    · {#if activeLayerMetrics.fillKind === 'solid'}
                                        Fyll 100 % (topp/bunn)
                                    {:else if activeLayerMetrics.fillKind === 'none'}
                                        Fyll 0 %
                                    {:else}
                                        Fyll ~{activeLayerMetrics.infillPercent} %
                                    {/if}
                                {/if}
                            </span>
                            <div class="layer-toggles">
                                <label class="single-toggle">
                                    <input type="checkbox" bind:checked={singleLayerOnly} />
                                    Kun dette laget
                                </label>
                                <label class="single-toggle">
                                    <input type="checkbox" bind:checked={showTravel} />
                                    Vis forflytning (uten print)
                                </label>
                            </div>
                        </div>
                        <div class="legend">
                            <span><i class="dot wall-out"></i> Vegger</span>
                            <span><i class="dot infill"></i> Fyll</span>
                            <span><i class="dot top"></i> Topp/bunn</span>
                            <span><i class="dot wall-in"></i> Brim/runde</span>
                            <span><i class="dot support"></i> Støtte</span>
                            {#if showTravel}
                                <span><i class="dot travel"></i> Forflytning</span>
                            {/if}
                        </div>
                    </div>
                {/if}
            </div>

            <!-- Høyre: Enkle innstillinger, resultat og start utskrift -->
            <div class="controls-col">
                <div class="field">
                    <div class="label-row">
                        <label for="pm-scale">Størrelse: <strong>{scalePercent}%</strong></label>
                        {#if scalePercent !== 100}
                            <button
                                type="button"
                                class="reset-link"
                                on:click={() => {
                                    scalePercent = 100;
                                    handleScaleInput();
                                }}
                            >
                                100%
                            </button>
                        {/if}
                    </div>
                    <input
                        id="pm-scale"
                        type="range"
                        min="25"
                        max="200"
                        step="5"
                        bind:value={scalePercent}
                        on:input={handleScaleInput}
                    />
                </div>

                <div class="field">
                    <span class="field-label">Kvalitet (laghøyde)</span>
                    <div class="pill-group two-col">
                        <button
                            type="button"
                            class:active={adaptiveLayerHeight}
                            on:click={() => {
                                adaptiveLayerHeight = true;
                                markDirty();
                            }}
                        >
                            Variabel (anbefalt)
                        </button>
                        <button
                            type="button"
                            class:active={!adaptiveLayerHeight}
                            on:click={() => {
                                adaptiveLayerHeight = false;
                                markDirty();
                            }}
                        >
                            Velg selv
                        </button>
                    </div>
                    {#if adaptiveLayerHeight}
                        <div class="adaptive-range-box">
                            <div class="adaptive-range-header">
                                <span class="adaptive-endpoint">Nøyaktig</span>
                                <span class="adaptive-range-value">
                                    {#if adaptiveMinLayerHeightMm < adaptiveMaxLayerHeightMm}
                                        {formatLayerMm(adaptiveMinLayerHeightMm)} – {formatLayerMm(adaptiveMaxLayerHeightMm)} mm
                                    {:else}
                                        {formatLayerMm(adaptiveMinLayerHeightMm)} mm (fast)
                                    {/if}
                                </span>
                                <span class="adaptive-endpoint">Rask</span>
                            </div>
                            <div class="dual-range">
                                <div class="dual-range-track"></div>
                                <div
                                    class="dual-range-fill"
                                    style="left: {adaptiveMinPct}%; width: {Math.max(0, adaptiveMaxPct - adaptiveMinPct)}%;"
                                ></div>
                                <input
                                    type="range"
                                    class="dual-range-input"
                                    class:on-top={adaptiveMinLayerHeightMm >= 0.24}
                                    min={ADAPTIVE_MIN_BOUND}
                                    max={ADAPTIVE_MAX_BOUND}
                                    step={ADAPTIVE_STEP}
                                    value={adaptiveMinLayerHeightMm}
                                    on:input={handleAdaptiveMinInput}
                                    aria-label="Minimum laghøyde (mm)"
                                />
                                <input
                                    type="range"
                                    class="dual-range-input"
                                    min={ADAPTIVE_MIN_BOUND}
                                    max={ADAPTIVE_MAX_BOUND}
                                    step={ADAPTIVE_STEP}
                                    value={adaptiveMaxLayerHeightMm}
                                    on:input={handleAdaptiveMaxInput}
                                    aria-label="Maksimum laghøyde (mm)"
                                />
                            </div>
                            <div class="dual-range-ticks" aria-hidden="true">
                                {#each ADAPTIVE_STOPS as stop}
                                    <span
                                        class:in-range={stop >= adaptiveMinLayerHeightMm - 1e-4 &&
                                            stop <= adaptiveMaxLayerHeightMm + 1e-4}
                                    >
                                        {formatLayerMm(stop)}
                                    </span>
                                {/each}
                            </div>
                            <p class="hint">
                                {#if adaptiveMinLayerHeightMm < adaptiveMaxLayerHeightMm}
                                    {formatLayerMm(adaptiveMaxLayerHeightMm)} mm på rette vegger for fart, ned til {formatLayerMm(adaptiveMinLayerHeightMm)} mm på buer og kuler
                                {:else}
                                    Fast {formatLayerMm(adaptiveMinLayerHeightMm)} mm laghøyde på hele modellen
                                {/if}
                            </p>
                        </div>
                    {:else}
                        <select
                            id="pm-layer-height"
                            value={String(layerHeightMm)}
                            on:change={(e) => {
                                layerHeightMm = Number(e.currentTarget.value) || 0.2;
                                markDirty();
                            }}
                            aria-label="Laghøyde"
                        >
                            <option value="0.12">Fin (0,12 mm)</option>
                            <option value="0.2">Normal (0,20 mm)</option>
                            <option value="0.28">Rask (0,28 mm)</option>
                        </select>
                    {/if}
                </div>

                <div class="field" class:field-disabled={vaseMode}>
                    <div class="label-row">
                        <label for="pm-infill">Fyllgrad</label>
                        <div class="number-input-wrap">
                            <input
                                id="pm-infill-num"
                                type="number"
                                min="0"
                                max="100"
                                step="1"
                                disabled={vaseMode}
                                value={vaseMode ? 0 : infillPercent}
                                on:input={handleInfillNumberInput}
                                on:blur={handleInfillNumberInput}
                                aria-label="Fyllgrad i prosent"
                            />
                            <span>%</span>
                        </div>
                    </div>
                    <input
                        id="pm-infill"
                        type="range"
                        min="0"
                        max="100"
                        step="5"
                        disabled={vaseMode}
                        bind:value={infillPercent}
                        on:input={markDirty}
                    />
                </div>

                <div class="field" class:field-disabled={vaseMode}>
                    <label for="pm-infill-pattern">Fyllmønster</label>
                    <select
                        id="pm-infill-pattern"
                        disabled={vaseMode}
                        bind:value={infillPattern}
                        on:change={markDirty}
                    >
                        {#each INFILL_PATTERNS as pat (pat.id)}
                            <option value={pat.id}>{pat.label}</option>
                        {/each}
                    </select>
                    {#if activeInfillPattern?.hint}
                        <p class="hint">{activeInfillPattern.hint}</p>
                    {/if}
                </div>

                <div class="field">
                    <span class="field-label">Oppstart (klargjøring av dyse)</span>
                    <div class="pill-group two-col">
                        <button
                            type="button"
                            class:active={primeMode === 'line'}
                            on:click={() => {
                                primeMode = 'line';
                                markDirty();
                            }}
                        >
                            Linje langs siden
                        </button>
                        <button
                            type="button"
                            class:active={primeMode === 'skirt'}
                            on:click={() => {
                                primeMode = 'skirt';
                                markDirty();
                            }}
                        >
                            Runde rundt figuren
                        </button>
                    </div>
                </div>

                <div class="toggles-box">
                    <label class="toggle-row full-span" title="Printer første lag roligere (25 mm/s) for bedre feste mot byggeplaten">
                        <input type="checkbox" bind:checked={slowFirstLayer} on:change={markDirty} />
                        <span><strong>Nøyaktig 1. lag (tregere)</strong></span>
                    </label>
                    <label class="toggle-row" title="Holder oppe deler som stikker ut">
                        <input type="checkbox" bind:checked={supports} on:change={markDirty} />
                        <span><strong>Støtte</strong></span>
                    </label>
                    <label class="toggle-row" title="Tynn kant rundt bunnen så den ikke løsner">
                        <input type="checkbox" bind:checked={brim} on:change={markDirty} />
                        <span><strong>Brim (feste)</strong></span>
                    </label>
                    <label class="toggle-row" title="Tykkere yttervegger for mer holdbar figur">
                        <input type="checkbox" bind:checked={strongWalls} on:change={markDirty} />
                        <span><strong>Sterke vegger</strong></span>
                    </label>
                    <label class="toggle-row" title="Løfter dysen litt ved forflytning så den ikke skraper borti figuren">
                        <input type="checkbox" bind:checked={zHop} on:change={markDirty} />
                        <span><strong>Løft dyse (Z-hop)</strong></span>
                    </label>
                    <label class="toggle-row" title="Glatter ut flate topper med varm dyse for ekstra pen finish (flott på skilt)">
                        <input type="checkbox" disabled={vaseMode} bind:checked={ironing} on:change={markDirty} />
                        <span><strong>Stryking av toppflate</strong></span>
                    </label>
                    <label class="toggle-row" title="Kontinuerlig spiral med én tynn yttervegg, uten fyll og topp (for kopper og vaser)">
                        <input
                            type="checkbox"
                            bind:checked={vaseMode}
                            on:change={() => {
                                if (vaseMode) {
                                    supports = false;
                                    ironing = false;
                                }
                                markDirty();
                            }}
                        />
                        <span><strong>Vasemodus</strong></span>
                    </label>
                </div>

                {#if supports && !vaseMode}
                    <div class="field">
                        <span class="field-label">Støttetype</span>
                        <div class="pill-group two-col">
                            <button
                                type="button"
                                class:active={supportStyle === 'grid'}
                                on:click={() => {
                                    supportStyle = 'grid';
                                    markDirty();
                                }}
                            >
                                Normal
                            </button>
                            <button
                                type="button"
                                class:active={supportStyle === 'tree'}
                                on:click={() => {
                                    supportStyle = 'tree';
                                    markDirty();
                                }}
                            >
                                Trær
                            </button>
                        </div>
                    </div>
                {/if}

                {#if sliceError}
                    <div class="alert error">{sliceError}</div>
                {/if}

                {#if sliceResult}
                    <div class="stats-card">
                        <div class="stat">
                            <span>Estimert tid</span>
                            <strong>{formatPrintTime(sliceResult.estimatedTimeSec)}</strong>
                        </div>
                        <div class="stat">
                            <span>Filament</span>
                            <strong>
                                {sliceResult.filamentGrams} g ({(sliceResult.filamentMm / 1000).toFixed(1)} m)
                            </strong>
                        </div>
                        <div class="stat">
                            <span>Antall lag</span>
                            <strong>{sliceResult.layerCount}</strong>
                        </div>
                    </div>
                {/if}

                <button
                    type="button"
                    class="btn-slice"
                    class:dirty={sliceDirty}
                    disabled={slicing}
                    on:click={runSlice}
                >
                    {#if slicing}
                        Slicer … {progressPct > 0 ? `(${progressPct}%)` : ''}
                    {:else if sliceDirty}
                        ↻ Oppdater forhåndsvisning (Slice på nytt)
                    {:else}
                        ↻ Slice på nytt
                    {/if}
                </button>

                {#if sliceResult}
                    <div class="field">
                        <label for="pm-printer-select">Velg ledig skriver</label>
                        {#if availablePrinters.length > 0}
                            <select
                                id="pm-printer-select"
                                bind:value={selectedPrinterName}
                                on:change={() => (sendFeedback = null)}
                            >
                                {#if !selectedPrinter || selectedPrinter.state?.text !== 'Operational'}
                                    <option value="">Velg en ledig skriver …</option>
                                {/if}
                                {#each availablePrinters as p (p.printer)}
                                    <option value={p.printer}>
                                        #{p.number} — {p.printer}
                                    </option>
                                {/each}
                            </select>
                        {:else}
                            <p class="hint">Ingen ledige skrivere akkurat nå.</p>
                        {/if}
                    </div>

                    <p class="color-note">
                        <strong>Husk fargen:</strong> sjekk at riktig plast står i skriveren før du starter.
                    </p>

                    <button
                        type="button"
                        class="btn-print"
                        disabled={!canStartPrint}
                        on:click={requestStartPrint}
                    >
                        {#if sending}
                            Sender til skriver …
                        {:else if selectedPrinter && selectedPrinter.state?.text === 'Operational'}
                            ▶ Start utskrift på #{selectedPrinter.number} ({selectedPrinter.printer})
                        {:else}
                            Velg en ledig skriver ovenfor
                        {/if}
                    </button>

                    <button type="button" class="btn-secondary" on:click={handleDownloadGcode}>
                        ⬇ Last ned .gcode
                    </button>

                    {#if sendFeedback}
                        <div class="alert" class:ok={sendFeedback.ok} class:error={!sendFeedback.ok}>
                            {sendFeedback.text}
                        </div>
                    {/if}
                {/if}
            </div>
        </div>
    {/if}
</section>

{#if pendingUpload}
    <StudentFilenameModal
        originalFilename={pendingUpload.originalName}
        on:confirm={handleConfirmPendingUpload}
        on:cancel={handleCancelPendingUpload}
    />
{/if}

{#if showPrintChecklist && selectedPrinter}
    <PrintChecklistModal
        printerLabel={`#${selectedPrinter.number} (${selectedPrinter.printer})`}
        filename={fileName}
        on:confirm={handleStartPrint}
        on:cancel={() => (showPrintChecklist = false)}
    />
{/if}

<style>
    .sr-only {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip: rect(0, 0, 0, 0);
    }
    .workbench {
        border: 2px solid #e2e8f0;
        border-radius: 16px;
        background: #ffffff;
        overflow: hidden;
        box-shadow: 0 2px 10px rgba(15, 23, 42, 0.05);
        transition: border-color 0.15s, background 0.15s;
    }
    .workbench.drag-active {
        border-color: #207770;
        background: #f0fdfa;
    }
    .dropzone {
        padding: 48px 24px;
        text-align: center;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 12px;
    }
    .drop-icon {
        font-size: 46px;
        line-height: 1;
    }
    .dropzone h2 {
        margin: 0;
        font-size: 22px;
        font-weight: 700;
        color: #0f172a;
    }
    .drop-sub {
        margin: 0;
        max-width: 460px;
        font-size: 14.5px;
        color: #475569;
        line-height: 1.5;
    }
    .drop-actions {
        display: flex;
        flex-wrap: wrap;
        justify-content: center;
        gap: 10px;
        margin-top: 6px;
    }

    .workspace-grid {
        display: grid;
        grid-template-columns: 1fr 330px;
        height: clamp(430px, calc(100dvh - 165px), 700px);
        overflow: hidden;
    }
    @media (max-width: 900px) {
        .workspace-grid {
            grid-template-columns: 1fr;
            height: auto;
            overflow: visible;
        }
    }
    .viewer-col {
        display: flex;
        flex-direction: column;
        border-right: 1px solid #e2e8f0;
        background: #f8fafc;
        min-width: 0;
        min-height: 0;
    }
    .viewer-toolbar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 7px 12px;
        background: #ffffff;
        border-bottom: 1px solid #e2e8f0;
    }
    .file-meta {
        display: flex;
        flex-direction: column;
        min-width: 0;
    }
    .fname {
        font-size: 14px;
        color: #0f172a;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        max-width: 220px;
    }
    .dims {
        font-size: 12px;
        color: #64748b;
    }
    .view-tabs {
        display: inline-flex;
        background: #f1f5f9;
        padding: 3px;
        border-radius: 10px;
        gap: 3px;
    }
    .view-tabs button {
        border: none;
        background: transparent;
        padding: 6px 12px;
        border-radius: 8px;
        font-size: 12.5px;
        font-weight: 600;
        color: #475569;
        cursor: pointer;
    }
    .view-tabs button.active {
        background: #ffffff;
        color: #0f172a;
        box-shadow: 0 1px 3px rgba(15, 23, 42, 0.12);
    }
    .view-tabs button:disabled {
        opacity: 0.45;
        cursor: not-allowed;
    }
    .toolbar-right {
        display: flex;
        gap: 6px;
    }
    .btn-ghost {
        padding: 6px 10px;
        border: 1px solid #cbd5e1;
        background: #ffffff;
        border-radius: 8px;
        font-size: 12.5px;
        font-weight: 600;
        color: #334155;
        cursor: pointer;
    }
    .btn-ghost:hover {
        background: #f1f5f9;
    }
    .btn-separate {
        padding: 6px 10px;
        border: 1px solid #0d9488;
        background: #f0fdfa;
        border-radius: 8px;
        font-size: 12.5px;
        font-weight: 700;
        color: #115e59;
        cursor: pointer;
    }
    .btn-separate:hover {
        background: #ccfbf1;
    }
    .btn-separate.active {
        background: #207770;
        border-color: #207770;
        color: #ffffff;
    }
    .parts-subset-note {
        color: #0f766e;
    }
    .separate-banner {
        position: absolute;
        top: 8px;
        left: 8px;
        right: 8px;
        z-index: 2;
        padding: 6px 10px;
        border-radius: 8px;
        background: rgba(255, 255, 255, 0.92);
        border: 1px solid #99f6e4;
        color: #134e4a;
        font-size: 12px;
        line-height: 1.35;
        pointer-events: none;
        box-shadow: 0 2px 6px rgba(15, 23, 42, 0.08);
    }
    .parts-bar {
        background: #ffffff;
        border-top: 1px solid #e2e8f0;
        padding: 8px 12px;
        display: flex;
        flex-direction: column;
        gap: 7px;
    }
    .parts-bar-header {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
    }
    .parts-summary {
        font-size: 12.5px;
        color: #334155;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
    }
    .parts-hint {
        font-size: 11.5px;
        font-weight: 600;
        color: #b45309;
        background: #fef3c7;
        padding: 2px 7px;
        border-radius: 999px;
    }
    .parts-actions {
        display: flex;
        align-items: center;
        gap: 6px;
    }
    .btn-slice-selected {
        padding: 5px 11px;
        border: none;
        border-radius: 7px;
        background: #207770;
        color: #ffffff;
        font-size: 12px;
        font-weight: 700;
        cursor: pointer;
    }
    .btn-slice-selected:hover:not(:disabled) {
        background: #115e59;
    }
    .btn-slice-selected:disabled {
        opacity: 0.45;
        cursor: not-allowed;
    }
    .parts-list {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        max-height: 92px;
        overflow-y: auto;
    }
    .part-chip {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 4px 8px;
        border-radius: 999px;
        border: 1px solid #cbd5e1;
        background: #f8fafc;
        color: #0f172a;
        font-size: 11.5px;
        font-weight: 600;
        cursor: pointer;
        transition: border-color 0.12s, background 0.12s, opacity 0.12s;
    }
    .part-chip:hover,
    .part-chip.hovered {
        border-color: #207770;
        background: #f0fdfa;
    }
    .part-chip.removed {
        background: #f1f5f9;
        border-style: dashed;
        color: #64748b;
        opacity: 0.78;
    }
    .part-chip.removed .part-name {
        text-decoration: line-through;
    }
    .part-swatch {
        width: 9px;
        height: 9px;
        border-radius: 50%;
        flex-shrink: 0;
    }
    .part-size {
        font-weight: 400;
        font-size: 10.5px;
        color: #64748b;
    }
    .part-toggle-icon {
        font-size: 11px;
        color: #475569;
        margin-left: 1px;
    }
    .canvas-wrap {
        position: relative;
        flex: 1;
        min-height: 240px;
        overflow: hidden;
    }
    @media (max-width: 900px) {
        .canvas-wrap {
            flex: none;
            height: 360px;
        }
    }
    .canvas-overlay {
        position: absolute;
        inset: 0;
        background: rgba(248, 250, 252, 0.85);
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 10px;
        padding: 16px;
        text-align: center;
        font-size: 14px;
        font-weight: 600;
        color: #334155;
        z-index: 2;
    }
    .canvas-wrap.dark-canvas .canvas-overlay {
        background: rgba(15, 23, 42, 0.82);
        color: #e2e8f0;
    }
    .layer-bar {
        background: #ffffff;
        border-top: 1px solid #e2e8f0;
        padding: 7px 12px;
        display: flex;
        flex-direction: column;
        gap: 5px;
    }
    .layer-controls {
        display: flex;
        align-items: center;
        gap: 8px;
    }
    .layer-controls input[type='range'] {
        flex: 1;
    }
    .step-btn {
        width: 30px;
        height: 30px;
        border: 1px solid #cbd5e1;
        background: #f8fafc;
        border-radius: 8px;
        font-size: 16px;
        font-weight: 700;
        cursor: pointer;
        color: #0f172a;
    }
    .step-btn:disabled {
        opacity: 0.4;
        cursor: not-allowed;
    }
    .layer-meta {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        font-size: 13px;
        color: #334155;
    }
    .layer-toggles {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 12px;
    }
    .single-toggle {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-weight: 600;
        cursor: pointer;
    }
    .legend {
        display: flex;
        flex-wrap: wrap;
        gap: 12px;
        font-size: 11.5px;
        color: #64748b;
    }
    .legend span {
        display: inline-flex;
        align-items: center;
        gap: 5px;
    }
    .dot {
        display: inline-block;
        width: 9px;
        height: 9px;
        border-radius: 50%;
    }
    .first-layer-banner {
        position: absolute;
        top: 8px;
        left: 8px;
        right: 8px;
        z-index: 2;
        padding: 6px 10px;
        border-radius: 8px;
        background: rgba(15, 23, 42, 0.86);
        border: 1px solid rgba(56, 189, 248, 0.45);
        color: #e2e8f0;
        font-size: 11.5px;
        line-height: 1.35;
        pointer-events: none;
    }
    .layer-actions-row {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
    }
    .btn-cut-layer {
        padding: 4px 10px;
        border: 1px solid #0284c7;
        background: #f0f9ff;
        color: #0369a1;
        border-radius: 7px;
        font-size: 12px;
        font-weight: 700;
        cursor: pointer;
    }
    .btn-cut-layer:hover:not(:disabled) {
        background: #e0f2fe;
    }
    .btn-cut-layer:disabled {
        opacity: 0.45;
        cursor: not-allowed;
    }
    .cut-badge {
        font-size: 11.5px;
        font-weight: 700;
        color: #92400e;
        background: #fef3c7;
        padding: 3px 8px;
        border-radius: 999px;
    }
    .btn-reset-cut {
        padding: 3px 8px;
        border: 1px solid #cbd5e1;
        background: #ffffff;
        color: #334155;
        border-radius: 6px;
        font-size: 11.5px;
        font-weight: 600;
        cursor: pointer;
    }
    .btn-color-layer {
        padding: 4px 10px;
        border: 1px solid #9333ea;
        background: #faf5ff;
        color: #7e22ce;
        border-radius: 7px;
        font-size: 12px;
        font-weight: 700;
        font-family: inherit;
        cursor: pointer;
    }
    .btn-color-layer:hover:not(:disabled) {
        background: #f3e8ff;
    }
    .btn-color-layer.active {
        background: #7e22ce;
        color: #ffffff;
    }
    .btn-color-layer:disabled {
        opacity: 0.45;
        cursor: not-allowed;
    }
    .color-badge {
        border: 1px solid #d8b4fe;
        background: #f3e8ff;
        color: #6b21a8;
        font-size: 11.5px;
        font-weight: 700;
        font-family: inherit;
        padding: 3px 8px;
        border-radius: 999px;
        cursor: pointer;
    }
    .color-badge:hover {
        background: #e9d5ff;
    }
    .color-change-hint {
        margin: 0;
        font-size: 11px;
        color: #475569;
    }
    .field-disabled {
        opacity: 0.5;
    }
    .dot.wall-out { background: #ff3b6b; }
    .dot.wall-in { background: #00d4ff; }
    .dot.infill { background: #22e568; }
    .dot.top { background: #ffd60a; }
    .dot.support { background: #b366ff; }
    .dot.travel { background: #94a3b8; }

    .controls-col {
        padding: 10px 12px;
        display: flex;
        flex-direction: column;
        gap: 8px;
        background: #ffffff;
        overflow-y: auto;
        min-height: 0;
    }
    .field {
        display: flex;
        flex-direction: column;
        gap: 3px;
    }
    .field label,
    .field-label {
        font-size: 12px;
        font-weight: 600;
        color: #334155;
    }
    .label-row {
        display: flex;
        justify-content: space-between;
        align-items: center;
    }
    .reset-link {
        background: none;
        border: none;
        color: #207770;
        font-size: 12px;
        font-weight: 700;
        cursor: pointer;
    }
    .number-input-wrap {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-size: 13px;
        font-weight: 600;
        color: #0f172a;
    }
    .number-input-wrap input[type='number'] {
        width: 58px;
        padding: 3px 6px;
        border: 1px solid #cbd5e1;
        border-radius: 6px;
        font-size: 13px;
        font-weight: 600;
        text-align: right;
        color: #0f172a;
        background: #ffffff;
    }
    .number-input-wrap input[type='number']:focus {
        outline: 2px solid rgba(32, 119, 112, 0.25);
        border-color: #207770;
    }
    .field select {
        padding: 6px 8px;
        border: 1px solid #cbd5e1;
        border-radius: 8px;
        font-size: 12.5px;
        background: #ffffff;
        color: #0f172a;
    }
    .hint {
        margin: 0;
        font-size: 11px;
        color: #64748b;
        line-height: 1.3;
    }
    .adaptive-range-box {
        display: flex;
        flex-direction: column;
        gap: 4px;
        margin-top: 2px;
        padding: 7px 9px 6px;
        border: 1px solid #e2e8f0;
        border-radius: 8px;
        background: #f8fafc;
    }
    .adaptive-range-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 6px;
    }
    .adaptive-endpoint {
        font-size: 10.5px;
        font-weight: 600;
        color: #64748b;
    }
    .adaptive-range-value {
        font-size: 11.5px;
        font-weight: 700;
        color: #115e59;
        font-variant-numeric: tabular-nums;
    }
    .dual-range {
        position: relative;
        height: 22px;
        display: flex;
        align-items: center;
    }
    .dual-range-track {
        position: absolute;
        left: 0;
        right: 0;
        height: 6px;
        border-radius: 999px;
        background: #cbd5e1;
        pointer-events: none;
    }
    .dual-range-fill {
        position: absolute;
        height: 6px;
        border-radius: 999px;
        background: #207770;
        pointer-events: none;
    }
    .dual-range-input {
        position: absolute;
        left: 0;
        width: 100%;
        height: 22px;
        margin: 0;
        background: transparent;
        appearance: none;
        -webkit-appearance: none;
        pointer-events: none;
        z-index: 2;
    }
    .dual-range-input.on-top {
        z-index: 3;
    }
    .dual-range-input::-webkit-slider-thumb {
        -webkit-appearance: none;
        appearance: none;
        width: 16px;
        height: 16px;
        border-radius: 50%;
        background: #ffffff;
        border: 2.5px solid #207770;
        box-shadow: 0 1px 3px rgba(15, 23, 42, 0.22);
        cursor: pointer;
        pointer-events: auto;
    }
    .dual-range-input::-webkit-slider-thumb:hover {
        background: #f0fdfa;
        transform: scale(1.08);
    }
    .dual-range-input::-moz-range-thumb {
        width: 16px;
        height: 16px;
        border-radius: 50%;
        background: #ffffff;
        border: 2.5px solid #207770;
        box-shadow: 0 1px 3px rgba(15, 23, 42, 0.22);
        cursor: pointer;
        pointer-events: auto;
        box-sizing: border-box;
    }
    .dual-range-input::-moz-range-track {
        background: transparent;
        border: none;
    }
    .dual-range-ticks {
        display: flex;
        justify-content: space-between;
        font-size: 10px;
        color: #94a3b8;
        font-variant-numeric: tabular-nums;
        margin-top: -2px;
    }
    .dual-range-ticks span.in-range {
        color: #334155;
        font-weight: 600;
    }
    .pill-group {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 5px;
    }
    .pill-group.two-col {
        grid-template-columns: repeat(2, 1fr);
    }
    .pill-group button {
        padding: 5px 4px;
        border: 1px solid #cbd5e1;
        border-radius: 7px;
        background: #f8fafc;
        color: #334155;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        line-height: 1.2;
    }
    .pill-group button small {
        font-weight: 400;
        font-size: 10.5px;
        color: #64748b;
    }
    .pill-group button.active {
        border-color: #207770;
        background: #f0fdfa;
        color: #115e59;
    }
    .toggles-box {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 6px 8px;
        padding: 8px;
        border-radius: 9px;
        background: #f8fafc;
        border: 1px solid #e2e8f0;
    }
    .toggle-row {
        display: flex;
        align-items: flex-start;
        gap: 6px;
        cursor: pointer;
        font-size: 11.5px;
        line-height: 1.25;
        color: #0f172a;
    }
    .toggle-row.full-span {
        grid-column: 1 / -1;
    }
    .toggle-row input {
        margin-top: 2px;
    }
    .btn-primary,
    .btn-secondary,
    .btn-slice,
    .btn-print {
        padding: 8px 12px;
        border-radius: 9px;
        font-size: 13px;
        font-weight: 700;
        border: none;
        cursor: pointer;
        transition: opacity 0.15s, transform 0.1s;
    }
    .btn-primary {
        background: #207770;
        color: #ffffff;
    }
    .btn-secondary {
        background: #e2e8f0;
        color: #1e293b;
    }
    .btn-slice {
        background: #f1f5f9;
        color: #0f172a;
        border: 1px solid #cbd5e1;
    }
    .btn-slice.dirty {
        background: #fef3c7;
        border-color: #f59e0b;
        color: #92400e;
    }
    .btn-print {
        background: #2c772d;
        color: #ffffff;
        padding: 12px 14px;
    }
    .btn-print:disabled,
    .btn-slice:disabled {
        opacity: 0.55;
        cursor: not-allowed;
    }
    .stats-card {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 6px;
        padding: 7px 9px;
        border-radius: 9px;
        background: #f0fdfa;
        border: 1px solid #ccfbf1;
        font-size: 11.5px;
        color: #134e4a;
        text-align: center;
    }
    .stat {
        display: flex;
        flex-direction: column;
        gap: 2px;
    }
    .stat span {
        font-size: 10.5px;
        color: #0f766e;
    }
    .color-note {
        margin: 0;
        padding: 8px 10px;
        border-left: 4px solid #b05555;
        background: #fdf5f5;
        font-size: 12px;
        color: #7f1d1d;
        line-height: 1.4;
    }
    .alert {
        padding: 9px 11px;
        border-radius: 8px;
        font-size: 12.5px;
        line-height: 1.4;
    }
    .alert.error {
        background: #fef2f2;
        color: #991b1b;
    }
    .alert.ok {
        background: #f0fdf4;
        color: #166534;
    }
    .spinner {
        width: 26px;
        height: 26px;
        border: 3px solid #cbd5e1;
        border-top-color: #207770;
        border-radius: 50%;
        animation: spin 0.8s linear infinite;
    }
    @keyframes spin {
        to { transform: rotate(360deg); }
    }
</style>
