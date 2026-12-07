import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
// The model writes src/App.tsx (default export). If it is missing, vite
// reports: Could not resolve "./App" in src/hpt-entry.tsx.
import App from "./App";
import "./hpt-tailwind.css";

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
