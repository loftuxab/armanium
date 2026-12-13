import { useEffect, useRef, useState, type ImgHTMLAttributes } from 'react';
import { readObjectUrl } from '../api/content';

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'loading' | 'onError'> & {
  /** A repository address without the session ticket (`contentPath`, `renditionPath`, `thumbnailPath`). */
  path: string;
  /** Read only once the image comes near the viewport, as `loading="lazy"` does for an ordinary image. */
  lazy?: boolean;
  /** The image could not be read or shown. */
  onError?: () => void;
};

/** How far outside the viewport a lazy image starts loading. */
const LAZY_MARGIN = '200px';

/**
 * An image from the repository. The browser would send an `<img src>` without the Authorization header, so the
 * address would need the ticket in it (`alf_ticket`), where logs, the clipboard and the download list keep it.
 * Here the image is read with the ticket in the header and shown from an object URL, revoked when the image goes.
 */
export function ContentImage({ path, lazy = false, onError, ...img }: Props) {
  const ref = useRef<HTMLImageElement>(null);
  const [near, setNear] = useState(!lazy);
  const [src, setSrc] = useState<{ path: string; url: string } | null>(null);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    // The image's box: an image without a source and with an empty alt text may take no room, so it is never "near".
    const element = ref.current?.parentElement ?? ref.current;
    if (near || !element) return;
    if (typeof IntersectionObserver === 'undefined') return setNear(true);
    const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), { rootMargin: LAZY_MARGIN });
    observer.observe(element);
    return () => observer.disconnect();
  }, [near]);

  useEffect(() => {
    if (!near) return;
    const controller = new AbortController();
    let url: string | null = null;
    readObjectUrl(path, controller.signal).then(
      (made) => {
        if (controller.signal.aborted) return URL.revokeObjectURL(made);
        url = made;
        setSrc({ path, url });
      },
      () => !controller.signal.aborted && onErrorRef.current?.(),
    );
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [path, near]);

  // An address of an earlier path is never shown for this one: it has been revoked.
  return <img ref={ref} {...img} src={src?.path === path ? src.url : undefined} onError={() => onErrorRef.current?.()} />;
}
