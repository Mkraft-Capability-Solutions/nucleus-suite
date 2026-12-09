"use client";

import { Children, createContext, forwardRef, isValidElement, useContext, useId, type ButtonHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type InputHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { Menu } from "@base-ui/react/menu";
import { AlertCircle, CheckCircle2, Info, Inbox, RotateCw, X, type LucideIcon } from "lucide-react";
import theme from "../theme.module.css";
import ui from "./ui.module.css";
import own from './index.module.css';
import { FilledFieldFrame, type FilledControlProps } from "@/components/Common/FilledField";
import { useTranslation } from "@/context/I18nContext";

export { ui, theme };

export const cx = (...names: Array<string | false | null | undefined>) => names.filter(Boolean).join(" ");

/* ------------------------------------------------------------------ */
/* Scope root                                                          */
/* ------------------------------------------------------------------ */

/**
 * Root of a redesigned module: every token and style is scoped under it, so nothing reaches
 * modules that keep the classic look. `module` names the module (data-module) for tests and styles.
 */
export function Scope({ children, className, module }: { children: ReactNode; className?: string; module: string }) {
  return <div className={cx(theme.scope, theme.root, className)} data-module={module}>{children}</div>;
}

/* ------------------------------------------------------------------ */
/* Buttons                                                             */
/* ------------------------------------------------------------------ */

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "md" | "sm";
  icon?: LucideIcon;
  loading?: boolean;
  /** Action intent for the app-wide raised button look (globals.css): success = save/approve/submit, danger = delete/reject, warning = hold/override. */
  intent?: ButtonIntent;
};

export type ButtonIntent = "primary" | "success" | "danger" | "warning";

const VARIANT_INTENT: Partial<Record<NonNullable<ButtonProps["variant"]>, ButtonIntent>> = { primary: "primary", danger: "danger" };

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "secondary", size = "md", icon: Icon, loading = false, intent, className, children, disabled, type = "button", ...rest }, ref,
) {
  return (
    <button ref={ref} type={type} className={cx(ui.button, ui[variant], size === "sm" && ui.small, className)} disabled={disabled || loading} aria-busy={loading || undefined}
      data-intent={intent ?? VARIANT_INTENT[variant]} {...rest}>
      {loading ? <span className={ui.spinner} aria-hidden="true" /> : Icon ? <Icon aria-hidden="true" /> : null}
      {children}
    </button>
  );
});

/** Icon-only button: the label is required and shown as the accessible name and tooltip. */
export const IconButton = forwardRef<HTMLButtonElement, Omit<ButtonProps, "children"> & { label: string; icon: LucideIcon }>(function IconButton(
  { label, icon: Icon, variant = "ghost", size = "md", className, ...rest }, ref,
) {
  return (
    <button ref={ref} type="button" aria-label={label} title={label} className={cx(ui.button, ui[variant], ui.iconButton, size === "sm" && ui.small, className)} {...rest}>
      <Icon aria-hidden="true" />
    </button>
  );
});

/* ------------------------------------------------------------------ */
/* Text, badges, avatar                                                */
/* ------------------------------------------------------------------ */

export type Tone = "success" | "warning" | "danger" | "info" | "neutral" | "accent";

export function Badge({ tone = "neutral", children, dot = false }: { tone?: Tone; children: ReactNode; dot?: boolean }) {
  return <span className={cx(ui.badge, ui[`tone-${tone}`])}>{dot && <span className={ui.badgeDot} aria-hidden="true" />}{children}</span>;
}

export function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("") || "?";
}

export function Avatar({ name, size = 32 }: { name: string; size?: number }) {
  return <span className={`${ui.avatar} ${own.avatarSize}`} style={{ '--ic-1': `${size}px`, '--ic-2': `${Math.round(size * 0.38)}px` }} aria-hidden="true">{initials(name)}</span>;
}

