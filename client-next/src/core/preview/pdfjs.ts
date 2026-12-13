/**
 * pdf.js setup. Import this before `pdfjs-dist/legacy/web/pdf_viewer.mjs`, which reads the library
 * from `globalThis.pdfjsLib` when it loads.
 * The legacy build: the modern one needs very recent browser APIs (e.g. Map.getOrInsertComputed).
 */
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { ticketHeaders } from '../api/client';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;
(globalThis as unknown as { pdfjsLib: typeof pdfjsLib }).pdfjsLib = pdfjsLib;

// cMaps, standard fonts, wasm decoders and ICC profiles from our own origin, relative to <base href>.
// The build copies them to assets/pdfjs-<version>/ (see vite.config.ts).
const assetBase = new URL(
  import.meta.env.DEV ? '/node_modules/pdfjs-dist/' : `assets/pdfjs-${pdfjsLib.version}/`,
  document.baseURI,
).href;

/**
 * Opens a PDF with range requests, without fetching the whole file up front. `url` is a repository address without
 * the session ticket (`contentPath`, `renditionPath`): every request sends the ticket in the Authorization header.
 * The worker is created here, so `close(force)` can end it: `close()` destroys the document first
 * (once nothing is pending); `close(true)` terminates the worker at once. Destroying a document
 * with work pending makes pdf.js raise errors inside the worker that no one can catch, and a thread
 * that is simply terminated raises none.
 */
export function openPdf(url: string) {
  const port = new Worker(workerUrl, { type: 'module' });
  const task = pdfjsLib.getDocument({
    url,
    httpHeaders: ticketHeaders(),
    worker: pdfjsLib.PDFWorker.create({ port }),
    disableAutoFetch: true,
    disableStream: true,
    rangeChunkSize: 256 * 1024,
    cMapUrl: assetBase + 'cmaps/',
    standardFontDataUrl: assetBase + 'standard_fonts/',
    wasmUrl: assetBase + 'wasm/',
    iccUrl: assetBase + 'iccs/',
  });
  const close = async (force = false) => {
    try {
      if (!force) await task.destroy();
    } finally {
      port.terminate(); // pdf.js does not terminate a worker it was given
    }
  };
  return { task, close };
}

/**
 * The document as the viewer should see it, plus `idle()`: settles once every request the viewer
 * made through it (document and page methods, render tasks, text content streams) has settled.
 * pdf.js rejects whatever is still pending when a document is destroyed, in places where nothing
 * catches it, so the document must only be destroyed when `idle()` has settled. Results and
 * errors reach the viewer unchanged.
 */
export function trackRequests<T extends object>(pdf: T): { pdf: T; idle: () => Promise<void> } {
  const pending = new Set<Promise<unknown>>();
  const track = <P extends Promise<unknown>>(promise: P): P => {
    pending.add(promise);
    const settled = () => void pending.delete(promise);
    promise.then(settled, settled);
    return promise;
  };
  // A text content stream is pending until it is read to the end, fails, or its cancel is confirmed.
  const trackStream = (stream: ReadableStream) => {
    const reader = stream.getReader();
    let finish!: () => void;
    track(new Promise<void>((resolve) => (finish = resolve)));
    return new ReadableStream({
      async pull(controller) {
        try {
          const { value, done } = await reader.read();
          if (done) {
            finish();
            controller.close();
          } else controller.enqueue(value);
        } catch (error) {
          finish();
          controller.error(error);
        }
      },
      async cancel(reason) {
        try {
          await reader.cancel(reason);
        } finally {
          finish();
        }
      },
    });
  };
  const proxies = new WeakMap<object, object>();
  const wrap = <O extends object>(target: O): O => {
    let proxy = proxies.get(target);
    if (!proxy) {
      proxy = new Proxy(target, {
        // Bound to the target: pdf.js classes use private fields, which a proxy cannot reach.
        get(obj, prop) {
          const value: unknown = Reflect.get(obj, prop, obj);
          if (typeof value !== 'function') return value;
          return (...args: unknown[]) => {
            const result: unknown = value.apply(obj, args);
            if (result instanceof Promise) {
              return track(prop === 'getPage' ? result.then((page: object) => wrap(page)) : result);
            }
            if (result instanceof ReadableStream) return trackStream(result);
            const task = result as { promise?: unknown } | null;
            if (task?.promise instanceof Promise) track(task.promise); // a render task
            return result;
          };
        },
      });
      proxies.set(target, proxy);
    }
    return proxy as O;
  };
  const idle = async () => {
    while (pending.size) await Promise.allSettled([...pending]);
  };
  return { pdf: wrap(pdf), idle };
}

export { pdfjsLib };
