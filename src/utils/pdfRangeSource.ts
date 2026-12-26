export interface PDFRangeSource {
  /** Total byte length of the PDF reading copy. */
  length: number;
  /** Read an exclusive byte range [begin, end). */
  readRange(begin: number, end: number): Promise<Uint8Array>;
}

export function createBlobPDFRangeSource(blob: Blob): PDFRangeSource {
  if (!blob.size) throw new Error("The stored PDF is empty.");
  return {
    length: blob.size,
    async readRange(begin, end) {
      if (!Number.isSafeInteger(begin) || !Number.isSafeInteger(end) || begin < 0 || end <= begin || end > blob.size) {
        throw new RangeError("The requested PDF byte range is invalid.");
      }
      return new Uint8Array(await blob.slice(begin, end).arrayBuffer());
    }
  };
}

/**
 * Materialise a complete PDF only for operations that genuinely need all bytes
 * (for example, creating a flattened export). The reader itself uses ranges.
 */
export async function readPDFRangeSourceBlob(
  source: PDFRangeSource,
  chunkSize = 1024 * 1024
): Promise<Blob> {
  if (!Number.isSafeInteger(source.length) || source.length <= 0) {
    throw new Error("The PDF source has an invalid length.");
  }
  const chunks: BlobPart[] = [];
  for (let begin = 0; begin < source.length; begin += chunkSize) {
    const end = Math.min(source.length, begin + chunkSize);
    const bytes = await source.readRange(begin, end);
    if (bytes.byteLength !== end - begin) {
      throw new Error("The stored PDF returned an incomplete byte range.");
    }
    chunks.push(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  }
  return new Blob(chunks, { type: "application/pdf" });
}
