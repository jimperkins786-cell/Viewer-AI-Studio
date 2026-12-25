/**
 * Pure binary validation for downloaded Android APK payloads.
 * Prevents browsers behind authenticated proxies or iframes from silently
 * saving an HTML redirect page as a corrupt `.apk` file.
 */

export interface ApkVerifyResult {
  valid: boolean;
  reason?: string;
  computedSha256?: string;
}

export function hasApkZipMagic(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  );
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export async function verifyApkBinary(
  bytes: Uint8Array,
  expectedSizeBytes?: number,
  expectedSha256?: string | null,
): Promise<ApkVerifyResult> {
  if (bytes.byteLength < 65_536) {
    return {
      valid: false,
      reason: `Downloaded file is too small (${bytes.byteLength} bytes) — likely an auth redirect instead of the APK.`,
    };
  }

  if (!hasApkZipMagic(bytes)) {
    return {
      valid: false,
      reason: 'Downloaded file is not a valid Android APK archive (invalid header).',
    };
  }

  if (expectedSizeBytes && expectedSizeBytes > 0 && bytes.byteLength !== expectedSizeBytes) {
    return {
      valid: false,
      reason: `Incomplete download (${bytes.byteLength} of ${expectedSizeBytes} bytes received).`,
    };
  }

  if (expectedSha256 && typeof globalThis.crypto?.subtle?.digest === 'function') {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const hashBuf = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
    const computedSha256 = bytesToHex(new Uint8Array(hashBuf));
    if (computedSha256.toLowerCase() !== expectedSha256.toLowerCase()) {
      return {
        valid: false,
        reason: 'APK integrity check failed (SHA-256 mismatch). Please retry.',
        computedSha256,
      };
    }
    return { valid: true, computedSha256 };
  }

  return { valid: true };
}

export function hasWindowsPeMagic(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 0x44) return false;
  // DOS MZ header
  if (bytes[0] !== 0x4d || bytes[1] !== 0x5a) return false;
  // PE header offset stored at 0x3c (little-endian uint32)
  const peOffset =
    bytes[0x3c] | (bytes[0x3d] << 8) | (bytes[0x3e] << 16) | (bytes[0x3f] << 24);
  if (peOffset < 0x40 || peOffset + 4 > bytes.byteLength) return false;
  return (
    bytes[peOffset] === 0x50 &&
    bytes[peOffset + 1] === 0x45 &&
    bytes[peOffset + 2] === 0x00 &&
    bytes[peOffset + 3] === 0x00
  );
}

export function computeDownloadChunks(
  totalSize: number,
  chunkSize = 4 * 1024 * 1024,
): Array<{ offset: number; length: number }> {
  if (totalSize <= 0 || chunkSize <= 0) return [];
  const chunks: Array<{ offset: number; length: number }> = [];
  for (let offset = 0; offset < totalSize; offset += chunkSize) {
    chunks.push({ offset, length: Math.min(chunkSize, totalSize - offset) });
  }
  return chunks;
}

export async function verifyWindowsExeBinary(
  bytes: Uint8Array,
  expectedSizeBytes?: number,
  expectedSha256?: string | null,
): Promise<ApkVerifyResult> {
  if (bytes.byteLength < 1024 * 1024) {
    return {
      valid: false,
      reason: `Downloaded file is too small (${bytes.byteLength} bytes) — expected the standalone Windows executable.`,
    };
  }

  if (!hasWindowsPeMagic(bytes)) {
    return {
      valid: false,
      reason: 'Downloaded file is not a valid Windows executable (invalid PE/MZ header).',
    };
  }

  if (expectedSizeBytes && expectedSizeBytes > 0 && bytes.byteLength !== expectedSizeBytes) {
    return {
      valid: false,
      reason: `Incomplete download (${bytes.byteLength} of ${expectedSizeBytes} bytes received).`,
    };
  }

  if (expectedSha256 && typeof globalThis.crypto?.subtle?.digest === 'function') {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const hashBuf = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
    const computedSha256 = bytesToHex(new Uint8Array(hashBuf));
    if (computedSha256.toLowerCase() !== expectedSha256.toLowerCase()) {
      return {
        valid: false,
        reason: 'Windows executable integrity check failed (SHA-256 mismatch). Please retry.',
        computedSha256,
      };
    }
    return { valid: true, computedSha256 };
  }

  return { valid: true };
}
