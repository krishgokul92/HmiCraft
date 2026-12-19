/** jsdom gaps that the workbench needs in tests: ResizeObserver and matchMedia. */
import { configure } from '@testing-library/react';

// Tests that open a whole project (parse, validate, lay out) can take a few seconds on a loaded
// machine; Testing Library's default 1 s wait for `findBy…` made them flaky.
configure({ asyncUtilTimeout: 15_000 });

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

if (!('ResizeObserver' in globalThis)) {
  Object.defineProperty(globalThis, 'ResizeObserver', {
    value: ResizeObserverStub,
    writable: true,
  });
}

if (typeof window !== 'undefined' && !window.matchMedia) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}
