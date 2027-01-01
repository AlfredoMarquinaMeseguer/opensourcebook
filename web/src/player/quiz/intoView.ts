/**
 * Scrolls the quiz's own card (or the screen holding it) so `el` is in view,
 * and never a feed around it: moving a feed would move to another thing.
 * On a page of its own, the page scrolls.
 */
export function bringIntoView(el: HTMLElement) {
  const box = el.closest<HTMLElement>(".pstage, .screen9");
  const scrolls = box && box.scrollHeight > box.clientHeight + 1;
  if (!scrolls) {
    if (!el.closest(".feed9, .pplay")) el.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    return;
  }
  const r = el.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  // Room for the button to go on, under it.
  const below = r.bottom - (b.bottom - 96);
  if (below > 0) box.scrollTo?.({ top: box.scrollTop + below, behavior: "smooth" });
}
