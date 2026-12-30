import type { PathBody } from '../../../../packages/platform/src/page-engine/index.js';
import './confetti.css';

/** How often each choice shows it. */
const CHANCE: Readonly<Record<string, number>> = { Rarely: 0.1, Sometimes: 0.4, Often: 0.75, Always: 1 };
const COLOURS = ['--sf-brand', '--sf-path-won', '--sf-path-complete', '--sf-path-lost', '--sf-highlight'];
const PIECES = 90;
const LASTS = 3200;

export function celebrates(path: PathBody | null | undefined, value: string, luck = Math.random()): boolean {
  return path?.active === true && path.celebrations === true && luck < (CHANCE[path.celebrationFrequency ?? 'Always'] ?? 1) && path.pathAssistantSteps.some((s) => s.picklistValueName === value && s.celebrate === true);
}

/** The confetti of a path step that is celebrated. */
export function throwConfetti(): void {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const box = document.createElement('div');
  box.className = 'dl-confetti';
  box.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < PIECES; i += 1) {
    const piece = document.createElement('i');
    piece.style.left = `${Math.random() * 100}%`;
    piece.style.background = `var(${COLOURS[i % COLOURS.length]})`;
    piece.style.animationDelay = `${Math.random() * 0.8}s`;
    piece.style.setProperty('--turn', `${360 + Math.random() * 720}deg`);
    box.append(piece);
  }
  document.querySelector('.sf-area')?.append(box);
  setTimeout(() => box.remove(), LASTS);
}
