import { registerRootComponent } from "expo";
import "./src/alerts"; // defines the background task; must run in headless launches too
import App from "./src/App";

registerRootComponent(App);
