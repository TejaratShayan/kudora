import { deflateSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import {
  AVATAR_LIMITS,
  ImageRejected,
  assertUsableAvatar,
  inspect,
  stripMetadata,
} from '../../src/profiles/image.js';

/**
 * Avatar handling — the part where a profile picture is also an attack surface.
 *
 * Everything here is built from real bytes rather than fixtures on disk, so the
 * tests say exactly which byte matters. Two properties are being defended:
 *
 *   - the FORMAT is decided by magic bytes, never by what the client claimed;
 *   - the METADATA is gone, because EXIF carries GPS and a selfie taken at home
 *     would otherwise publish somebody's address to all 72 colleagues.
 */

// ── builders ─────────────────────────────────────────────────────────────────

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  // The CRC is not verified by anything under test, so a placeholder keeps these
  // builders honest about what they are: byte-shaped, not valid-image-shaped.
  return Buffer.concat([length, Buffer.from(type, 'ascii'), data, Buffer.alloc(4)]);
}

function png(
  options: { width?: number; height?: number; extraChunks?: Array<[string, string]> } = {},
): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(options.width ?? 256, 0);
  ihdr.writeUInt32BE(options.height ?? 256, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // truecolour with alpha

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    ...(options.extraChunks ?? []).map(([type, payload]) =>
      pngChunk(type, Buffer.from(payload, 'latin1')),
    ),
    pngChunk('IDAT', deflateSync(Buffer.alloc(16))),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function jpegSegment(marker: number, payload: Buffer): Buffer {
  const header = Buffer.alloc(4);
  header[0] = 0xff;
  header[1] = marker;
  header.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([header, payload]);
}

function jpeg(
  options: { width?: number; height?: number; sof?: number; withExif?: boolean } = {},
): Buffer {
  const sofPayload = Buffer.alloc(15);
  sofPayload[0] = 8; // precision
  sofPayload.writeUInt16BE(options.height ?? 256, 1);
  sofPayload.writeUInt16BE(options.width ?? 256, 3);
  sofPayload[5] = 3; // components

  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    ...(options.withExif === false
      ? []
      : [
          // APP1 / EXIF, carrying a GPS tag we can search for afterwards.
          jpegSegment(
            0xe1,
            Buffer.concat([
              Buffer.from('Exif\0\0', 'latin1'),
              Buffer.from('GPSLatitude 51.5074N', 'latin1'),
            ]),
          ),
          // APP13 / IPTC.
          jpegSegment(0xed, Buffer.from('Photoshop 3.0\0IPTC-CREDIT', 'latin1')),
          // COM.
          jpegSegment(0xfe, Buffer.from('Taken at home', 'latin1')),
        ]),
    jpegSegment(options.sof ?? 0xc0, sofPayload),
    Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00]),
    Buffer.from([0x12, 0x34, 0x56, 0x78]), // "pixels"
    Buffer.from([0xff, 0xd9]),
  ]);
}

// ── format is decided by the bytes ───────────────────────────────────────────

describe('the format comes from the magic bytes, not the client', () => {
  it('reads a PNG header', () => {
    expect(inspect(png({ width: 512, height: 384 }))).toEqual({
      format: 'png',
      width: 512,
      height: 384,
    });
  });

  it('reads a JPEG header', () => {
    expect(inspect(jpeg({ width: 640, height: 480 }))).toEqual({
      format: 'jpeg',
      width: 640,
      height: 480,
    });
  });

  it('reads a PROGRESSIVE JPEG, which is what phones actually produce', () => {
    // Handling only SOF0 would reject ordinary photos. SOF2 is progressive.
    expect(inspect(jpeg({ width: 800, height: 600, sof: 0xc2 })).width).toBe(800);
  });

  it('REJECTS AN HTML FILE NAMED .png — the stored-XSS payload', () => {
    const html = Buffer.from('<html><script>fetch("/api/v1/me")</script></html>', 'utf8');
    expect(() => inspect(html)).toThrow(ImageRejected);
  });

  it('rejects an SVG, which is a document that can carry script', () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>', 'utf8');
    expect(() => inspect(svg)).toThrow(/PNG and JPEG/);
  });

  it('rejects a GIF, politely and without naming what it detected', () => {
    // The message says what IS accepted. Saying "that is a GIF" turns the endpoint
    // into a format-detection oracle for anyone probing it.
    const gif = Buffer.concat([Buffer.from('GIF89a', 'ascii'), Buffer.alloc(32)]);
    expect(() => inspect(gif)).toThrow(/Only PNG and JPEG images are accepted/);
  });

  it('rejects a truncated file rather than reading past the end', () => {
    expect(() => inspect(Buffer.alloc(8))).toThrow(ImageRejected);
  });

  it('rejects a PNG whose first chunk is not IHDR', () => {
    const broken = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      pngChunk('tEXt', Buffer.from('nope', 'ascii')),
    ]);
    expect(() => inspect(broken)).toThrow(/malformed/i);
  });
});

// ── limits ───────────────────────────────────────────────────────────────────

