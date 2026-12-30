import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// built into ../../admin/ on the website (shubhkaprateek.com/admin); paths are relative so it works in any folder
export default defineConfig({ plugins: [react()], base: "./", build: { outDir: "../../admin", emptyOutDir: true } });
