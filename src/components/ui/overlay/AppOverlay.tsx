"use client";

import { forwardRef, type ReactElement, type Ref } from "react";
import Dialog, { type DialogProps } from "@mui/material/Dialog";
import Slide from "@mui/material/Slide";
import useMediaQuery from "@mui/material/useMediaQuery";
import type { TransitionProps } from "@mui/material/transitions";
import styles from "./AppOverlay.module.css";

/**
 * Shared overlay primitives. Owner directive: pick the container by content — a popup card as large as its content
 * (never blank space), a side panel for details, 90% of the view only for wizards, tables and builders — and blur
 * the page behind every one of them (the dim + blur is the MUI Backdrop override in WorkspaceTheme).
 * Both wrap MUI Dialog, so focus trap, Escape, scroll lock, aria-modal and labelled titles come for free, and
 * existing DialogTitle / DialogContent / DialogActions children keep working (header and footer stay put, body scrolls).
 *
 * - AppModal size="sm" | "md" (default) | "lg": a card as tall as its content, up to 90% of the view;
 *   size="form": fixed lg width × form height, so every kit form opens at the same size (dialog-kit KitDialog);
 *   size="xl": fixed 90% × 90% for wizards, tables and builders. Phones: bottom sheet (form, xl: full screen).
 * - AppDrawer: details, timelines and decisions next to the list they came from — right slide-over, full height.
 * Destructive confirmations may keep a compact centred MUI Dialog (maxWidth="xs").
 */
export type AppOverlayProps = Omit<DialogProps, "maxWidth" | "fullWidth" | "fullScreen" | "TransitionComponent" | "scroll">;
export type AppModalSize = "sm" | "md" | "lg" | "form" | "xl";
export type AppModalProps = AppOverlayProps & { size?: AppModalSize };

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

const SIZE_CLASS: Record<AppModalSize, string | undefined> = {
  sm: styles.sizeSm,
  md: undefined,
  lg: styles.sizeLg,
  form: styles.sizeForm,
  xl: styles.sizeXl,
};

function paperClass(props: AppOverlayProps, ...base: Array<string | undefined>): string {
  const paper = props.slotProps?.paper;
  const extra = paper && typeof paper === "object" && "className" in paper && typeof paper.className === "string" ? paper.className : "";
  const legacy = props.PaperProps?.className ?? "";
  return [...base, extra, legacy].filter(Boolean).join(" ");
}

export function AppModal({ size = "md", ...props }: AppModalProps) {
  const { slotProps, PaperProps, ...rest } = props;
  const reduced = useMediaQuery(REDUCED_MOTION);
  const paper = slotProps?.paper && typeof slotProps.paper === "object" ? slotProps.paper : {};
  return (
    <Dialog
      {...rest}
      maxWidth={false}
      scroll="paper"
      transitionDuration={reduced ? 0 : rest.transitionDuration}
      slotProps={{ ...slotProps, container: { className: styles.modalContainer }, paper: { ...PaperProps, ...paper, className: paperClass(props, styles.modalPaper, SIZE_CLASS[size]) } }}
    />
  );
}

const SlideLeft = forwardRef(function SlideLeft(props: TransitionProps & { children: ReactElement }, ref: Ref<unknown>) {
  return <Slide direction="left" ref={ref} {...props} />;
});

export function AppDrawer(props: AppOverlayProps) {
  const { slotProps, PaperProps, ...rest } = props;
  const reduced = useMediaQuery(REDUCED_MOTION);
  const paper = slotProps?.paper && typeof slotProps.paper === "object" ? slotProps.paper : {};
  return (
    <Dialog
      {...rest}
      maxWidth={false}
      scroll="paper"
      transitionDuration={reduced ? 0 : rest.transitionDuration}
      slots={{ transition: SlideLeft, ...rest.slots }}
      slotProps={{ ...slotProps, container: { className: styles.drawerContainer }, paper: { ...PaperProps, ...paper, className: paperClass(props, styles.drawerPaper) } }}
    />
  );
}

/** A large content-sized card, for callers that choose between a card and a side panel (`wide ? AppLargeModal : AppDrawer`). */
export function AppLargeModal(props: AppOverlayProps) {
  return <AppModal size="lg" {...props} />;
}
