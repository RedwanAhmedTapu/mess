import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        primary: { DEFAULT: "#F85606", hover: "#E94B00", soft: "#FFF1EA" },
        background: "#F7F8FA",
        surface: "#FFFFFF",
        foreground: "#202124",
        muted: "#6B7280",
        success: "#16A34A",
        warning: "#F59E0B",
        danger: "#DC2626",
        border: "#E5E7EB",
      },
      fontFamily: {
        sans: ["Inter", "Hind Siliguri", "system-ui", "sans-serif"],
      },
      borderRadius: { xl: "0.9rem", "2xl": "1.2rem" },
      boxShadow: { card: "0 1px 3px rgba(16,24,40,.06), 0 1px 2px rgba(16,24,40,.04)" },
    },
  },
  plugins: [],
};

export default config;
