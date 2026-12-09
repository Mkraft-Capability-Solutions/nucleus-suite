/** Value of `attributes.source` / `metadata.source` on every row the demo-data engine writes. */
export const DEMO_SOURCE = "demo_seed";

export function demoTag(batchId: string): { source: string; demoBatch: string } {
  return { source: DEMO_SOURCE, demoBatch: batchId };
}
