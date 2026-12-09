'use client';

/**
 * Log in form: work email + password with show/hide, client validation on submit (fields marked aria-invalid and
 * described by their error), a submit button with a loading state, and an aria-live error region. Every failure is
 * shown as a localized message that tells the user what to do; HTTP status numbers are never shown.
 *
 * `onBusyChange` drives the Nucleus scene: true on submit; it stays true after success while the workspace loads
 * (the scene hands its phase to the workspace loading state), and turns false on failure so the scene eases back.
 */
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Eye, EyeOff, LoaderCircle } from 'lucide-react';
import authCatalog from '@/i18n/catalogs/auth';
import type { MessageKey } from '@/i18n/catalog';
import type { AuthMessages } from '@/i18n/catalogs/auth/en';
import { DEFAULT_LOCALE } from '@/i18n/locales';
import { useTranslations } from '@/i18n/use-translations';
import { logIn } from './log-in-request';
import { setFetchCacheScope } from '@/lib/http/coalesce-fetch';
import { prefetchAfterSignIn } from '@/lib/http/prefetch';
import { ProblemAlert, alertOf, type AlertMessage } from './problem-alert';
import { FilledField } from '@/components/Common/FilledField';
import styles from './log-in.module.css';

type AuthKey = MessageKey<AuthMessages>;

/** Pragmatic address check (one @, a dot in the domain, no spaces); the API is the authority. */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Where a successful log in lands. */
const AFTER_LOG_IN_PATH = '/workspace';

/**
 * Where to go after signing in: a same-origin `callbackUrl`, the platform console for a platform
 * administrator who belongs to no organisation, otherwise the workspace.
 */
function destinationAfterLogIn(): string {
  const callback = new URLSearchParams(window.location.search).get('callbackUrl');
  if (callback && callback.startsWith('/') && !callback.startsWith('//') && !callback.startsWith('/\\')) return callback;
  try {
    const user = JSON.parse(localStorage.getItem('nucleus_user') || 'null') as { platformAdmin?: boolean; tenantId?: string | null } | null;
    if (user?.platformAdmin && !user.tenantId) return '/platform';
  } catch {
    // Cached profile unreadable: fall through to the workspace.
  }
  return AFTER_LOG_IN_PATH;
}

/** Server problem codes (src/app/api/auth/login/route.ts) → the form-level message shown for them. */
const FORM_ERROR_BY_CODE: Readonly<Record<string, AuthKey>> = {
  ACCOUNT_INACTIVE: 'errors.accountInactive',
  NO_ORGANISATION: 'errors.noOrganisation',
  SIGNIN_DISABLED: 'errors.signInDisabled',
  SERVICE_UNAVAILABLE: 'errors.serviceUnavailable',
  CROSS_ORIGIN: 'errors.unexpected',
  INVALID_REQUEST: 'errors.unexpected',
};

/**
 * Starts the workspace's first reads while the next page loads: scoped to the user who just signed in (saved by
 * password-login), so the answers land in that user's device cache and the workspace renders from it.
 */
function warmWorkspace(): void {
  try {
    const user = JSON.parse(localStorage.getItem('nucleus_user') || 'null') as { id?: string; tenantId?: string | null } | null;
    if (!user?.id || !user.tenantId) return;
    setFetchCacheScope(`${user.tenantId}:${user.id}`);
    prefetchAfterSignIn();
  } catch {
    // Storage unavailable: the workspace simply loads its data when it mounts.
  }
}

interface FieldErrors {
  readonly email?: AuthKey;
  readonly password?: AuthKey;
}

function validate(email: string, password: string): FieldErrors {
  const trimmed = email.trim();
  return {
    ...(trimmed === '' ? { email: 'errors.emailRequired' } : EMAIL_PATTERN.test(trimmed) ? {} : { email: 'errors.emailInvalid' }),
    ...(password === '' ? { password: 'errors.passwordRequired' } : {}),
  };
}

export interface LogInFormProps {
  readonly onBusyChange: (busy: boolean) => void;
}

