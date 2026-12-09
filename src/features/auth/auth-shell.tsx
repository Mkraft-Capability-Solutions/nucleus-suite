/**
 * Split layout shared by the log in screen, the workspace loading state and the workspace page, so the Nucleus scene
 * keeps exactly the same geometry across the hand-off: a header (logo, theme icon) above the 12-column grid
 * (container 1536 px, margin max(40px, (100vw − 1536px) / 2)). The scene fills columns 1–6, the content columns
 * 8–12. Below 900 px the scene shrinks above the content. No hooks: usable from server and client components.
 */
import type { ReactNode } from 'react';
import Link from 'next/link';
import { BrandLogo } from '@/features/theming/brand-logo';
import { ThemeSwitcher } from '@/features/theming/theme-switcher';
import { NucleusScene, type NucleusSceneProps } from './nucleus-scene';
import styles from './auth-shell.module.css';

export interface AuthShellProps {
  /** Revolve the scene fast (request in flight, next page loading). */
  readonly busy: boolean;
  /** Labelled region for the content column. */
  readonly labelledBy?: string;
  readonly children: ReactNode;
  /** Hide the shell's own bar when the page already shows the public site header (log in). */
  readonly bare?: boolean;
  /** Module names for the scene's orbit nodes. */
  readonly sceneLabels?: NucleusSceneProps['labels'];
  /** Status cards around the scene (decorative): the first half above it, the rest below, so none covers it. */
  readonly sceneCards?: readonly ReactNode[];
  /** A complete scene for the left column (log in: the landing hero scene); replaces the built-in Nucleus scene. */
  readonly scene?: ReactNode;
}

export function AuthShell({ busy, labelledBy, children, bare = false, sceneLabels, sceneCards, scene }: AuthShellProps): ReactNode {
  // Inside the public chrome the page already has a <main>; avoid nesting landmarks.
  const Main = bare ? 'div' : 'main';
  return (
    <div className={bare ? `${styles.page} ${styles.pageBare}` : styles.page}>
      {bare ? null : (
        <header className={styles.bar}>
          <Link href="/" className={styles.home}>
            <BrandLogo />
          </Link>
          <ThemeSwitcher placement="header" />
        </header>
      )}
      <Main className={styles.main}>
        <div className={styles.scene}>
          {scene ?? (
          <div className={styles.stageWrap}>
            {sceneCards?.length ? <div className={styles.cards} aria-hidden="true">{sceneCards.slice(0, Math.ceil(sceneCards.length / 2))}</div> : null}
            <NucleusScene busy={busy} className={styles.stage} labels={sceneLabels} />
            {sceneCards?.length ? <div className={styles.cards} aria-hidden="true">{sceneCards.slice(Math.ceil(sceneCards.length / 2))}</div> : null}
          </div>
          )}
        </div>
        <section className={styles.content} aria-labelledby={labelledBy}>
          {children}
        </section>
      </Main>
    </div>
  );
}
