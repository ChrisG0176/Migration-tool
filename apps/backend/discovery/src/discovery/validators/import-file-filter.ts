// ProWinTech Migration Suite — discovery service — import upload validation
import { BadRequestException } from '@nestjs/common';
import { extname } from 'node:path';

export const MAX_IMPORT_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

export const ALLOWED_IMPORT_MIME_TYPES = new Set([
  'application/json',
  'text/json',
  'text/csv',
  'application/csv',
  'text/plain',
]);

export const ALLOWED_IMPORT_EXTENSIONS = new Set(['.json', '.csv', '.txt']);

export function importFileFilter(
  _req: unknown,
  file: Express.Multer.File,
  callback: (error: Error | null, acceptFile: boolean) => void,
): void {
  const ext = extname(file.originalname || '').toLowerCase();
  if (
    !ALLOWED_IMPORT_MIME_TYPES.has(file.mimetype) ||
    !ALLOWED_IMPORT_EXTENSIONS.has(ext)
  ) {
    callback(
      new BadRequestException(
        `Unsupported file type "${file.mimetype}"${ext ? ` (${ext})` : ''}. Supported: .json, .csv, .txt`,
      ),
      false,
    );
    return;
  }
  callback(null, true);
}
