/// <reference types="vite/client" />
import type { VelvyApi } from '../../preload/ui-preload';

declare global {
  interface Window {
    velvy: VelvyApi;
  }
}

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'browser-action-list': React.DetailedHTMLProps<
        React.HTMLAttributes<HTMLElement> & {
          partition?: string;
          tab?: string;
          alignment?: string;
        },
        HTMLElement
      >;
    }
  }
}

export {};
