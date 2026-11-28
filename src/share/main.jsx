import React from "react";
import { createRoot } from "react-dom/client";
import "../shared/styles.css";
import { SharedRoot } from "./shared-view.jsx";

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <SharedRoot />
  </React.StrictMode>
);
