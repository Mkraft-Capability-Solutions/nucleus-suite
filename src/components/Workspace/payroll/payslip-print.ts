"use client";

import { useCallback, useState } from "react";
import { getPayslipDocument } from "./payroll-api";
import type { PayslipDocument } from "./payroll-types";

export type PayslipViewer = {
  /** The payslip being shown, or null when the viewer is closed. */
  document: PayslipDocument | null;
  /** True when the popup was opened by Download: it starts "Save as PDF" straight away. */
  autoPrint: boolean;
  /** Load one payslip (the server re-checks scope) and show it in the popup; returns the error message, if any. */
  open: (id: string, options?: { download?: boolean }) => Promise<string | null>;
  close: () => void;
};

/**
 * State for the printable payslip view (PayslipDocumentView, design/nucleus_payslip_ui_sample_E0001.html).
 * Shared by the payslip register and the employee overview so both open the same document.
 */
export function usePayslipViewer(): PayslipViewer {
  const [document, setDocument] = useState<PayslipDocument | null>(null);
  const [autoPrint, setAutoPrint] = useState(false);
  const open = useCallback(async (id: string, options?: { download?: boolean }) => {
    const result = await getPayslipDocument(id);
    if (!result.ok || !result.data) return result.message;
    setAutoPrint(options?.download === true);
    setDocument(result.data);
    return null;
  }, []);
  const close = useCallback(() => { setDocument(null); setAutoPrint(false); }, []);
  return { document, autoPrint, open, close };
}
