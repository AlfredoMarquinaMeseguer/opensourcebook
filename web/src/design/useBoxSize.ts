import { useLayoutEffect, useState } from "react";

/** The inner size of a box, kept up to date as it changes; undefined until it is measured. */
export function useBoxSize(el: HTMLElement | null): { w: number; h: number } | undefined {
  const [size, setSize] = useState<{ w: number; h: number }>();
  useLayoutEffect(() => {
    if (!el) return;
    const read = () => {
      const style = getComputedStyle(el);
      const w = el.clientWidth - parseFloat(style.paddingLeft || "0") - parseFloat(style.paddingRight || "0");
      const h = el.clientHeight - parseFloat(style.paddingTop || "0") - parseFloat(style.paddingBottom || "0");
      setSize((old) => (w > 0 ? (old && old.w === w && old.h === h ? old : { w, h }) : undefined));
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, [el]);
  return size;
}
