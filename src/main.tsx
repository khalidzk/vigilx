import { render } from "@solidjs/web";
import App from "./App";
import "./styles/generated/tokens.css";
import "./styles/base.css";

async function bootstrap() {
  if (import.meta.env.VITE_WDIO_E2E === "1") {
    await import("@wdio/tauri-plugin");
  }

  const root = document.getElementById("root");
  if (root) {
    render(() => <App />, root);
  }
}

void bootstrap();
