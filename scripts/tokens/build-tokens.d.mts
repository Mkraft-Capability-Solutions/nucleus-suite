export interface AppearanceCatalog { palette?: Record<string, string>; themes: Array<{ id: string; mode: string; tokens: Record<string, string> }>; }
export const BEGIN: string;
export const END: string;
export function generate(catalog: AppearanceCatalog): string;
export function tokenNames(catalog: AppearanceCatalog): Set<string>;
export function splice(css: string, region: string): string;
