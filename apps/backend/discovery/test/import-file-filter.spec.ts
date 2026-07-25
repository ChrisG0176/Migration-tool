import { BadRequestException } from '@nestjs/common';
import { importFileFilter, MAX_IMPORT_FILE_BYTES } from '../src/discovery/validators/import-file-filter';

function makeFile(overrides: Partial<Express.Multer.File> = {}): Express.Multer.File {
  return {
    originalname: 'assets.csv',
    mimetype: 'text/csv',
    ...overrides,
  } as Express.Multer.File;
}

describe('importFileFilter', () => {
  it('accepts an allowed CSV file', () => {
    const callback = jest.fn();
    importFileFilter(null, makeFile(), callback);
    expect(callback).toHaveBeenCalledWith(null, true);
  });

  it('accepts an allowed JSON file', () => {
    const callback = jest.fn();
    importFileFilter(null, makeFile({ originalname: 'assets.json', mimetype: 'application/json' }), callback);
    expect(callback).toHaveBeenCalledWith(null, true);
  });

  it('rejects a mismatched mimetype', () => {
    const callback = jest.fn();
    importFileFilter(null, makeFile({ mimetype: 'application/x-msdownload' }), callback);
    expect(callback).toHaveBeenCalledWith(expect.any(BadRequestException), false);
  });

  it('rejects a disallowed extension even with an allowed mimetype', () => {
    const callback = jest.fn();
    importFileFilter(null, makeFile({ originalname: 'payload.exe', mimetype: 'text/plain' }), callback);
    expect(callback).toHaveBeenCalledWith(expect.any(BadRequestException), false);
  });

  it('rejects a double extension bypass attempt', () => {
    const callback = jest.fn();
    importFileFilter(null, makeFile({ originalname: 'assets.csv.exe', mimetype: 'text/csv' }), callback);
    expect(callback).toHaveBeenCalledWith(expect.any(BadRequestException), false);
  });

  it('exposes a 10 MB size limit', () => {
    expect(MAX_IMPORT_FILE_BYTES).toBe(10 * 1024 * 1024);
  });
});
