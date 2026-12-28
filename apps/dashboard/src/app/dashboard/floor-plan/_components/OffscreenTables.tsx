import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from 'lucide-react';
import { useEffect, useState, type RefObject } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

type Box = { left: number; right: number; top: number; bottom: number };

const SIDES = {
  left: { Icon: ChevronLeft, where: 'à gauche', x: -1, y: 0, at: 'left-2 -translate-y-1/2' },
  right: { Icon: ChevronRight, where: 'à droite', x: 1, y: 0, at: 'right-2 -translate-y-1/2' },
  up: { Icon: ChevronUp, where: 'plus haut', x: 0, y: -1, at: 'left-1/2 top-2 -translate-x-1/2' },
  down: { Icon: ChevronDown, where: 'plus bas', x: 0, y: 1, at: 'left-1/2 -translate-x-1/2' },
} as const;
type Side = keyof typeof SIDES;

/** Combien de tables ont leur centre hors du cadre, de chaque côté. */
export function countOffscreen(boxes: Box[], view: Box): Record<Side, number> {
  const count = { left: 0, right: 0, up: 0, down: 0 };
  for (const box of boxes) {
    const x = (box.left + box.right) / 2;
    const y = (box.top + box.bottom) / 2;
    if (x < view.left) count.left += 1;
    else if (x > view.right) count.right += 1;
    else if (y < view.top) count.up += 1;
    else if (y > view.bottom) count.down += 1;
  }
  return count;
}

/** Un plan trop dense pour tenir à l'écran : combien de tables restent hors champ, et y aller. */
export function OffscreenTables({
  viewportRef,
  boxes,
}: {
  viewportRef: RefObject<HTMLDivElement | null>;
  /** Tables en pixels affichés, depuis le coin de la zone qui défile. */
  boxes: Box[];
}) {
  const [shown, setShown] = useState({ left: 0, right: 0, up: 0, down: 0, height: 0 });
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const measure = () => {
      const { scrollLeft, scrollTop, clientWidth, clientHeight } = viewport;
      const view = {
        left: scrollLeft,
        right: scrollLeft + clientWidth,
        top: scrollTop,
        bottom: scrollTop + clientHeight,
      };
      const next = { ...countOffscreen(boxes, view), height: clientHeight };
      setShown((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    };
    measure();
    viewport.addEventListener('scroll', measure, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(viewport);
    return () => {
      viewport.removeEventListener('scroll', measure);
      observer?.disconnect();
    };
  }, [viewportRef, boxes]);

  return (Object.keys(SIDES) as Side[])
    .filter((side) => shown[side] > 0)
    .map((side) => {
      const { Icon, where, x, y, at } = SIDES[side];
      const count = shown[side];
      return (
        <Button
          key={side}
          type="button"
          variant="outline"
          className={cn(
            'absolute z-20 h-11 min-w-11 gap-0.5 bg-background px-2 text-xs tabular-nums shadow-sm transition-all duration-200',
            at,
          )}
          style={
            x ? { top: shown.height / 2 } : side === 'down' ? { top: shown.height - 52 } : undefined
          }
          aria-label={`${count} ${count > 1 ? 'tables' : 'table'} ${where}`}
          onClick={() => {
            const viewport = viewportRef.current;
            viewport?.scrollBy({
              left: x * viewport.clientWidth * 0.8,
              top: y * viewport.clientHeight * 0.8,
              behavior: 'smooth',
            });
          }}
        >
          {side === 'right' ? count : null}
          <Icon size={16} aria-hidden="true" />
          {side === 'right' ? null : count}
        </Button>
      );
    });
}
