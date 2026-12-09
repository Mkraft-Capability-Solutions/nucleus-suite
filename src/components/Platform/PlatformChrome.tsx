"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import AppearanceToggle from "@/components/AppearanceToggle";
import { NucleusLockup } from "@/features/theming/nucleus-lockup";
import LanguageSelector from "@/components/LanguageSelector";
import { useTranslation } from "@/context/I18nContext";
import styles from "./PlatformChrome.module.css";
import { platformCall, usePlatformT } from "./usePlatformT";

/** The four console pages, in menu order; labels come from the navigation / console locale files. */
const PAGES: ReadonlyArray<{ href: string; path: string; view?: string; ns: string; key: string }> = [
  { href: "/platform", path: "/platform", ns: "navigation", key: "allCompanies" },
  { href: "/platform?view=users", path: "/platform", view: "users", ns: "navigation", key: "companyUsers" },
  { href: "/platform/demo-data", path: "/platform/demo-data", ns: "components.Platform.DemoData", key: "page_title" },
  { href: "/platform/master-data", path: "/platform/master-data", ns: "components.Platform.MasterData", key: "page_title" },
];

/** Layout for the break-glass platform administrator, who has no application session: header, slim menu, breadcrumb. */
export default function PlatformChrome({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const { k } = usePlatformT();
  const pathname = (usePathname() ?? "").replace(/\/+$/, "") || "/";
  const label = (page: (typeof PAGES)[number]) => (page.ns === "navigation" ? t(`navigation.${page.key}`) : t(page.ns, page.key));
  const view = useSearchParams()?.get("view") ?? undefined;
  const current = PAGES.find((page) => page.path === pathname && page.view === view) ?? PAGES.find((page) => page.path === pathname && !page.view) ?? PAGES[0];

  async function signOut() {
    await platformCall("/api/v1/platform/break-glass/logout", { method: "POST", body: "{}" });
    window.location.replace("/platform/login");
  }

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <span className={styles.brand}><NucleusLockup size="sm" markOnly /><span className={styles.brandName}>{k("console_title")}</span></span>
        <span className={styles.spacer} />
        <div className={styles.tools}>
          <AppearanceToggle />
          <LanguageSelector />
          <button type="button" className={styles.signOut} onClick={() => void signOut()}>{k("sign_out")}</button>
        </div>
      </header>
      <div className={styles.body}>
        <nav className={styles.nav} aria-label={k("chrome_menu_aria")}>
          {PAGES.map((page) => (
            <Link key={page.href} href={page.href} className={styles.link} aria-current={page.href === current.href ? "page" : undefined}>{label(page)}</Link>
          ))}
        </nav>
        <div className={styles.content}>
          <nav className={styles.crumbs} aria-label={k("chrome_crumb_aria")}>
            <span>{k("console_title")}</span>
            <span className={styles.sep} aria-hidden="true">/</span>
            <span aria-current="page">{label(current)}</span>
          </nav>
          {children}
        </div>
      </div>
    </div>
  );
}
