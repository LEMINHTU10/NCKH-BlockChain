import forms from "@tailwindcss/forms";
import containerQueries from "@tailwindcss/container-queries";

export default {
  content: ["./index.html", "./src/**/*.{js,jsx,ts,tsx}"],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        primary: "#004085",
        "primary-dark": "#003366",
        "primary-light": "#0b5ed7",
        "primary-soft": "#eaf2fd",
        secondary: "#0284c7",
        surface: "#ffffff",
        background: "#f8fafc",
        "surface-subtle": "#f1f5f9",
        "border-ui": "#e2e8f0",
        "text-main": "#0f172a",
        "text-sub": "#475569",
        "text-muted": "#64748b",
        "status-active": "#16a34a",
        "status-active-bg": "#dcfce7",
        "status-revoked": "#dc2626",
        "status-revoked-bg": "#fee2e2",
      },
      borderRadius: {
        DEFAULT: "0.25rem",
        lg: "0.375rem",
        xl: "0.5rem",
        "2xl": "0.75rem",
      },
      fontFamily: {
        sans: ["Be Vietnam Pro", "sans-serif"],
        mono: ["JetBrains Mono", "monospace"],
      },
    },
  },
  plugins: [forms, containerQueries],
};
