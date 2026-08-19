/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#172033",
        mist: "#f5f7fb",
        spruce: "#185b4f",
        peach: "#ff8c69",
      },
      boxShadow: {
        panel: "0 20px 45px -28px rgb(23 32 51 / 0.35)",
      },
    },
  },
  plugins: [],
};
