const MAX_SEGMENT_LENGTH = 60;
const MAX_BASE_LENGTH = 80;

/**
 * Sanitizes a single filename segment (e.g. a student's first name or project name).
 * Transliterates Norwegian letters (æ/ø/å) and strips diacritics and unsafe characters,
 * keeping only ASCII alphanumerics, underscores, and hyphens.
 */
export function sanitizeFilenameSegment(raw: string): string {
    if (!raw) return '';
    return raw
        .trim()
        .replace(/æ/g, 'ae')
        .replace(/Æ/g, 'Ae')
        .replace(/ø/g, 'o')
        .replace(/Ø/g, 'O')
        .replace(/å/g, 'a')
        .replace(/Å/g, 'A')
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, '_')
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .replace(/_+/g, '_')
        .replace(/-+/g, '-')
        .replace(/^[_-]+|[_-]+$/g, '')
        .slice(0, MAX_SEGMENT_LENGTH);
}

/**
 * Builds a sanitized filename base (without extension) from student first name
 * and an optional project name.
 */
export function buildStudentFilenameBase(
    firstName: string,
    projectName?: string,
    fallback = 'modell',
): string {
    const cleanFirst = sanitizeFilenameSegment(firstName);
    const cleanProject = sanitizeFilenameSegment(projectName ?? '');

    let combined = '';
    if (cleanFirst && cleanProject) {
        combined = `${cleanFirst}_${cleanProject}`;
    } else if (cleanFirst) {
        combined = cleanFirst;
    } else if (cleanProject) {
        combined = cleanProject;
    } else {
        combined = sanitizeFilenameSegment(fallback) || 'modell';
    }

    return combined.slice(0, MAX_BASE_LENGTH).replace(/[_-]+$/g, '') || 'modell';
}

/**
 * Sanitizes a filename (with or without extension) by removing characters that cause
 * issues with slicers, Moonraker, or shell commands.
 * Keeps only ASCII alphanumeric characters, hyphens, underscores, and a single extension dot.
 */
export function sanitizeFilename(filename: string): string {
    const trimmed = (filename ?? '').trim();
    const lastDot = trimmed.lastIndexOf('.');
    const hasExtension = lastDot > 0 && lastDot < trimmed.length - 1;

    if (hasExtension) {
        const stem = trimmed.slice(0, lastDot);
        const rawExt = trimmed.slice(lastDot + 1).replace(/[^a-zA-Z0-9]/g, '');
        const cleanStem = sanitizeFilenameSegment(stem) || 'modell';
        return rawExt ? `${cleanStem}.${rawExt}` : cleanStem;
    }

    return sanitizeFilenameSegment(trimmed) || 'modell';
}
