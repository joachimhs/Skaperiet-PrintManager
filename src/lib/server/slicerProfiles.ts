import fs from 'fs';
import path from 'path';

export interface SlicerProfileDTO {
    id: string;
    name: string;
    description: string;
    defaults: {
        layerHeightMm: number;
        infillPercent: number;
        infillPattern: string;
        supports: boolean;
        brim: boolean;
    };
    /** Parametere tilpasset three-slicer (WASM) direkte fra PrusaSlicer .ini-filene. */
    params: Record<string, unknown>;
}

const PROFILE_META: Array<{ id: string; filename: string; name: string; description: string; defaultInfill?: number }> = [
    {
        id: 'profile1.ini',
        filename: 'profile1.ini',
        name: 'Neptune 4 — Standard (15% kubisk)',
        description: 'For enkle figurer som ikke trenger brim eller støtte.',
        defaultInfill: 15,
    },
    {
        id: 'profile2.ini',
        filename: 'profile2.ini',
        name: 'Neptune 4 — Med brim (15% kubisk)',
        description: 'For figurer som trenger ekstra feste mot byggeplaten.',
        defaultInfill: 15,
    },
    {
        id: 'profile3.ini',
        filename: 'profile3.ini',
        name: 'Neptune 4 — Med støtte (15% kubisk)',
        description: 'For figurer med overheng som trenger støtte under utskrift.',
        defaultInfill: 15,
    },
    {
        id: 'profile4.ini',
        filename: 'profile4.ini',
        name: 'Neptune 4 — Med støtte og brim',
        description: 'For figurer som trenger både ekstra feste og støtte.',
        defaultInfill: 15,
    },
    {
        id: 'profile5.ini',
        filename: 'profile5.ini',
        name: 'Neptune 4 — Rask (5% fyll)',
        description: 'For store figurer som ikke trenger mye fyll. Raskere utskrift.',
    },
    {
        id: 'profile6.ini',
        filename: 'profile6.ini',
        name: 'Neptune 4 — Ekstra rask (3% fyll)',
        description: 'For store pyntefigurer med minimalt fyll.',
    },
    {
        id: 'profile7.ini',
        filename: 'profile7.ini',
        name: 'Neptune 4 — Hul (0% fyll)',
        description: 'Helt hul innvendig for å spare materiale på store figurer.',
    },
];

function resolveProfilesDir(): string {
    if (fs.existsSync('/app/profiles')) return '/app/profiles';
    return path.resolve(process.cwd(), 'profiles');
}

function parseIni(content: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const rawLine of content.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#') || line.startsWith(';')) continue;
        const eq = line.indexOf('=');
        if (eq === -1) continue;
        const key = line.slice(0, eq).trim();
        const val = line.slice(eq + 1).trim();
        out[key] = val;
    }
    return out;
}

function parseNum(v: string | undefined, fallback: number): number {
    if (!v) return fallback;
    const n = parseFloat(v.replace('%', '').trim());
    return Number.isFinite(n) ? n : fallback;
}

function parseBedSize(bedShape: string | undefined): { width: number; depth: number } {
    if (!bedShape) return { width: 235, depth: 235 };
    let maxX = 0;
    let maxY = 0;
    for (const pair of bedShape.split(',')) {
        const [xs, ys] = pair.trim().split('x');
        const x = parseFloat(xs);
        const y = parseFloat(ys);
        if (Number.isFinite(x)) maxX = Math.max(maxX, x);
        if (Number.isFinite(y)) maxY = Math.max(maxY, y);
    }
    return {
        width: maxX > 0 ? maxX : 235,
        depth: maxY > 0 ? maxY : 235,
    };
}

function unescapeGcode(raw: string | undefined, firstLayerTemp: number, bedTemp: number): string {
    if (!raw) return '';
    return raw
        .replace(/\\n/g, '\n')
        .replace(/\[first_layer_temperature\]/g, String(firstLayerTemp))
        .replace(/\[first_layer_bed_temperature\]/g, String(bedTemp));
}

