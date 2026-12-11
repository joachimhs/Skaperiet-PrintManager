/**
 * Finjusterbare slicer-parametere som kan lagres som standardprofil eller per skriver.
 * Alle nøkler mapper 1:1 til `three-slicer` (WASM) sine kjerneparametere.
 */
export interface SlicerTuning {
    // Temperaturer (°C)
    nozzle_temperature: number;
    nozzle_temperature_initial_layer: number;
    bed_temperature: number;
    bed_temperature_initial_layer: number;
    // Vegger, lag og flyt
    wall_loops: number;
    top_shell_layers: number;
    bottom_shell_layers: number;
    first_layer_height: number;
    line_width: number;
    flow_ratio: number;
    infill_wall_overlap: number;
    // Hastigheter (mm/s)
    print_speed: number;
    inner_wall_speed: number;
    sparse_infill_speed: number;
    internal_solid_infill_speed: number;
    top_surface_speed: number;
    travel_speed: number;
    first_layer_speed: number;
    initial_layer_infill_speed: number;
    // Retraction, vifte og akselerasjon
    retract_length: number;
    retract_speed: number;
    fan_speed: number;
    close_fan_the_first_x_layers: number;
    machine_accel_print: number;
    machine_accel_travel: number;
}

export interface SlicerTuningConfig {
    default: SlicerTuning;
    printers: Record<string, SlicerTuning>;
}

export const DEFAULT_SLICER_TUNING: SlicerTuning = {
    nozzle_temperature: 215,
    nozzle_temperature_initial_layer: 215,
    bed_temperature: 65,
    bed_temperature_initial_layer: 65,
    wall_loops: 4,
    top_shell_layers: 7,
    bottom_shell_layers: 4,
    first_layer_height: 0.28,
    line_width: 0.45,
    flow_ratio: 1.03,
    infill_wall_overlap: 25,
    print_speed: 90,
    inner_wall_speed: 140,
    sparse_infill_speed: 150,
    internal_solid_infill_speed: 150,
    top_surface_speed: 90,
    travel_speed: 250,
    first_layer_speed: 25,
    initial_layer_infill_speed: 30,
    retract_length: 2.0,
    retract_speed: 40,
    fan_speed: 60,
    close_fan_the_first_x_layers: 3,
    machine_accel_print: 3000,
    machine_accel_travel: 5000,
};

const BOUNDS: Record<keyof SlicerTuning, { min: number; max: number; integer?: boolean }> = {
    nozzle_temperature: { min: 170, max: 280, integer: true },
    nozzle_temperature_initial_layer: { min: 170, max: 280, integer: true },
    bed_temperature: { min: 0, max: 110, integer: true },
    bed_temperature_initial_layer: { min: 0, max: 110, integer: true },
    wall_loops: { min: 1, max: 10, integer: true },
    top_shell_layers: { min: 1, max: 15, integer: true },
    bottom_shell_layers: { min: 1, max: 15, integer: true },
    first_layer_height: { min: 0.1, max: 0.4 },
    line_width: { min: 0.3, max: 0.8 },
    flow_ratio: { min: 0.8, max: 1.25 },
    infill_wall_overlap: { min: 0, max: 60, integer: true },
    print_speed: { min: 20, max: 300, integer: true },
    inner_wall_speed: { min: 20, max: 350, integer: true },
    sparse_infill_speed: { min: 20, max: 350, integer: true },
    internal_solid_infill_speed: { min: 20, max: 350, integer: true },
    top_surface_speed: { min: 20, max: 250, integer: true },
    travel_speed: { min: 50, max: 500, integer: true },
    first_layer_speed: { min: 10, max: 100, integer: true },
    initial_layer_infill_speed: { min: 10, max: 120, integer: true },
    retract_length: { min: 0, max: 8 },
    retract_speed: { min: 10, max: 100, integer: true },
    fan_speed: { min: 0, max: 100, integer: true },
    close_fan_the_first_x_layers: { min: 0, max: 10, integer: true },
    machine_accel_print: { min: 500, max: 10000, integer: true },
    machine_accel_travel: { min: 500, max: 12000, integer: true },
};

export function sanitizeTuning(
    raw: Partial<Record<keyof SlicerTuning, unknown>> | undefined | null,
    base: SlicerTuning = DEFAULT_SLICER_TUNING,
): SlicerTuning {
    const out: SlicerTuning = { ...base };
    if (!raw || typeof raw !== 'object') return out;
    for (const key of Object.keys(BOUNDS) as Array<keyof SlicerTuning>) {
        const val = Number(raw[key]);
        if (!Number.isFinite(val)) continue;
        const { min, max, integer } = BOUNDS[key];
        const clamped = Math.max(min, Math.min(max, val));
        out[key] = integer ? Math.round(clamped) : Math.round(clamped * 1000) / 1000;
    }
    return out;
}