export function PageHeader({ eyebrow, title, description, actions }: { eyebrow?: ReactNode; title: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return (
    <header className={ui.pageHeader}>
      <div className={ui.pageTitleBlock}>
        {eyebrow && <span className={ui.eyebrow}>{eyebrow}</span>}
        <h1 className={ui.pageTitle}>{title}</h1>
        {description && <p className={ui.pageDescription}>{description}</p>}
      </div>
      {actions && <div className={ui.actions}>{actions}</div>}
    </header>
  );
}

/**
 * `highlight`: the one most important item on the page (gradient border); use at most once per page.
 * `fill`: in a screen that fits the viewport, the panel takes the remaining height and its table
 * (or body) scrolls inside it.
 */
export function Panel({ title, subtitle, actions, children, flush = false, as: As = "section", id, highlight = false, fill = false }: {
  title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; flush?: boolean; as?: "section" | "div"; id?: string; highlight?: boolean; fill?: boolean;
}) {
  const headingId = useId();
  return (
    <As className={cx(ui.panel, highlight && ui.highlight, fill && ui.fill)} aria-labelledby={title ? headingId : undefined} id={id}>
      {(title || actions) && (
        <div className={ui.panelHeader}>
          <div>
            {title && <h2 id={headingId} className={ui.panelTitle}>{title}</h2>}
            {subtitle && <p className={ui.panelSubtitle}>{subtitle}</p>}
          </div>
          {actions && <div className={ui.actions}>{actions}</div>}
        </div>
      )}
      <div className={flush ? ui.panelBodyFlush : ui.panelBody}>{children}</div>
    </As>
  );
}

/* ------------------------------------------------------------------ */
/* States                                                              */
/* ------------------------------------------------------------------ */

export function EmptyState({ icon: Icon = Inbox, title, children, action }: { icon?: LucideIcon; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className={ui.empty}>
      <span className={ui.emptyIcon}><Icon size={18} aria-hidden="true" /></span>
      <p className={ui.emptyTitle}>{title}</p>
      {children && <p className={ui.emptyText}>{children}</p>}
      {action}
    </div>
  );
}

export function Alert({ tone = "info", children, action }: { tone?: "info" | "danger" | "warning" | "success"; children: ReactNode; action?: ReactNode }) {
  const Icon = tone === "danger" || tone === "warning" ? AlertCircle : tone === "success" ? CheckCircle2 : Info;
  return (
    <div className={cx(ui.alert, ui[`tone-${tone}`])} role={tone === "danger" ? "alert" : "status"}>
      <Icon aria-hidden="true" />
      <div className={own.dynFlexMinWidth} >{children}</div>
      {action}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { t } = useTranslation();
  return <Alert tone="danger" action={onRetry ? <Button size="sm" icon={RotateCw} onClick={onRetry}>{t("common.retry", "Retry")}</Button> : undefined}>{message}</Alert>;
}

export function SkeletonRows({ rows = 6, columns = 5 }: { rows?: number; columns?: number }) {
  const { t } = useTranslation();
  return (
    <div role="status" aria-label={t("common.loading", "Loading...")} className={own.dynPaddingDisplay} >
      {Array.from({ length: rows }, (_, row) => (
        <div key={row} className={own.dynDisplayGap} style={{ '--ic-1': `repeat(${columns}, 1fr)` }}>
          {Array.from({ length: columns }, (_, column) => <span key={column} className={`${ui.skeleton ?? ''} ${own.skeletonDynWidth}`} style={{ '--ic-2': `${60 + ((row + column) % 4) * 10}%` }} />)}
        </div>
      ))}
    </div>
  );
}

/**
 * The one state switch every data table goes through: skeleton while the first load runs, a localised problem with
 * retry when it failed, a localised empty state (what is empty + the next action) when there are no rows, and the
 * table itself otherwise. A table never renders bare and empty.
 */
export function TableState({ loading, error, onRetry, isEmpty, emptyTitle, emptyHint, emptyAction, columns = 5, rows = 5, children }: {
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  isEmpty: boolean;
  emptyTitle: string;
  emptyHint?: ReactNode;
  emptyAction?: ReactNode;
  columns?: number;
  rows?: number;
  children: ReactNode;
}) {
  if (error) return <ErrorState message={error} onRetry={onRetry} />;
  if (loading && isEmpty) return <SkeletonRows rows={rows} columns={columns} />;
  if (isEmpty) return <EmptyState title={emptyTitle} action={emptyAction}>{emptyHint}</EmptyState>;
  return <>{children}</>;
}

/* ------------------------------------------------------------------ */
/* Definition list                                                     */
/* ------------------------------------------------------------------ */

export function Details({ items }: { items: Array<{ label: string; value: ReactNode | null | undefined }> }) {
  return (
    <dl className={ui.dl}>
      {items.map((item) => {
        const empty = item.value === null || item.value === undefined || item.value === "";
        return (
          <div className={ui.dlItem} key={item.label}>
            <dt className={ui.dt}>{item.label}</dt>
            <dd className={cx(ui.dd, empty && ui.ddEmpty)}>{empty ? "Not recorded" : item.value}</dd>
          </div>
        );
      })}
    </dl>
  );
}

/* ------------------------------------------------------------------ */
/* Form fields                                                         */
/* ------------------------------------------------------------------ */

/**
 * Field and the Input/Select/Textarea controls render the shared filled floating-label design
 * (`@/components/Common/FilledField`), so redesigned modules and the rest of the app look the same.
 *
 * - Inside `<Field>`: the control picks up the frame's id-linked aria props and control class through context.
 *   The label rests inside an empty text input/textarea and floats otherwise (select, date, file, custom children).
 * - Standalone with `label`: the control renders its own filled frame (`hint`, `error`, `compact` apply).
 * - Standalone without `label` (search boxes, toolbar pickers labelled by `aria-label`): the plain control, unchanged.
 */
type FieldControl = Omit<FilledControlProps, "required">;
const FieldContext = createContext<FieldControl | null>(null);

/** Merges the frame's control props under the caller's props (caller wins, classes combine). */
function useFieldControl<P extends { className?: string; placeholder?: string }>(props: P, plainClass: string | undefined): P {
  const control = useContext(FieldContext);
  if (!control) return { ...props, className: cx(plainClass, props.className), placeholder: props.placeholder };
  const { className: controlClass, ...aria } = control;
  return { ...aria, ...props, className: cx(controlClass, props.className), placeholder: props.placeholder ?? aria.placeholder };
}

function isRestingControl(children: ReactNode): boolean {
  const only = Children.toArray(children);
  return only.length === 1 && isValidElement(only[0]) && (only[0].type === Input || only[0].type === Textarea);
}

export function Field({ id, label, required, hint, error, compact, className, children }: {
  id: string; label: ReactNode; required?: boolean; hint?: ReactNode; error?: string | null; compact?: boolean; className?: string; children: ReactNode;
}) {
  return (
    <FilledFieldFrame id={id} label={label} required={required} hint={hint} error={error ?? undefined} compact={compact} className={className} floated={!isRestingControl(children)}>
      {/* `required` stays visual + aria-required: native required would change submit behaviour of existing forms. */}
      {({ required: _required, ...control }) => <FieldContext.Provider value={control}>{children}</FieldContext.Provider>}
    </FilledFieldFrame>
  );
}

/** Props that let a standalone control render its own filled frame. */
type FrameOwn = { label?: ReactNode; hint?: ReactNode; error?: ReactNode; compact?: boolean; frameClassName?: string };

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & FrameOwn>(function Input(
  { label, hint, error, compact, frameClassName, ...props }, ref,
) {
  const inField = useContext(FieldContext);
  const merged = useFieldControl(props, ui.input);
  if (label !== undefined && !inField) {
    const { id, required, className, placeholder: _p, ...rest } = props;
    return (
      <FilledFieldFrame id={id} label={label} hint={hint} error={error} compact={compact} required={required} className={frameClassName}>
        {(control) => <input ref={ref} {...rest} {...control} className={cx(control.className, className)} />}
      </FilledFieldFrame>
    );
  }
  // A blank placeholder lets the floating label rest inside an empty field (CSS :placeholder-shown).
  return <input ref={ref} {...merged} placeholder={merged.placeholder ?? " "} />;
});

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement> & FrameOwn>(function Select(
  { label, hint, error, compact, frameClassName, ...props }, ref,
) {
  const inField = useContext(FieldContext);
  const merged = useFieldControl(props, ui.select);
  if (label !== undefined && !inField) {
    const { id, required, className, ...rest } = props;
    return (
      <FilledFieldFrame id={id} label={label} hint={hint} error={error} compact={compact} required={required} className={frameClassName} floated>
        {({ placeholder: _p, ...control }) => <select ref={ref} {...rest} {...control} className={cx(control.className, className)} />}
      </FilledFieldFrame>
    );
  }
  // A select has no placeholder: drop the frame's blank placeholder.
  const { placeholder: _p, ...attrs } = merged as typeof merged & { placeholder?: string };
  return <select ref={ref} {...attrs} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & FrameOwn>(function Textarea(
  { label, hint, error, compact, frameClassName, ...props }, ref,
) {
  const inField = useContext(FieldContext);
  const merged = useFieldControl(props, ui.textarea);
  if (label !== undefined && !inField) {
    const { id, required, className, placeholder: _p, ...rest } = props;
    return (
      <FilledFieldFrame id={id} label={label} hint={hint} error={error} compact={compact} required={required} className={frameClassName}>
        {(control) => <textarea ref={ref} {...rest} {...control} className={cx(control.className, className)} />}
      </FilledFieldFrame>
    );
  }
  return <textarea ref={ref} {...merged} placeholder={merged.placeholder ?? " "} />;
});

/* ------------------------------------------------------------------ */
/* Drawer, confirm dialog, menu                                        */
/* ------------------------------------------------------------------ */

export function Drawer({ open, onOpenChange, title, description, children, footer }: {
  open: boolean; onOpenChange: (open: boolean) => void; title: ReactNode; description?: ReactNode; children: ReactNode; footer?: ReactNode;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={(next) => onOpenChange(next)}>
      <Dialog.Portal>
        <Dialog.Backdrop className={cx(theme.scope, ui.backdrop)} />
        <Dialog.Popup className={cx(theme.scope, ui.drawer)}>
          <div className={ui.drawerHeader}>
            <div className={own.dynMinWidth} >
              <Dialog.Title className={ui.drawerTitle}>{title}</Dialog.Title>
              {description && <Dialog.Description className={ui.drawerDescription}>{description}</Dialog.Description>}
            </div>
            <Dialog.Close className={cx(ui.button, ui.ghost, ui.iconButton)} aria-label="Close"><X aria-hidden="true" /></Dialog.Close>
          </div>
          <div className={ui.drawerBody}>{children}</div>
          {footer && <div className={ui.drawerFooter}>{footer}</div>}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export { ConfirmDialog } from "./ConfirmDialog";

export type MenuAction = { label: string; icon?: LucideIcon; onSelect: () => void; disabled?: boolean; separatorBefore?: boolean };

/** A button that opens a list of actions (keyboard and screen-reader accessible). */
export function ActionMenu({ label, trigger, actions, align = "end" }: { label: string; trigger: ReactNode; actions: MenuAction[]; align?: "start" | "end" }) {
  return (
    <Menu.Root>
      <Menu.Trigger className={cx(ui.button, ui.ghost, ui.iconButton, ui.small)} aria-label={label} title={label} onClick={(event) => event.stopPropagation()}>
        {trigger}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className={cx(theme.scope, ui.menuPositioner)} align={align} sideOffset={4}>
          <Menu.Popup className={ui.menu}>
            {actions.map((action) => (
              <div key={action.label}>
                {action.separatorBefore && <div className={ui.menuSeparator} role="separator" />}
                <Menu.Item className={ui.menuItem} disabled={action.disabled} onClick={(event) => { event.stopPropagation(); action.onSelect(); }}>
                  {action.icon && <action.icon aria-hidden="true" />}
                  {action.label}
                </Menu.Item>
              </div>
            ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

/** A labelled menu button (e.g. "Export"). */
export function MenuButton({ label, icon: Icon, actions, variant = "secondary" }: { label: string; icon?: LucideIcon; actions: MenuAction[]; variant?: "secondary" | "primary" | "ghost" }) {
  return (
    <Menu.Root>
      <Menu.Trigger className={cx(ui.button, ui[variant])}>
        {Icon && <Icon aria-hidden="true" />}{label}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className={cx(theme.scope, ui.menuPositioner)} align="end" sideOffset={4}>
          <Menu.Popup className={ui.menu}>
            {actions.map((action) => (
              <Menu.Item key={action.label} className={ui.menuItem} disabled={action.disabled} onClick={action.onSelect}>
                {action.icon && <action.icon aria-hidden="true" />}{action.label}
              </Menu.Item>
            ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
