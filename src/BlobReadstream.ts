import type { BlobClient, BlobDownloadToBufferOptions } from "@azure/storage-blob";
import { Readable, type ReadableOptions } from "stream";

export type BlobReadstreamParameters = {
  blobClient: BlobClient;
  contentLength: number;
  byteRange?: number;
  downloadToBufferOptions?: BlobDownloadToBufferOptions;
}

export class BlobReadstream extends Readable {
  private blobClient: BlobClient;
  private blobDownloadToBufferOptions: BlobDownloadToBufferOptions | undefined;
  private curr: number = 0;
  private contentLength: number;
  private range: number;
  private inFlight = false;
  private needsRead = false;
  private ended = false;

  constructor(
    blobReadstreamParameters: BlobReadstreamParameters,
    nodeReadableOptions?: ReadableOptions
  ) {
    super(nodeReadableOptions);
    const {
      blobClient,
      contentLength,
      byteRange,
      downloadToBufferOptions
    } = blobReadstreamParameters;

    this.blobClient = blobClient;
    this.contentLength = contentLength;
    this.range = byteRange || 64 * 1024;
    this.blobDownloadToBufferOptions = downloadToBufferOptions;
  }
  
  private drainBuffer() {
    while(this.read());
  }
  
  private getRequestRange() {
    if (this.curr + this.range > this.contentLength) {
      return this.contentLength - this.curr;
    }

    return this.range;
  }

  private endStream() {
    if (this.ended) return;
    this.ended = true;
    this.push(null);
  }

  /**
  * Adjust size of byte range to grab in `downloadToBuffer` call
  *
  * @param {number} bytes - Numnber of bytes to set for range
  **/
  adjustByteRange(bytes: number) {
    this.range = bytes;
  }

  /**
  * Drains the internal buffer and
  * moves cursor bytes length back in the file
  *
  * If current position - number of bytes to move back
  * is <= 0, set cursor at beginning of file
  *
  * @param {number} bytes - Number of bytes to subtract from cursor (defaults to range)
  **/
  moveCursorBack(bytes: number = this.range) {
    this.drainBuffer();
    if (this.curr - bytes > 0) {
      this.curr -= bytes;
    } else {
      this.curr = 0;
    }
  }
  
  /**
  * Drains the internal buffer and
  * moves cursor bytes length forward in the file
  *
  * If current cursor position + number of bytes to move forward
  * is greater than the length of the file, set cursor at end of file
  *
  * @param {number} bytes - Number of bytes to add to the cursor (defaults to range)
  **/
  moveCursorForward(bytes: number = this.range) {
    this.drainBuffer();
    if (this.curr + bytes <= this.contentLength) {
      this.curr += bytes;
    } else {
      this.curr += this.contentLength + 1;
    }
  }

  _read(): void {
    if (this.destroyed || this.ended) return;
    if (this.inFlight) {
      this.needsRead = true;
      return;
    }

    if (this.curr >= this.contentLength) {
      this.endStream();
      return;
    }

    this.inFlight = true;
    this.needsRead = false;

    const requestRange = this.getRequestRange();
    const start = this.curr;

    const buff = Buffer.alloc(requestRange);
    
    this.blobClient.downloadToBuffer(
      buff,
      start,
      requestRange,
      this.blobDownloadToBufferOptions
    ).then(() => {
      if (this.destroyed || this.ended) return;
      this.curr = start + buff.byteLength;
      this.push(buff);
      if (this.curr >= this.contentLength) this.endStream();
    }).catch((error: unknown) => {
      this.destroy(error as Error);
    }).finally(() => {
      this.inFlight = false;
      if (this.needsRead) {
        this._read();
      }
    });
  }
}
