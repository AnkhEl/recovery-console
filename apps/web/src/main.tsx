import React from "react";
import { createRoot } from "react-dom/client";
import "cesium/Build/Cesium/Widgets/widgets.css";
import "./style.css";
import { App } from "./App";
import { LiveConsole } from "./live/LiveConsole";

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {/* /live: incidents from the server. Elsewhere: the training simulator. */}
    {window.location.pathname.startsWith("/live") ? <LiveConsole /> : <App />}
  </React.StrictMode>,
);
