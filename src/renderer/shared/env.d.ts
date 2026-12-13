/// <reference types="vite/client" />
import type { VelvyApi } from '@shared/velvy-api';

declare global {
  interface Window {
    velvy: VelvyApi;
  }
}

export {};
