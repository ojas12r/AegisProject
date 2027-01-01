'use client';
import { useEffect } from 'react';

/** The page arrives as words and still pictures. This turns it into the scene, where that will work. */
export function Live({ root }: { root: string }) {
  useEffect(() => {
    const page = document.documentElement;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let stop = () => {};
    let gone = false;
    page.classList.add('loading');
    import('@/lib/scroll')
      .then(({ start }) => start(document.getElementById(root)!))
      .then((end) => {
        page.classList.remove('loading');
        if (gone) end();
        else stop = end;
      })
      .catch((error) => {
        console.warn('Showing the still version:', error);
        page.classList.remove('loading', 'live');
      });
    return () => {
      gone = true;
      stop();
      page.classList.remove('loading');
    };
  }, [root]);
  return null;
}
