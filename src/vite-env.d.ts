/// <reference types="vite/client" />

import type { StarscreenBridge } from './types';

declare global {
  interface Window {
    starscreen?: StarscreenBridge;
  }
}

export {};
