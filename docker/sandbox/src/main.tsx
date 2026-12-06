import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
// The model writes src/App.tsx (default export). If it is missing, vite
// reports: Could not resolve "./App" from "src/main.tsx".
import App from "./App";
import "./index.css";

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
