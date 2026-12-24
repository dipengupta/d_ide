import { mount } from "svelte";
import "@xterm/xterm/css/xterm.css";
import "./app.css";
import "./theme.svelte";
import App from "./App.svelte";

export default mount(App, { target: document.getElementById("app")! });
