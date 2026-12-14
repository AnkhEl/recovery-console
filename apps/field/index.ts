import { registerRootComponent } from "expo";
// Defines the background location task: it must load before any screen.
import "./src/sharing";
import App from "./src/App";

registerRootComponent(App);
