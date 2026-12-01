import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { installStaticApi } from "./static/staticApi";
import "./styles.css";

// Static-site builds (GitHub Pages) have no server: answer API calls from books.json.
if (import.meta.env.VITE_STATIC_SITE === "true") {
  installStaticApi();
}

// BASE_URL is "/" normally, or "/<repo>/" on a github.io project page.
const basename = import.meta.env.BASE_URL.replace(/\/$/, "") || "/";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <BrowserRouter basename={basename}>
      <App />
    </BrowserRouter>
  </React.StrictMode>
);