export function loadSlicerProfiles(): SlicerProfileDTO[] {
    const dir = resolveProfilesDir();
    const result: SlicerProfileDTO[] = [];

    for (const meta of PROFILE_META) {
        const filePath = path.join(dir, meta.filename);
        if (!fs.existsSync(filePath)) continue;
        const ini = parseIni(fs.readFileSync(filePath, 'utf-8'));

        const layerHeightMm = parseNum(ini.layer_height, 0.2);
        const firstLayerHeight = parseNum(ini.first_layer_height, 0.28);
        const infillPercent = meta.defaultInfill ?? Math.round(parseNum(ini.fill_density, 10));
        const infillPattern = 'adaptivecubic';
        const brimWidth = parseNum(ini.brim_width, 0);
        const supports = parseNum(ini.support_material, 0) > 0;
        const nozzleDiameter = parseNum(ini.nozzle_diameter, 0.4);
        const filamentDiameter = parseNum(ini.filament_diameter, 1.75);
        const wallLoops = Math.max(4, Math.round(parseNum(ini.perimeters, 4)));
        const topShellLayers = Math.max(7, Math.round(parseNum(ini.top_solid_layers, 7)));
        const bottomShellLayers = Math.max(4, Math.round(parseNum(ini.bottom_solid_layers, 4)));
        const nozzleTemp = Math.round(parseNum(ini.temperature, 215));
        const firstLayerNozzleTemp = Math.round(parseNum(ini.first_layer_temperature, nozzleTemp));
        const bedTemp = Math.round(parseNum(ini.bed_temperature, 65));
        const firstLayerBedTemp = Math.round(parseNum(ini.first_layer_bed_temperature, bedTemp));
        const bed = parseBedSize(ini.bed_shape);

        // Trygge, raske Neptune 4-hastigheter innenfor smeltegrensen til PLA (~13,5 mm³/s)
        // slik at three-slicer (som mangler max_volumetric_speed-brems) ikke underekstruderer.
        const innerWallSpeed = Math.min(140, Math.round(parseNum(ini.perimeter_speed, 140)));
        const extRaw = ini.external_perimeter_speed?.trim() ?? '';
        const outerWallRaw = extRaw.endsWith('%')
            ? Math.round((parseNum(ini.perimeter_speed, 200) * parseNum(extRaw, 60)) / 100)
            : Math.round(parseNum(extRaw, 90));
        const outerWallSpeed = Math.min(90, outerWallRaw);
        const sparseInfillSpeed = Math.min(150, Math.round(parseNum(ini.infill_speed, 150)));
        const solidInfillSpeed = Math.min(150, Math.round(parseNum(ini.solid_infill_speed, 150)));
        const topSurfaceSpeed = Math.min(90, Math.round(parseNum(ini.top_solid_infill_speed, 90)));
        const travelSpeed = Math.round(parseNum(ini.travel_speed, 250));
        const retractLength = parseNum(ini.retract_length, 0.8);
        const retractSpeed = Math.round(parseNum(ini.retract_speed, 40));
        const fanSpeed = Math.round(parseNum(ini.max_fan_speed, 60));
        const closeFanFirstLayers = Math.round(parseNum(ini.disable_fan_first_layers, 3));

        result.push({
            id: meta.id,
            name: meta.name,
            description: meta.description,
            defaults: {
                layerHeightMm,
                infillPercent,
                infillPattern,
                supports,
                brim: brimWidth > 0,
            },
            params: {
                layer_height: layerHeightMm,
                first_layer_height: firstLayerHeight,
                line_width: parseNum(ini.extrusion_width, 0.45),
                wall_loops: wallLoops,
                wall_generator: 'arachne',
                top_shell_layers: topShellLayers,
                bottom_shell_layers: bottomShellLayers,
                infill_density: infillPercent / 100,
                sparse_infill_pattern: infillPattern,
                infill_wall_overlap: 25,
                flow_ratio: 1.03,
                slow_down_layer_time: 10,
                nozzle_diameter: nozzleDiameter,
                filament_diameter: filamentDiameter,
                nozzle_temp: nozzleTemp,
                first_layer_nozzle_temp: firstLayerNozzleTemp,
                bed_temp: bedTemp,
                first_layer_bed_temp: firstLayerBedTemp,
                nozzle_temperature: nozzleTemp,
                nozzle_temperature_initial_layer: firstLayerNozzleTemp,
                bed_temperature: bedTemp,
                bed_temperature_initial_layer: firstLayerBedTemp,
                print_speed: outerWallSpeed,
                inner_wall_speed: innerWallSpeed,
                sparse_infill_speed: sparseInfillSpeed,
                internal_solid_infill_speed: solidInfillSpeed,
                top_surface_speed: topSurfaceSpeed,
                travel_speed: travelSpeed,
                first_layer_speed: 25,
                initial_layer_infill_speed: 30,
                retract_length: retractLength,
                retract_speed: retractSpeed,
                z_hop: 0,
                fan_speed: fanSpeed,
                close_fan_the_first_x_layers: closeFanFirstLayers,
                machine_max_accel_xy: 5000,
                machine_accel_print: 3000,
                machine_accel_travel: 5000,
                enable_support: supports,
                brim_width: brimWidth,
                bed_width: bed.width,
                bed_depth: bed.depth,
                machine_start_gcode: unescapeGcode(ini.start_gcode, firstLayerNozzleTemp, firstLayerBedTemp),
                machine_end_gcode: unescapeGcode(ini.end_gcode, firstLayerNozzleTemp, firstLayerBedTemp),
            },
        });
    }

    return result;
}
