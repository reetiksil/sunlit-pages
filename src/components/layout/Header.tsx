"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Search, Menu, X, Shield, LogOut, BookPlus, BookOpen, Bell, Megaphone, User as UserIcon } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { siteConfig } from "@/config/site";
import { ThemeToggle } from "./ThemeToggle";
import { getUserNotifications, searchBooks } from "@/services/api";
import { Book } from "@/types";
import { useAuthStore } from "@/stores/useAuthStore";
import { RequestBookModal } from "@/components/book/RequestBookModal";

const PRIMARY_NAV_LINKS = [
  { href: "/", label: "Home" },
  { href: "/browse", label: "Catalog" },
  { href: "/bookshelf", label: "Bookshelf" },
];

function SunGlyph() {
  return (
    <svg
      className="wordmark-sun h-7 w-7 text-primary shrink-0 inline-block"
      width={28}
      height={28}
      style={{
        width: "28px",
        height: "28px",
        maxWidth: "28px",
        maxHeight: "28px",
        minWidth: "28px",
        minHeight: "28px",
        display: "inline-block",
        flexShrink: 0,
      }}
      viewBox="0 0 32 32"
      aria-hidden="true"
    >
      <circle cx="16" cy="16" r="6.2" fill="currentColor" />
      {Array.from({ length: 8 }).map((_, i) => (
        <rect
          key={i}
          x="15"
          y="2.5"
          width="2"
          height="5"
          rx="1"
          fill="currentColor"
          transform={`rotate(${i * 45} 16 16)`}
          opacity={i % 2 ? 0.55 : 1}
        />
      ))}
    </svg>
  );
}

