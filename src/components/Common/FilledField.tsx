'use client';

/**
 * Filled field with a floating label — the one field design used across the app.
 *
 * - The label rests inside the field when empty and floats (transform scale, 16px → 12.5px) on focus, value or autofill.
 *   Works without JS: the control gets `placeholder=" "` and CSS reads `:placeholder-shown` / `:has()`.
 * - select, date, datetime-local, time, month, week and file always float the label (their UI shows a value format).
 * - Helper or error text renders below; both are linked through `aria-describedby`. Required adds `*` and `aria-required`.
 * - `compact` gives the 48px variant for dense tables and filters (default 56px).
 *
 * - `type="tel"` shows the number's country (flag and calling code) at the end of the field once it is recognisable.
 *
 * `FilledFieldFrame` is the same frame with a render prop, for custom controls that only need the aria props and class.
 */
import { useId, type InputHTMLAttributes, type Ref, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import PhoneFlag from './PhoneFlag';
import styles from './FilledField.module.css';

const ALWAYS_FLOATED = new Set(['date', 'datetime-local', 'time', 'month', 'week', 'file', 'color', 'range']);

export type FilledControlProps = {
  id: string;
  className: string;
  placeholder: string;
  'aria-invalid': true | undefined;
  'aria-describedby': string | undefined;
  'aria-required': true | undefined;
  required: boolean | undefined;
};

type FrameProps = {
  label: ReactNode;
  id?: string;
  error?: ReactNode;
  hint?: ReactNode;
  required?: boolean;
  compact?: boolean;
  /** Force the floated label (select, date, fixed-format or masked values). */
  floated?: boolean;
  className?: string;
  /** Trailing control inside the field (e.g. a show/hide button). */
  endAdornment?: ReactNode;
  /** Extra ids appended to aria-describedby (e.g. a link row below the field). */
  describedBy?: string;
  children: (control: FilledControlProps) => ReactNode;
};

const cx = (...parts: Array<string | false | undefined>) => parts.filter(Boolean).join(' ');

export function FilledFieldFrame({ label, id, error, hint, required, compact, floated, className, endAdornment, describedBy, children }: FrameProps) {
  const generated = useId();
  const controlId = id ?? `ff-${generated}`;
  const errorId = `${controlId}-error`;
  const hintId = `${controlId}-hint`;
  const hasError = error !== undefined && error !== null && error !== false && error !== '';
  const hasHint = !hasError && hint !== undefined && hint !== null && hint !== false && hint !== '';
  const describedByIds = [hasError ? errorId : undefined, hasHint ? hintId : undefined, describedBy].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cx(styles.root, compact && styles.compact, floated && styles.floated, className)}>
      <div className={styles.box}>
        <label htmlFor={controlId} className={styles.label}>
          {label}
          {required ? <span className={styles.req} aria-hidden="true">*</span> : null}
        </label>
        {children({
          id: controlId,
          className: styles.control,
          placeholder: ' ',
          'aria-invalid': hasError ? true : undefined,
          'aria-describedby': describedByIds,
          'aria-required': required ? true : undefined,
          required: required || undefined,
        })}
        {endAdornment ? <span className={styles.adornment}>{endAdornment}</span> : null}
      </div>
      {hasError ? <p id={errorId} className={styles.error} role="alert">{error}</p> : null}
      {hasHint ? <p id={hintId} className={styles.helper}>{hint}</p> : null}
    </div>
  );
}

type Common = Omit<FrameProps, 'children' | 'floated'> & { floated?: boolean };
type InputVariant = Common & { as?: 'input'; ref?: Ref<HTMLInputElement> } & Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'className' | 'placeholder' | 'required'>;
type TextareaVariant = Common & { as: 'textarea'; ref?: Ref<HTMLTextAreaElement> } & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'id' | 'className' | 'placeholder' | 'required'>;
type SelectVariant = Common & { as: 'select'; ref?: Ref<HTMLSelectElement> } & Omit<SelectHTMLAttributes<HTMLSelectElement>, 'id' | 'className' | 'required'>;
export type FilledFieldProps = InputVariant | TextareaVariant | SelectVariant;

/** Text/email/number/password/date/… input, textarea (`as="textarea"`) or native select (`as="select"`). */
export function FilledField(props: FilledFieldProps) {
  const { label, id, error, hint, required, compact, floated, className, endAdornment, describedBy } = props;
  const frame = { label, id, error, hint, required, compact, className, endAdornment, describedBy };
  if (props.as === 'select') {
    const { as: _as, label: _l, id: _i, error: _e, hint: _h, required: _r, compact: _c, floated: _f, className: _cl, endAdornment: _a, describedBy: _d, ...rest } = props;
    return (
      <FilledFieldFrame {...frame} floated>
        {({ placeholder: _p, ...control }) => <select {...rest} {...control} />}
      </FilledFieldFrame>
    );
  }
  if (props.as === 'textarea') {
    const { as: _as, label: _l, id: _i, error: _e, hint: _h, required: _r, compact: _c, floated: _f, className: _cl, endAdornment: _a, describedBy: _d, ...rest } = props;
    return <FilledFieldFrame {...frame} floated={floated}>{(control) => <textarea {...rest} {...control} />}</FilledFieldFrame>;
  }
  const { as: _as, label: _l, id: _i, error: _e, hint: _h, required: _r, compact: _c, floated: _f, className: _cl, endAdornment: _a, describedBy: _d, ...rest } = props;
  const alwaysFloated = floated || ALWAYS_FLOATED.has(rest.type ?? 'text');
  // A phone field shows the country of the number typed (flag and calling code) unless the caller set its own adornment.
  const phoneFlag = rest.type === 'tel' && !endAdornment && typeof rest.value === 'string' ? <PhoneFlag value={rest.value} /> : undefined;
  return <FilledFieldFrame {...frame} endAdornment={endAdornment ?? phoneFlag} floated={alwaysFloated}>{(control) => <input {...rest} {...control} />}</FilledFieldFrame>;
}

export default FilledField;
