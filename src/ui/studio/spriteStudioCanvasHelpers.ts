export type StudioTool = 'sketch-pen' | 'sketch-eraser' | 'mask-brush' | 'mask-eraser' | 'pan';
export type ViewportBackdrop = 'checkerboard' | 'dark' | 'light';

export function createBlankWhiteRgba(width: number, height: number): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(width * height * 4);
  buf.fill(255);
  return buf;
}

export async function decodeBlobToRgba(
  blob: Blob,
  targetWidth: number,
  targetHeight: number,
  fitMode: 'stretch' | 'contain-white',
): Promise<{
  rgba: Uint8ClampedArray;
  sourceRgba: Uint8ClampedArray;
  sourceWidth: number;
  sourceHeight: number;
}> {
  const bitmap = await createImageBitmap(blob);
  const srcCanvas = document.createElement('canvas');
  const dstCanvas = document.createElement('canvas');
  try {
    srcCanvas.width = bitmap.width;
    srcCanvas.height = bitmap.height;
    const srcCtx = srcCanvas.getContext('2d');
    if (!srcCtx) {
      throw new Error('Could not initialize 2D canvas context for decoding.');
    }
    srcCtx.drawImage(bitmap, 0, 0);
    const sourceRgba = new Uint8ClampedArray(
      srcCtx.getImageData(0, 0, bitmap.width, bitmap.height).data,
    );

    dstCanvas.width = targetWidth;
    dstCanvas.height = targetHeight;
    const dstCtx = dstCanvas.getContext('2d');
    if (!dstCtx) {
      throw new Error('Could not initialize 2D canvas context for sizing.');
    }
    dstCtx.fillStyle = '#FFFFFF';
    dstCtx.fillRect(0, 0, targetWidth, targetHeight);

    if (fitMode === 'stretch' || (bitmap.width === targetWidth && bitmap.height === targetHeight)) {
      dstCtx.drawImage(bitmap, 0, 0, targetWidth, targetHeight);
    } else {
      const scale = Math.min(targetWidth / bitmap.width, targetHeight / bitmap.height);
      const drawW = Math.max(1, Math.round(bitmap.width * scale));
      const drawH = Math.max(1, Math.round(bitmap.height * scale));
      const dx = Math.floor((targetWidth - drawW) / 2);
      const dy = Math.floor((targetHeight - drawH) / 2);
      dstCtx.drawImage(bitmap, dx, dy, drawW, drawH);
    }

    const rgba = new Uint8ClampedArray(dstCtx.getImageData(0, 0, targetWidth, targetHeight).data);
    return {
      rgba,
      sourceRgba,
      sourceWidth: bitmap.width,
      sourceHeight: bitmap.height,
    };
  } finally {
    bitmap.close();
    srcCanvas.width = 0;
    srcCanvas.height = 0;
    dstCanvas.width = 0;
    dstCanvas.height = 0;
  }
}

export function paintDiskOnRgba(
  buffer: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number,
  colorValue: number,
): void {
  const r2 = radius * radius;
  const minY = Math.max(0, Math.floor(cy - radius));
  const maxY = Math.min(height - 1, Math.ceil(cy + radius));
  const minX = Math.max(0, Math.floor(cx - radius));
  const maxX = Math.min(width - 1, Math.ceil(cx + radius));

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy <= r2) {
        const idx = (y * width + x) * 4;
        buffer[idx] = colorValue;
        buffer[idx + 1] = colorValue;
        buffer[idx + 2] = colorValue;
        buffer[idx + 3] = 255;
      }
    }
  }
}

export function paintDiskOnMask(
  mask: Uint8Array,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number,
  value: 0 | 1,
): void {
  const r2 = radius * radius;
  const minY = Math.max(0, Math.floor(cy - radius));
  const maxY = Math.min(height - 1, Math.ceil(cy + radius));
  const minX = Math.max(0, Math.floor(cx - radius));
  const maxX = Math.min(width - 1, Math.ceil(cx + radius));

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy <= r2) {
        mask[y * width + x] = value;
      }
    }
  }
}

export function interpolateLine(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  cb: (x: number, y: number) => void,
): void {
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const steps = Math.max(1, Math.ceil(dist * 2));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    cb(Math.round(x0 + (x1 - x0) * t), Math.round(y0 + (y1 - y0) * t));
  }
}

export function attachStudioShortcuts(params: {
  readonly currentToolRef: { current: StudioTool };
  readonly toolBeforeSpaceRef: { current: StudioTool | null };
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly onSetTool: (next: StudioTool | ((prev: StudioTool) => StudioTool)) => void;
  readonly onToggleGrid: () => void;
}): () => void {
  const isEditableElement = (target: EventTarget | null): boolean => {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (isEditableElement(event.target)) return;

    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      if (event.shiftKey) {
        params.onRedo();
      } else {
        params.onUndo();
      }
      return;
    }

    if (event.code === 'Space' && !event.repeat) {
      event.preventDefault();
      if (params.currentToolRef.current !== 'pan') {
        params.toolBeforeSpaceRef.current = params.currentToolRef.current;
        params.onSetTool('pan');
      }
      return;
    }

    const lower = event.key.toLowerCase();
    if (lower === 'b') {
      params.onSetTool('sketch-pen');
    } else if (lower === 'e') {
      params.onSetTool('sketch-eraser');
    } else if (lower === 'm') {
      params.onSetTool((prev) => (prev === 'mask-brush' ? 'sketch-pen' : 'mask-brush'));
    } else if (lower === 'g') {
      params.onToggleGrid();
    }
  };

  const onKeyUp = (event: KeyboardEvent) => {
    if (event.code === 'Space' && params.toolBeforeSpaceRef.current) {
      params.onSetTool(params.toolBeforeSpaceRef.current);
      params.toolBeforeSpaceRef.current = null;
    }
  };

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  return () => {
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
  };
}
