import Link from "next/link";
import { getT } from "@/lib/i18n/server";
import { localePath, makeT, type Locale, type T } from "@/lib/i18n";
import { LanguageSwitch } from "./language-switch";
import { UpdateBanner, VersionTag } from "./update-banner";
import { BrandMark } from "./brand-mark";
import { FeedbackLink } from "./voc/feedback-link";

export { AppMain } from "./app-main";

export function SiteHeaderView({
  signedIn = false,
  locale = "en",
  t = makeT(locale),
}: {
  signedIn?: boolean;
  locale?: Locale;
  t?: T;
} = {}) {
  const href = (p: string) => localePath(locale, p);
  return (
    <header className="safe-top shrink-0 border-b border-line bg-bg px-4">
      <UpdateBanner />
      {/* 44px targets with 4px padding: the bar is no taller than before (was 36px + 12px padding). */}
      <div className="flex items-center justify-between gap-3 py-1 landscape:py-0">
        <Link href={href("/")} className="inline-flex min-h-[44px] min-w-[44px] items-center gap-2 text-[17px] font-bold tracking-tight">
          <BrandMark />
          <span>{t("app.name")}</span>
        </Link>
        <div className="flex items-center gap-2">
          {!signedIn && (
            <Link
              href={href("/sign-in")}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-led px-4 text-[15px] font-semibold text-[#0f1316] active:scale-95"
            >
              {t("nav.signIn")}
            </Link>
          )}
          <LanguageSwitch />
        </div>
      </div>
    </header>
  );
}

export async function SiteHeader({ signedIn = false }: { signedIn?: boolean } = {}) {
  const { locale, t } = await getT();
  return <SiteHeaderView signedIn={signedIn} locale={locale} t={t} />;
}

const FOOTER_LINK_CLASS =
  "inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-line px-3.5 text-[13px] text-muted transition-colors hover:border-muted hover:text-ink";

export function SiteFooterView({ locale = "en", t = makeT(locale) }: { locale?: Locale; t?: T } = {}) {
  const href = (p: string) => localePath(locale, p);
  return (
    <footer className="site-footer safe-bottom border-t border-line py-6 text-[13px] text-muted">
      <div className="flex flex-wrap gap-2">
        <Link href={href("/about")} className={FOOTER_LINK_CLASS}>
          {t("nav.about")}
        </Link>
        <Link href={href("/accuracy")} className={FOOTER_LINK_CLASS}>
          {t("nav.accuracy")}
        </Link>
        <Link href={href("/media-kit")} className={FOOTER_LINK_CLASS}>
          {t("nav.mediaKit")}
        </Link>
        <Link href={href("/privacy")} className={FOOTER_LINK_CLASS}>
          {t("nav.privacy")}
        </Link>
        <Link href={href("/terms")} className={FOOTER_LINK_CLASS}>
          {t("nav.terms")}
        </Link>
        <Link href={href("/sign-in")} className={FOOTER_LINK_CLASS}>
          {t("nav.signIn")}
        </Link>
        <FeedbackLink className={FOOTER_LINK_CLASS} />
      </div>
      <VersionTag className="mt-3 block" />
    </footer>
  );
}

export async function SiteFooter() {
  const { locale, t } = await getT();
  return <SiteFooterView locale={locale} t={t} />;
}
