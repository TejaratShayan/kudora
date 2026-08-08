/**
 * Avatar validation and metadata stripping, with no image library.
 *
 * TWO THINGS THIS FILE EXISTS TO PREVENT.
 *
 * 1. TRUSTING THE CLIENT ABOUT WHAT A FILE IS. `Content-Type` and the filename
 *    extension are both attacker-controlled. A `.png` that is actually an HTML
 *    document is a stored-XSS payload the moment anything serves it back with a
 *    sniffed type; a `.png` that is actually a 3GB zip is a disk-fill. So the format
 *    is decided by the MAGIC BYTES and nothing else, and the dimensions are read out
 *    of the header rather than believed.
 *
 * 2. PUBLISHING WHERE SOMEBODY LIVES. A photo taken on a phone carries EXIF, and
 *    EXIF carries GPS. Upload a selfie taken at home to a company directory and the
 *    coordinates of your house are now readable by all 72 colleagues with a
 *    right-click. This is the single most under-appreciated privacy hole in "let
 *    users upload a profile picture", and it is why stripping is not optional.
 *
 * WHY NO LIBRARY. `sharp` would re-encode and drop metadata as a side effect, but it
 * is a native dependency and is not in the lockfile. Rather than add one, this walks
 * the two container formats we accept and removes the metadata segments outright.
 * That is a smaller, auditable amount of code with no build story — and unlike
 * re-encoding, it cannot silently degrade the image.
 */

export type ImageFormat = 'png' | 'jpeg';

export interface InspectedImage {
  format: ImageFormat;
  width: number;
  height: number;
}

/** Big enough to look sharp on a 120px avatar at 2x; small enough to be a face. */
export const AVATAR_LIMITS = {
  maxBytes: 2 * 1024 * 1024,
  minDimension: 64,
  maxDimension: 4096,
} as const;

export class ImageRejected extends Error {}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Identifies the format and reads the dimensions out of the header.
 *
 * Throws rather than returning null: every caller has to reject, and an
 * `if (!result)` is easier to forget than a `catch`.
 */
export function inspect(buffer: Buffer): InspectedImage {
  if (buffer.length < 24) throw new ImageRejected('That file is too small to be an image');

  if (buffer.subarray(0, 8).equals(PNG_MAGIC)) {
    // IHDR is always the first chunk: length(4) type(4) width(4) height(4).
    if (buffer.subarray(12, 16).toString('ascii') !== 'IHDR') {
      throw new ImageRejected('That PNG is malformed');
    }
    return {
      format: 'png',
      width: buffer.readUInt32BE(16),
      height: buffer.readUInt32BE(20),
    };
  }

  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    return { format: 'jpeg', ...jpegDimensions(buffer) };
  }

  // Deliberately does not name what it thought the file was. "PNG or JPEG" is what
  // the person can act on; anything more is a probing oracle.
  throw new ImageRejected('Only PNG and JPEG images are accepted');
}

/**
 * Walks JPEG markers to the frame header.
 *
 * A JPEG is a sequence of segments, and the dimensions live in whichever SOFn marker
 * the encoder used — there are a dozen of them and progressive JPEGs from phones use
 * SOF2, not SOF0. Handling only SOF0 would reject perfectly ordinary photos.
 */
function jpegDimensions(buffer: Buffer): { width: number; height: number } {
  let offset = 2;

  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) throw new ImageRejected('That JPEG is malformed');

    const marker = buffer[offset + 1] ?? 0;
    // Standalone markers carry no length payload.
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }

    const length = buffer.readUInt16BE(offset + 2);
    // SOF0–SOF15, excluding the DHT/JPG/DAC markers interleaved in that range.
    const isFrameHeader =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

    if (isFrameHeader) {
      return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) };
    }

    offset += 2 + length;
  }

  throw new ImageRejected('That JPEG is malformed');
}

/**
 * Everything a person can reasonably be told, checked in one place.
 *
 * Order matters for the message quality: size first (cheapest and most common),
 * then format, then dimensions. Telling somebody their 5MB photo is "not square
 * enough" when the real problem is the size wastes their next attempt.
 */
export function assertUsableAvatar(buffer: Buffer): InspectedImage {
  if (buffer.length === 0) throw new ImageRejected('No image was uploaded');
  if (buffer.length > AVATAR_LIMITS.maxBytes) {
    throw new ImageRejected(
      `That image is ${Math.round(buffer.length / 1024)}KB. The limit is ${AVATAR_LIMITS.maxBytes / 1024}KB.`,
    );
  }

  const image = inspect(buffer);

  const smallest = Math.min(image.width, image.height);
  const largest = Math.max(image.width, image.height);
  if (smallest < AVATAR_LIMITS.minDimension) {
    throw new ImageRejected(
      `That image is ${image.width}×${image.height}. It needs to be at least ${AVATAR_LIMITS.minDimension} pixels on each side.`,
    );
  }
  if (largest > AVATAR_LIMITS.maxDimension) {
    // A decompression bomb: a few KB of PNG that expands to gigabytes in memory.
    // Caught on the declared dimensions, before anything tries to decode it.
    throw new ImageRejected(`That image is ${image.width}×${image.height}, which is too large.`);
  }

  return image;
}

/**
 * Removes every metadata segment, returning image bytes only.
 *
 * What goes: EXIF (and therefore GPS), IPTC, XMP, colour-profile comments, and the
 * textual chunks a screenshot tool writes. What stays: the pixels, and the chunks
 * needed to decode them.
 */
export function stripMetadata(buffer: Buffer, format: ImageFormat): Buffer {
  return format === 'png' ? stripPngChunks(buffer) : stripJpegSegments(buffer);
}

/**
 * PNG is a chunk stream. Critical chunks (uppercase first letter) are required to
 * render; ancillary ones are not, and that is where metadata lives.
 *
 * The allow-list is deliberate: keeping "everything except the ones I know about"
 * would carry any chunk a future tool invents, which is the wrong default for
 * something being republished to colleagues.
 */
const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'sRGB', 'acTL', 'fcTL', 'fdAT']);

function stripPngChunks(buffer: Buffer): Buffer {
  const out: Buffer[] = [buffer.subarray(0, 8)];
  let offset = 8;

  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString('ascii');
    const end = offset + 12 + length;
    if (end > buffer.length) break;

    if (PNG_KEEP.has(type)) out.push(buffer.subarray(offset, end));

    offset = end;
    if (type === 'IEND') break;
  }

  return Buffer.concat(out);
}

/**
 * JPEG: drop every APPn segment and COM.
 *
 * APP1 is EXIF (and XMP), APP13 is IPTC, APP2 is ICC. Dropping ICC can shift colour
 * slightly on a wide-gamut display — an acceptable trade for a 40px avatar against
 * republishing whatever else an encoder decided to embed.
 */
function stripJpegSegments(buffer: Buffer): Buffer {
  const out: Buffer[] = [buffer.subarray(0, 2)];
  let offset = 2;

  while (offset + 4 <= buffer.length) {
    if (buffer[offset] !== 0xff) break;

    const marker = buffer[offset + 1] ?? 0;

    // Start of scan: everything after this is entropy-coded pixel data, which has
    // no segment structure to walk. Copy the remainder verbatim and stop.
    if (marker === 0xda) {
      out.push(buffer.subarray(offset));
      break;
    }

    const length = buffer.readUInt16BE(offset + 2);
    const isMetadata = (marker >= 0xe0 && marker <= 0xef) || marker === 0xfe;

    if (!isMetadata) out.push(buffer.subarray(offset, offset + 2 + length));

    offset += 2 + length;
  }

  return Buffer.concat(out);
}
