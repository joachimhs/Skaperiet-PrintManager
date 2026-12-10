import type { RequestHandler } from './$types';
import { loadSlicerProfiles } from '$lib/server/slicerProfiles';

export const GET: RequestHandler = async () => {
    const profiles = loadSlicerProfiles();
    return new Response(JSON.stringify({ profiles }), {
        status: 200,
        headers: {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-cache',
        },
    });
};
