import sharp from 'sharp';

export interface ProcessedImage {
  originalBuffer: Buffer;
  previewBuffer: Buffer;
  width: number;
  height: number;
  mimeType: string;
}

/**
 * Produces a resized + subtly watermarked JPEG preview for guest browsing
 * while keeping the original full-resolution buffer protected behind signed downloads.
 */
export async function processUploadedPhoto(
  inputBuffer: Buffer,
  watermarkText = 'CELEBRARE PREVIEW'
): Promise<ProcessedImage> {
  const image = sharp(inputBuffer).rotate();
  const meta = await image.metadata();
  const width = meta.width ?? 1200;
  const height = meta.height ?? 800;

  const previewWidth = Math.min(width, 900);
  const previewHeight = Math.round((height / width) * previewWidth) || 600;

  const svgWatermark = Buffer.from(`
    <svg width="${previewWidth}" height="${previewHeight}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <pattern id="wm" width="260" height="140" patternUnits="userSpaceOnUse" patternTransform="rotate(-24)">
          <text x="10" y="70" font-family="Georgia, serif" font-size="18" fill="rgba(255,255,255,0.28)" letter-spacing="3">${escapeXml(watermarkText)}</text>
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#wm)" />
      <rect x="0" y="${previewHeight - 32}" width="${previewWidth}" height="32" fill="rgba(20,20,20,0.45)" />
      <text x="14" y="${previewHeight - 11}" font-family="system-ui, sans-serif" font-size="12" fill="rgba(255,255,255,0.88)">Preview only — Full resolution unlocks on UPI payment</text>
    </svg>
  `);

  const previewBuffer = await sharp(inputBuffer)
    .rotate()
    .resize({ width: previewWidth, withoutEnlargement: true })
    .composite([{ input: svgWatermark, top: 0, left: 0 }])
    .jpeg({ quality: 78 })
    .toBuffer();

  const originalBuffer = await sharp(inputBuffer)
    .rotate()
    .jpeg({ quality: 94 })
    .toBuffer();

  return {
    originalBuffer,
    previewBuffer,
    width,
    height,
    mimeType: 'image/jpeg',
  };
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

