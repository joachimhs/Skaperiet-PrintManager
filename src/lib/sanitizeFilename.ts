/**
 * Sanitizes a filename by removing characters that cause issues with Slic3r and shell commands.
 * Keeps only alphanumeric characters, hyphens, underscores, and dots.
 */
export function sanitizeFilename(filename: string): string {
    const ext = filename.substring(filename.lastIndexOf('.'));
    const name = filename.substring(0, filename.lastIndexOf('.'));

    const sanitized = name
        .replace(/\s+/g, '_')
        .replace(/[^a-zA-Z0-9_\-]/g, '');

    return sanitized + ext;
}
