import { createRoot } from "react-dom/client";
import "./styles/tw.css";
import "katex/dist/katex.min.css";
import "./styles/app.css";
import "./styles/custom.css";
import { App } from "./App";

createRoot(document.getElementById("root")!).render(<App />);
