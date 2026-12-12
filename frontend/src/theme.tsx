import { useEffect, useState } from "react";

type Theme = "light" | "dark";

const current = (): Theme =>
  document.documentElement.dataset.theme === "dark" ||
  (document.documentElement.dataset.theme === undefined &&
    window.matchMedia("(prefers-color-scheme: dark)").matches)
    ? "dark"
    : "light";

/** The theme is kept on the root element, so the intro and the dashboard share one setting. */
export function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(current);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  return [
    theme,
    () => {
      setTheme(theme === "dark" ? "light" : "dark");
    },
  ];
}

export function ThemeButton({
  theme,
  toggle,
}: {
  theme: Theme;
  toggle: () => void;
}) {
  const next = theme === "dark" ? "Light theme" : "Dark theme";
  return (
    <button
      type="button"
      className="btn quiet theme"
      aria-label={next}
      onClick={toggle}
    >
      <span aria-hidden="true">{theme === "dark" ? "☀" : "☾"}</span>
      <span className="theme-label">{next}</span>
    </button>
  );
}

export function Brand({ children }: { children?: React.ReactNode }) {
  return (
    <div className="brand">
      <span className="logo" aria-hidden="true" />
      <span>AgentSpend</span>
      {children}
    </div>
  );
}
