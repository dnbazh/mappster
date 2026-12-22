export const IMAGE_FILE_EXT_RE = /\.(png|jpe?g|jfif|webp|gif|bmp|avif|svg|ico)$/i;

const MIME_EXT_MAP: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico',
};

export function isImageFile(file: File): boolean {
  if (file.type.startsWith('image/')) {
    return true;
  }
  // On Windows/Electron, formats like .webp/.avif/.jfif may have an empty MIME type
  return file.type === '' && IMAGE_FILE_EXT_RE.test(file.name);
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable;
}

function normalizePastedImageFile(file: File): File {
  if (file.name && file.name.trim().length > 0) {
    return file;
  }
  const ext = MIME_EXT_MAP[file.type.toLowerCase()] ?? 'png';
  return new File([file], `pasted-image.${ext}`, {
    type: file.type || `image/${ext}`,
    lastModified: file.lastModified || Date.now(),
  });
}

export type ClipboardDataLike = {
  items?: ArrayLike<{ kind: string; type?: string; getAsFile?: () => File | null }> | null;
  files?: ArrayLike<File> | null;
};

export function extractImageFilesFromClipboard(
  clipboardData: ClipboardDataLike | null | undefined,
): File[] {
  if (!clipboardData) return [];

  const images: File[] = [];

  if (clipboardData.items) {
    for (let i = 0; i < clipboardData.items.length; i += 1) {
      const item = clipboardData.items[i];
      if (!item || item.kind !== 'file' || typeof item.getAsFile !== 'function') {
        continue;
      }
      const file = item.getAsFile();
      if (file && isImageFile(file)) {
        images.push(normalizePastedImageFile(file));
      }
    }
  }

  if (images.length > 0) {
    return images;
  }

  if (clipboardData.files) {
    for (let i = 0; i < clipboardData.files.length; i += 1) {
      const file = clipboardData.files[i];
      if (file && isImageFile(file)) {
        images.push(normalizePastedImageFile(file));
      }
    }
  }

  return images;
}
