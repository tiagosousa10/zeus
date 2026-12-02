declare const __APP_VERSION__: string;

interface Window {
  /** Present only inside the Mac app (Electron preload). */
  zeusApp?: {
    isApp: true;
    keepAwake: (on: boolean) => void;
    cacheSize: () => Promise<number>;
    clearCache: () => Promise<boolean>;
  };
}
