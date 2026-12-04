/** Resolve and validate the saved profile; preserve existing cryptographic keys. */
export function ensureLocalConfig(): string;
/** Where the installed app keeps its data. */
export function installedDataDir(): string;
/** Where `npm run dev` keeps the data of the checkout at `root`. */
export function developmentDataDir(root?: string): string;
