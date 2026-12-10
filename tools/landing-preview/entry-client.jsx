/* eslint-disable */
import { hydrateRoot } from "react-dom/client";
import Home from "@/app/page";
hydrateRoot(document.getElementById("root"), <Home />, { onRecoverableError: (e) => { console.error("HYDRATION: " + e.message); } });
