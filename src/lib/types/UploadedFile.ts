export interface UploadedFile {
    name: string;
    createdDate: string | null;
    mtimeMs?: number;
    sizeBytes?: number;
}
