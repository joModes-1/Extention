import { useEffect, useRef } from 'react';

interface UseAutoScrollOptions {
  enabled?: boolean;
  smooth?: boolean;
  threshold?: number;
}

/**
 * Hook to automatically scroll to bottom when content changes
 * Useful for chat interfaces and logs
 */
export function useAutoScroll<T extends HTMLElement>(
  deps: React.DependencyList,
  options: UseAutoScrollOptions = {}
) {
  const { enabled = true, smooth = true, threshold = 100 } = options;
  const elementRef = useRef<T>(null);
  const shouldScrollRef = useRef(true);

  useEffect(() => {
    if (!enabled || !elementRef.current) return;

    const element = elementRef.current;
    const { scrollTop, scrollHeight, clientHeight } = element;
    const distanceFromBottom = scrollHeight - scrollTop - clientHeight;

    // Only auto-scroll if user is near the bottom
    if (shouldScrollRef.current && distanceFromBottom < threshold) {
      element.scrollTo({
        top: scrollHeight,
        behavior: smooth ? 'smooth' : 'auto',
      });
    }
  }, [deps, enabled, smooth, threshold]);

  const onScroll = () => {
    if (!elementRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = elementRef.current;
    const distanceFromBottom = scrollHeight - scrollTop - clientHeight;
    shouldScrollRef.current = distanceFromBottom < threshold;
  };

  return { ref: elementRef, onScroll };
}
