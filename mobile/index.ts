import { registerRootComponent } from "expo";
// These define the background tasks, so they must load in headless launches too.
import "./src/alerts";
import "./src/update";
import App from "./src/App";

registerRootComponent(App);
