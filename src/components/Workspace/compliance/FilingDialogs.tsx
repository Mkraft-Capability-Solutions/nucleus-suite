/**
 * Filing popups of the statutory obligation calendar. Transitions call POST /api/v1/operations/filings/{id}/{action}
 * with If-Match (the row version) and an Idempotency-Key; the outcome form calls POST /api/v1/statutory-register.
 * The row changes only after the server accepts, and the server's message is shown on failure.
 */
export { FilingTransitionDialog } from "./FilingTransitionDialog";
export { FilingReceiptDialog } from "./FilingReceiptDialog";
