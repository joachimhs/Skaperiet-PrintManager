import fs from 'fs';
import path from 'path';
import {
    DEFAULT_SLICER_TUNING,
    sanitizeTuning,
    type SlicerTuning,
    type SlicerTuningConfig,
} from '$lib/slicerTuning';

const DATA_DIR = fs.existsSync('/app/data') ? '/app/data' : path.resolve(process.cwd(), 'data');
const TUNING_FILE = path.join(DATA_DIR, 'slicer-tuning.json');

function ensureDataDir(): void {
    if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
    }
}

export function getSlicerTuningConfig(): SlicerTuningConfig {
    ensureDataDir();
    if (!fs.existsSync(TUNING_FILE)) {
        return {
            default: { ...DEFAULT_SLICER_TUNING },
            printers: {},
        };
    }
    try {
        const parsed = JSON.parse(fs.readFileSync(TUNING_FILE, 'utf-8'));
        const def = sanitizeTuning(parsed?.default, DEFAULT_SLICER_TUNING);
        const printers: Record<string, SlicerTuning> = {};
        if (parsed?.printers && typeof parsed.printers === 'object') {
            for (const [name, val] of Object.entries(parsed.printers)) {
                if (name && typeof val === 'object' && val !== null) {
                    printers[name] = sanitizeTuning(val as Partial<SlicerTuning>, def);
                }
            }
        }
        return { default: def, printers };
    } catch (err) {
        console.error('Failed to read slicer-tuning.json, using defaults:', err);
        return {
            default: { ...DEFAULT_SLICER_TUNING },
            printers: {},
        };
    }
}

function writeTuningConfig(config: SlicerTuningConfig): void {
    ensureDataDir();
    fs.writeFileSync(TUNING_FILE, JSON.stringify(config, null, 2));
}

export function saveSlicerTuning(options: {
    tuning: Partial<SlicerTuning>;
    targets?: string[];
    applyToDefault?: boolean;
}): SlicerTuningConfig {
    const config = getSlicerTuningConfig();
    const clean = sanitizeTuning(options.tuning, config.default);

    if (options.applyToDefault) {
        config.default = { ...clean };
    }

    if (Array.isArray(options.targets)) {
        for (const rawName of options.targets) {
            const name = typeof rawName === 'string' ? rawName.trim() : '';
            if (name) {
                config.printers[name] = { ...clean };
            }
        }
    }

    writeTuningConfig(config);
    return config;
}

export function resetSlicerTuning(options: {
    printer?: string;
    resetDefault?: boolean;
}): SlicerTuningConfig {
    const config = getSlicerTuningConfig();
    if (options.resetDefault) {
        config.default = { ...DEFAULT_SLICER_TUNING };
    }
    if (options.printer && config.printers[options.printer]) {
        delete config.printers[options.printer];
    }
    writeTuningConfig(config);
    return config;
}