export function LogInForm({ onBusyChange }: LogInFormProps): ReactNode {
  const t = useTranslations(authCatalog);
  const router = useRouter();
  const emailId = useId();
  const passwordId = useId();
  const formErrorId = useId();
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<AlertMessage | null>(null);
  const [status, setStatus] = useState('');

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (submitting) return;
    const errors = validate(email, password);
    setFieldErrors(errors);
    setFormError(null);
    if (errors.email) {
      emailRef.current?.focus();
      return;
    }
    if (errors.password) {
      passwordRef.current?.focus();
      return;
    }
    setSubmitting(true);
    setStatus('');
    onBusyChange(true);
    const outcome = await logIn(email.trim(), password, document.documentElement.lang || DEFAULT_LOCALE);
    if (outcome.kind === 'success') {
      // Stay busy: the scene keeps revolving through the workspace loading state until the page has loaded.
      setStatus(t('status.signedIn'));
      warmWorkspace();
      router.push(destinationAfterLogIn());
      return;
    }
    setSubmitting(false);
    onBusyChange(false);
    // Wrong email or password (401) belongs under the password field, never as a raw HTTP code; the message does not
    // say which of the two was wrong. Rate limiting (429) gets its own wording.
    const status = outcome.kind === 'network-error' ? 0 : outcome.status;
    const code = outcome.kind === 'problem' ? outcome.problem.code : undefined;
    if (status === 401 && code === 'UNKNOWN_EMAIL') {
      setFieldErrors({ email: 'errors.unknownEmail' });
      emailRef.current?.focus();
      emailRef.current?.select();
      return;
    }
    if (status === 401 || status === 429) {
      setFieldErrors({ password: status === 429 ? 'errors.tooManyAttempts' : code === 'WRONG_PASSWORD' ? 'errors.wrongPassword' : 'errors.invalidCredentials' });
      passwordRef.current?.focus();
      passwordRef.current?.select();
      return;
    }
    // Every other refusal: a message that says what happened and what to do, never an HTTP status number.
    const message = code ? FORM_ERROR_BY_CODE[code] : undefined;
    if (message) {
      setFormError({ detail: t(message) });
    } else if (outcome.kind === 'network-error') {
      setFormError(alertOf(outcome, { network: t('errors.network'), unexpected: () => t('errors.unexpected') }));
    } else {
      setFormError({ detail: t(status === 503 ? 'errors.serviceUnavailable' : 'errors.unexpected') });
    }
    emailRef.current?.focus();
  }

  return (
    // method="post": if the form is submitted before hydration (slow device), the browser must never fall back to a
    // GET submit that would put the email and password into the URL, browser history and server logs.
    <form className={styles.form} method="post" noValidate onSubmit={(event) => {
        void onSubmit(event);
      }} aria-describedby={formError ? formErrorId : undefined}>
      <ProblemAlert id={formErrorId} message={formError} />
      <p className={styles.visuallyHidden} role="status" aria-live="polite">
        {status}
      </p>

      <FilledField
        ref={emailRef}
        id={emailId}
        label={t('email.label')}
        name="email"
        type="email"
        inputMode="email"
        autoComplete="username"
        spellCheck={false}
        required
        value={email}
        onChange={(event) => {
          setEmail(event.target.value);
        }}
        error={fieldErrors.email ? t(fieldErrors.email) : undefined}
      />

      <div className={styles.field}>
        <FilledField
          ref={passwordRef}
          id={passwordId}
          label={t('password.label')}
          name="password"
          type={showPassword ? 'text' : 'password'}
          autoComplete="current-password"
          required
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
          }}
          error={fieldErrors.password ? t(fieldErrors.password) : undefined}
          endAdornment={
            <button
              type="button"
              className={styles.reveal}
              onClick={() => {
                setShowPassword((value) => !value);
              }}
              aria-pressed={showPassword}
              aria-label={showPassword ? t('password.hide') : t('password.show')}
              aria-controls={passwordId}
            >
              {showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
            </button>
          }
        />
        {/* Below the field, so keyboard order is email → password → show/hide → forgot password → log in. */}
        <div className={styles.forgotRow}>
          <Link href="/login/forgot-password" prefetch={false} className={styles.link}>
            {t('forgot')}
          </Link>
        </div>
      </div>

      <button type="submit" className={styles.submit} aria-busy={submitting || undefined} disabled={submitting}>
        {submitting ? <LoaderCircle aria-hidden="true" className={styles.spinner} /> : null}
        <span>{submitting ? t('submitting') : t('submit')}</span>
      </button>
    </form>
  );
}
