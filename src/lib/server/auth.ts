import { env } from '$env/dynamic/private';

const sessions = new Set<string>();

export function login(password: string): string | null {
    if (!env.ADMIN_PASSWORD) {
        console.error('ADMIN_PASSWORD not set in environment');
        return null;
    }
    if (password !== env.ADMIN_PASSWORD) {
        return null;
    }
    const token = crypto.randomUUID();
    sessions.add(token);
    return token;
}

export function logout(token: string): void {
    sessions.delete(token);
}

export function isAuthenticated(token: string | undefined): boolean {
    if (!token) return false;
    return sessions.has(token);
}
