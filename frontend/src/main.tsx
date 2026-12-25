import { createRoot } from "react-dom/client";
// app.css is the original site's compiled stylesheet. Our Tailwind bundle (tw.css) is imported
// AFTER it so our utilities (e.g. md:flex) win over app.css's older utility layer (.hidden etc.).
import "./styles/app.css";
import "./styles/tw.css";
import "katex/dist/katex.min.css";
import "./styles/custom.css";
import { App } from "./App";
import { initInstall } from "./lib/install";

initInstall();

createRoot(document.getElementById("root")!).render(<App />);