describe('what counts as a usable avatar', () => {
  it('accepts an ordinary photo', () => {
    expect(assertUsableAvatar(jpeg({ width: 400, height: 400 })).format).toBe('jpeg');
  });

  it('rejects an empty body', () => {
    expect(() => assertUsableAvatar(Buffer.alloc(0))).toThrow(/No image/);
  });

  it('rejects a file over the size limit, and says how big it was', () => {
    const huge = Buffer.concat([png(), Buffer.alloc(AVATAR_LIMITS.maxBytes)]);
    expect(() => assertUsableAvatar(huge)).toThrow(/The limit is/);
  });

  it('rejects an image too small to render at 2x', () => {
    expect(() => assertUsableAvatar(png({ width: 32, height: 32 }))).toThrow(/at least 64 pixels/);
  });

  it('REJECTS A DECOMPRESSION BOMB on its declared dimensions', () => {
    // A few hundred bytes of PNG header claiming 40000×40000. Caught before
    // anything tries to allocate it.
    expect(() => assertUsableAvatar(png({ width: 40_000, height: 40_000 }))).toThrow(/too large/);
  });

  it('reports the size problem before the dimension problem', () => {
    // Telling somebody their 5MB photo is the wrong shape wastes their next attempt.
    const huge = Buffer.concat([
      png({ width: 10, height: 10 }),
      Buffer.alloc(AVATAR_LIMITS.maxBytes),
    ]);
    expect(() => assertUsableAvatar(huge)).toThrow(/The limit is/);
  });
});

// ── metadata ─────────────────────────────────────────────────────────────────

describe('metadata is removed, because EXIF carries GPS', () => {
  it('STRIPS EXIF FROM A JPEG — the coordinates of somebody’s house', () => {
    const withGps = jpeg();
    expect(withGps.includes(Buffer.from('GPSLatitude', 'latin1'))).toBe(true);

    const cleaned = stripMetadata(withGps, 'jpeg');
    expect(cleaned.includes(Buffer.from('GPSLatitude', 'latin1'))).toBe(false);
    expect(cleaned.includes(Buffer.from('Exif', 'latin1'))).toBe(false);
  });

  it('strips IPTC and the comment segment too', () => {
    const cleaned = stripMetadata(jpeg(), 'jpeg');
    expect(cleaned.includes(Buffer.from('IPTC-CREDIT', 'latin1'))).toBe(false);
    expect(cleaned.includes(Buffer.from('Taken at home', 'latin1'))).toBe(false);
  });

  it('keeps the image decodable — header, frame and pixel data survive', () => {
    const cleaned = stripMetadata(jpeg({ width: 300, height: 200 }), 'jpeg');
    expect(inspect(cleaned)).toEqual({ format: 'jpeg', width: 300, height: 200 });
    // The scan data is still there, verbatim.
    expect(cleaned.includes(Buffer.from([0x12, 0x34, 0x56, 0x78]))).toBe(true);
    expect(cleaned.subarray(-2).equals(Buffer.from([0xff, 0xd9]))).toBe(true);
  });

  it('strips PNG text chunks, where screenshot tools write software and paths', () => {
    const withText = png({
      extraChunks: [
        ['tEXt', 'Software\0Screenshot on MacBook of Amin'],
        ['iTXt', 'Comment\0\0\0\0home office'],
        ['eXIf', 'GPSLatitude'],
      ],
    });
    expect(withText.includes(Buffer.from('MacBook of Amin', 'latin1'))).toBe(true);

    const cleaned = stripMetadata(withText, 'png');
    expect(cleaned.includes(Buffer.from('MacBook of Amin', 'latin1'))).toBe(false);
    expect(cleaned.includes(Buffer.from('home office', 'latin1'))).toBe(false);
    expect(cleaned.includes(Buffer.from('GPSLatitude', 'latin1'))).toBe(false);
  });

  it('keeps the PNG decodable and its dimensions intact', () => {
    const cleaned = stripMetadata(
      png({ width: 128, height: 128, extraChunks: [['tEXt', 'x\0y']] }),
      'png',
    );
    expect(inspect(cleaned)).toEqual({ format: 'png', width: 128, height: 128 });
    expect(cleaned.subarray(-8, -4).toString('ascii')).toBe('IEND');
  });

  it('keeps transparency and colour-space chunks a browser needs', () => {
    const withKeepers = png({
      extraChunks: [
        ['tRNS', '\0\0\0'],
        ['sRGB', '\0'],
        ['tEXt', 'a\0b'],
      ],
    });
    const cleaned = stripMetadata(withKeepers, 'png');
    expect(cleaned.includes(Buffer.from('tRNS', 'ascii'))).toBe(true);
    expect(cleaned.includes(Buffer.from('sRGB', 'ascii'))).toBe(true);
    expect(cleaned.includes(Buffer.from('tEXt', 'ascii'))).toBe(false);
  });

  it('is idempotent — stripping an already-clean image changes nothing', () => {
    const clean = stripMetadata(jpeg({ withExif: false }), 'jpeg');
    expect(stripMetadata(clean, 'jpeg').equals(clean)).toBe(true);
  });

  it('makes the file smaller, which is the observable side of the point', () => {
    const dirty = jpeg();
    expect(stripMetadata(dirty, 'jpeg').length).toBeLessThan(dirty.length);
  });
});
