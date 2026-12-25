"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Activity, BookOpen, FlaskConical, GraduationCap, Moon, Sun } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { cn } from "./ui";
import { api } from "@/lib/api";

const LINKS = [
  { href: "/", label: "Notebooks", icon: BookOpen, match: (p: string) => p === "/" || p.startsWith("/notebooks") },
  { href: "/lab", label: "Learning Lab", icon: GraduationCap, match: (p: string) => p.startsWith("/lab") },
  { href: "/evals", label: "Evals", icon: FlaskConical, match: (p: string) => p.startsWith("/evals") },
  { href: "/monitoring", label: "Monitoring", icon: Activity, match: (p: string) => p.startsWith("/monitoring") },
];

// The theme lives on <html class="dark"> (set before hydration by the layout script); components
// subscribe to it instead of copying it into state.
const themeListeners = new Set<() => void>();
const subscribeTheme = (cb: () => void) => { themeListeners.add(cb); return () => { themeListeners.delete(cb); }; };
const isDark = () => document.documentElement.classList.contains("dark");

export function TopNav() {
  const path = usePathname();
  const dark = useSyncExternalStore(subscribeTheme, isDark, () => false);
  const [health, setHealth] = useState<"ok" | "degraded" | "down" | "unknown">("unknown");

  useEffect(() => {
    let alive = true;
    const check = () => api.health()
      .then((h) => alive && setHealth(h.ok ? "ok" : "degraded"))
      .catch(() => alive && setHealth("down"));
    check();
    const t = setInterval(check, 30000);
    return () => { alive = false; clearInterval(t); };
  }, []);

  const toggle = () => {
    const next = !dark;
    document.documentElement.classList.toggle("dark", next);
    localStorage.setItem("gw-theme", next ? "dark" : "light");
    themeListeners.forEach((notify) => notify());
  };

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-surface/80 backdrop-blur-md">
      <div className="flex h-13 items-center gap-6 px-4 py-2">
        <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
          <span className="grid size-7 place-items-center rounded-lg bg-gradient-to-br from-accent to-model text-[13px] font-bold text-white shadow-sm">G</span>
          <span>Groundwork</span>
        </Link>
        <nav className="flex items-center gap-1">
          {LINKS.map(({ href, label, icon: Icon, match }) => (
            <Link key={href} href={href}
              className={cn("flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition-colors",
                match(path) ? "bg-surface-2 text-ink" : "text-muted hover:text-ink hover:bg-surface-2")}>
              <Icon className="size-4" />{label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <Link href="/monitoring" title={`Backend: ${health}`}
            className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] text-muted hover:bg-surface-2">
            <span className={cn("size-2 rounded-full", health === "ok" ? "bg-ok" : health === "degraded" ? "bg-warn" : health === "down" ? "bg-danger" : "bg-faint")} />
            {health === "ok" ? "All systems local" : health === "degraded" ? "Degraded" : health === "down" ? "Backend offline" : "Checking…"}
          </Link>
          <button onClick={toggle} aria-label="Toggle theme"
            className="grid size-8 cursor-pointer place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-ink">
            {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </button>
        </div>
      </div>
    </header>
  );
}