export function Header() {
  const pathname = usePathname();
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const status = useAuthStore((s) => s.status);
  const logout = useAuthStore((s) => s.logout);

  const [scrolled, setScrolled] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Book[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [requestModalOpen, setRequestModalOpen] = useState(false);
  const searchRef = useRef<HTMLDivElement>(null);
  const desktopMenuRef = useRef<HTMLDivElement>(null);
  const mobileMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMounted(true);
    const onScroll = () => setScrolled(window.scrollY > 20);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => setMenuOpen(false), [pathname]);

  useEffect(() => {
    let cancelled = false;
    const t = setTimeout(async () => {
      if (query.trim().length < 2) {
        setResults([]);
        return;
      }
      try {
        const res = await searchBooks(query);
        if (!cancelled) setResults(res);
      } catch {
        if (!cancelled) setResults([]);
      }
    }, 220);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [query]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (searchRef.current && !searchRef.current.contains(target)) setSearchOpen(false);
      if (
        (!desktopMenuRef.current || !desktopMenuRef.current.contains(target)) &&
        (!mobileMenuRef.current || !mobileMenuRef.current.contains(target))
      ) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSearchOpen(false);
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const { data: notifSummary } = useQuery({
    queryKey: ["user-notifications"],
    enabled: mounted && Boolean(user) && !pathname.includes("/chapter/"),
    queryFn: () => getUserNotifications(0, 5),
    refetchInterval: 45_000,
  });
  const unreadNotifs = notifSummary?.unreadCount ?? 0;

  if (pathname.includes("/chapter/")) return null;

  const isAdmin = mounted && user?.role === "admin";
  const submitSearch = () => {
    if (!query.trim()) return;
    router.push(`/browse?q=${encodeURIComponent(query.trim())}`);
    setSearchOpen(false);
    setMenuOpen(false);
  };

  const signOut = async () => {
    await logout();
    setMenuOpen(false);
    router.push("/");
    router.refresh();
  };

  const renderSecondaryMenuItems = () => (
    <>
      <Link
        href="/announcements"
        onClick={() => setMenuOpen(false)}
        className="menu-item justify-between"
        aria-current={pathname === "/announcements" ? "page" : undefined}
      >
        <span className="inline-flex items-center gap-2">
          <Megaphone className="h-4 w-4 text-primary shrink-0" aria-hidden />
          <span>Announcements</span>
        </span>
      </Link>
      {isAdmin ? (
        <Link
          href="/admin?tab=announcements"
          onClick={() => setMenuOpen(false)}
          className="menu-item justify-between"
        >
          <span className="inline-flex items-center gap-2">
            <Shield className="h-4 w-4 text-primary shrink-0" aria-hidden />
            <span>Manage Announcements</span>
          </span>
        </Link>
      ) : (
        <>
          <Link
            href="/read-your-own"
            onClick={() => setMenuOpen(false)}
            className="menu-item justify-between"
            aria-current={pathname === "/read-your-own" ? "page" : undefined}
          >
            <span className="inline-flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-primary shrink-0" aria-hidden />
              <span>Read your own</span>
            </span>
          </Link>
          <button
            type="button"
            onClick={() => {
              setMenuOpen(false);
              setRequestModalOpen(true);
            }}
            className="menu-item w-full text-left justify-between"
          >
            <span className="inline-flex items-center gap-2">
              <BookPlus className="h-4 w-4 text-primary shrink-0" aria-hidden />
              <span>Request a Book</span>
            </span>
          </button>
        </>
      )}
    </>
  );

  return (
    <header
      className={`site-header sticky top-0 z-40 w-full transition-all duration-300 ${
        scrolled ? "border-b border-border/80 bg-bg/85 backdrop-blur-md" : "bg-transparent"
      }`}
    >
      <div className={`mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 transition-all duration-300 sm:px-6 lg:px-8 ${scrolled ? "h-16" : "h-20"}`}>
        <Link href="/" className="flex items-center gap-2 rounded-xl py-1 whitespace-nowrap shrink-0" aria-label={`${siteConfig.name} home`}>
          <SunGlyph />
          <span className="font-serif text-[1.35rem] leading-none tracking-tight whitespace-nowrap">
            <span className="italic font-medium">Sunlit</span> <span className="font-semibold">Pages</span>
          </span>
        </Link>

        <nav aria-label="Main" className="hidden items-center gap-3.5 xl:gap-5 lg:flex whitespace-nowrap shrink-0">
          {isAdmin ? (
            <>
              <Link href="/" className="nav-link" aria-current={pathname === "/" ? "page" : undefined}>Home</Link>
              <Link href="/browse" className="nav-link" aria-current={pathname === "/browse" ? "page" : undefined}>Catalog</Link>
              <Link
                href="/admin"
                className="nav-link inline-flex items-center gap-1.5 font-bold text-primary whitespace-nowrap"
                aria-current={pathname.startsWith("/admin") ? "page" : undefined}
              >
                <Shield className="h-3.5 w-3.5 shrink-0" aria-hidden /> Curator Console
              </Link>
            </>
          ) : (
            PRIMARY_NAV_LINKS.map((l) => (
              <Link key={l.href} href={l.href} className="nav-link" aria-current={pathname === l.href ? "page" : undefined}>
                {l.label}
              </Link>
            ))
          )}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <div ref={searchRef} className="relative hidden w-44 md:block xl:w-56">
            <label htmlFor="site-search" className="sr-only">Search books</label>
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted" aria-hidden />
            <input
              id="site-search"
              type="search"
              value={query}
              autoComplete="off"
              onFocus={() => setSearchOpen(true)}
              onChange={(e) => { setQuery(e.target.value); setSearchOpen(true); }}
              onKeyDown={(e) => {
                if (e.key === "Enter") submitSearch();
                if (e.key === "Escape") setSearchOpen(false);
              }}
              placeholder="Search title or author"
              className="input h-10 rounded-full pl-9 pr-4 text-xs"
            />
            {searchOpen && results.length > 0 && (
              <ul className="menu-in card absolute left-0 right-0 top-12 z-50 overflow-hidden p-1.5">
                {results.map((book) => (
                  <li key={book.id}>
                    <Link href={`/book/${book.slug}`} onClick={() => setSearchOpen(false)} className="menu-item flex-col items-start gap-0">
                      <span>{book.title}</span>
                      <span className="text-[11px] font-normal text-text-muted">{book.author}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <ThemeToggle />

          <div className="hidden items-center gap-2 md:flex">
            {!mounted || status === "loading" ? (
              <span className="h-10 w-24" aria-hidden />
            ) : user ? (
              <>
                <Link
                  href="/profile?tab=notifications"
                  className="relative icon-btn"
                  aria-label="Notifications"
                  title="Notifications"
                >
                  <Bell className="h-4 w-4" />
                  {unreadNotifs > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">
                      {unreadNotifs}
                    </span>
                  )}
                </Link>
                <Link
                  href="/profile"
                  className="inline-flex items-center gap-1.5 max-w-[9rem] truncate rounded-full px-2.5 py-1 text-xs font-semibold text-text-muted hover:bg-surface-soft hover:text-text transition-colors whitespace-nowrap shrink-0"
                  title={`Profile (${user.email})`}
                >
                  {user.avatarUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={user.avatarUrl}
                      alt={user.name}
                      className="h-5 w-5 rounded-full object-cover border border-border shrink-0"
                    />
                  ) : (
                    <UserIcon className="h-3.5 w-3.5 text-primary shrink-0" aria-hidden />
                  )}
                  <span className="truncate">{user.name.split(" ")[0]}</span>
                </Link>
                <button type="button" onClick={signOut} className="btn btn-ghost btn-sm whitespace-nowrap shrink-0">
                  <LogOut className="h-3.5 w-3.5" aria-hidden /> Sign out
                </button>
              </>
            ) : (
              <>
                <Link href="/login" className="nav-link">Sign in</Link>
                <Link href="/register" className="btn btn-primary btn-sm">Join</Link>
              </>
            )}
          </div>

          <div ref={desktopMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((o) => !o)}
              aria-expanded={menuOpen}
              aria-controls="desktop-more-menu"
              aria-label={menuOpen ? "Close menu" : "Open menu"}
              title="More options"
              className="icon-btn"
            >
              {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>

            {menuOpen && (
              <div
                id="desktop-more-menu"
                className="menu-in-right card absolute right-0 top-12 z-50 hidden w-64 overflow-hidden p-2 shadow-2xl lg:block"
              >
                <p className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest text-text-muted">
                  Explore &amp; Tools
                </p>
                <div className="flex flex-col gap-0.5">{renderSecondaryMenuItems()}</div>
              </div>
            )}
          </div>
        </div>
      </div>

      {menuOpen && (
        <div
          ref={mobileMenuRef}
          id="mobile-menu"
          className="menu-in border-t border-border bg-bg/95 backdrop-blur-md lg:hidden"
        >
          <nav aria-label="Mobile" className="mx-auto flex max-w-7xl flex-col gap-1 px-4 py-4">
            <div className="relative mb-2 md:hidden">
              <label htmlFor="m-search" className="sr-only">Search books</label>
              <input id="m-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && submitSearch()} placeholder="Search title or author" className="input rounded-full" />
            </div>
            {isAdmin ? (
              <>
                <Link href="/" onClick={() => setMenuOpen(false)} className="menu-item" aria-current={pathname === "/" ? "page" : undefined}>Home</Link>
                <Link href="/browse" onClick={() => setMenuOpen(false)} className="menu-item" aria-current={pathname === "/browse" ? "page" : undefined}>Catalog</Link>
                <Link href="/admin" onClick={() => setMenuOpen(false)} className="menu-item font-bold text-primary justify-between" aria-current={pathname.startsWith("/admin") ? "page" : undefined}>
                  <span>Curator Console</span>
                  <Shield className="h-4 w-4" aria-hidden />
                </Link>
              </>
            ) : (
              PRIMARY_NAV_LINKS.map((l) => (
                <Link key={l.href} href={l.href} onClick={() => setMenuOpen(false)} className="menu-item" aria-current={pathname === l.href ? "page" : undefined}>{l.label}</Link>
              ))
            )}
            <div className="my-1 border-t border-border/60 pt-1">
              {renderSecondaryMenuItems()}
            </div>
            <div className="mt-2 flex flex-col gap-2.5 border-t border-border pt-3 md:hidden">
              {user ? (
                <>
                  <div className="grid grid-cols-2 gap-2.5">
                    <Link href="/profile" onClick={() => setMenuOpen(false)} className="btn btn-ghost w-full text-xs">
                      <UserIcon className="h-3.5 w-3.5" aria-hidden /> Profile
                    </Link>
                    <Link href="/profile?tab=notifications" onClick={() => setMenuOpen(false)} className="btn btn-ghost w-full text-xs">
                      <Bell className="h-3.5 w-3.5" aria-hidden /> Alerts {unreadNotifs > 0 ? `(${unreadNotifs})` : ""}
                    </Link>
                  </div>
                  <button type="button" onClick={signOut} className="btn btn-ghost w-full">
                    <LogOut className="h-4 w-4" aria-hidden /> Sign out ({user.name.split(" ")[0]})
                  </button>
                </>
              ) : (
                <div className="grid grid-cols-2 gap-2.5">
                  <Link href="/login" onClick={() => setMenuOpen(false)} className="btn btn-ghost w-full">
                    Sign in
                  </Link>
                  <Link href="/register" onClick={() => setMenuOpen(false)} className="btn btn-primary w-full">
                    Join
                  </Link>
                </div>
              )}
            </div>
          </nav>
        </div>
      )}
      <RequestBookModal isOpen={requestModalOpen} onClose={() => setRequestModalOpen(false)} />
    </header>
  );
}
