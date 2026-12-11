import type { RequestHandler } from './$types';
import { loadSlicerProfiles } from '$lib/server/slicerProfiles';
import { getSlicerTuningConfig } from '$lib/server/slicerTuningStorage';

export const GET: RequestHandler = async () => {
    const tuningConfig = getSlicerTuningConfig();
    const profiles = loadSlicerProfiles().map((p) => ({
        ...p,
        params: {
            ...p.params,
            ...tuningConfig.default,
        },
    }));

    return new Response(
        JSON.stringify({
            profiles,
            defaultTuning: tuningConfig.default,
            printerTunings: tuningConfig.printers,
        }),
        {
            status: 200,
            headers: {
                'Content-Type': 'application/json',
                'Cache-Control': 'no-cache',
            },
        },
    );
};
