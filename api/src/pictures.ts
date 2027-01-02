export type PictureType = 'image/webp' | 'image/jpeg' | 'image/png';
const DATA_URL = /^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/]+={0,2})$/;

/** Whether the bytes start as a file of that type does (what it says it is isn't taken on trust). */
function looksLike(type: PictureType, b: Buffer): boolean {
    if (type === 'image/png') return b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    if (type === 'image/jpeg') return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    return b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP';
}

/** The picture in a data: URL, or null if it isn't one, is empty, or weighs more than `maxBytes`. */
export function readPicture(dataUrl: string, maxBytes: number): { type: PictureType; data: Buffer } | null {
    const found = DATA_URL.exec(dataUrl);
    if (!found) return null;
    const type = found[1] as PictureType, data = Buffer.from(found[2]!, 'base64');
    return data.length && data.length <= maxBytes && looksLike(type, data) ? { type, data } : null;
}
