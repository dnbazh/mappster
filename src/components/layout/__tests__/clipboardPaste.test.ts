import { describe, expect, it } from 'vitest';
import { extractImageFilesFromClipboard, isImageFile } from '../clipboardPaste';

describe('clipboardPaste', () => {
  it('detects image files by MIME type or extension', () => {
    expect(isImageFile(new File(['a'], 'photo.png', { type: 'image/png' }))).toBe(true);
    expect(isImageFile(new File(['a'], 'photo.webp', { type: '' }))).toBe(true);
    expect(isImageFile(new File(['a'], 'notes.txt', { type: 'text/plain' }))).toBe(false);
    expect(isImageFile(new File(['a'], 'archive.mappster', { type: '' }))).toBe(false);
  });

  it('returns empty array for null/empty clipboard data', () => {
    expect(extractImageFilesFromClipboard(null)).toEqual([]);
    expect(extractImageFilesFromClipboard(undefined)).toEqual([]);
    expect(extractImageFilesFromClipboard({ items: [], files: [] })).toEqual([]);
  });

  it('extracts image files from clipboardData.items and assigns fallback name when empty', () => {
    const unnamedPng = new File(['pngdata'], '', { type: 'image/png' });
    const textItem = { kind: 'string', type: 'text/plain', getAsFile: () => null };
    const imageItem = { kind: 'file', type: 'image/png', getAsFile: () => unnamedPng };

    const result = extractImageFilesFromClipboard({
      items: [textItem, imageItem],
      files: [],
    });

    expect(result).toHaveLength(1);
    expect(result[0].name).toBe('pasted-image.png');
    expect(result[0].type).toBe('image/png');
  });

  it('preserves original filename when provided', () => {
    const namedWebp = new File(['webp'], 'screenshot.webp', { type: 'image/webp' });
    const result = extractImageFilesFromClipboard({
      items: [{ kind: 'file', type: 'image/webp', getAsFile: () => namedWebp }],
    });

    expect(result).toHaveLength(1);
    expect(result[0].name).toBe('screenshot.webp');
  });

  it('falls back to clipboardData.files when items contain no images', () => {
    const file1 = new File(['a'], 'first.jpg', { type: 'image/jpeg' });
    const file2 = new File(['b'], 'readme.txt', { type: 'text/plain' });
    const file3 = new File(['c'], 'second.bmp', { type: '' });

    const result = extractImageFilesFromClipboard({
      items: [{ kind: 'string', type: 'text/plain' }],
      files: [file1, file2, file3],
    });

    expect(result).toHaveLength(2);
    expect(result.map((f) => f.name)).toEqual(['first.jpg', 'second.bmp']);
  });

  it('ignores non-image clipboard content', () => {
    const result = extractImageFilesFromClipboard({
      items: [
        { kind: 'string', type: 'text/plain' },
        {
          kind: 'file',
          type: 'application/pdf',
          getAsFile: () => new File(['pdf'], 'doc.pdf', { type: 'application/pdf' }),
        },
      ],
    });

    expect(result).toEqual([]);
  });
});
