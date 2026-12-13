import type { MetadataRoute } from "next";
import {
  PWA_BACKGROUND_COLOR,
  PWA_DESCRIPTION,
  PWA_ICONS,
  PWA_NAME,
  PWA_SHORT_NAME,
  PWA_START_URL,
  PWA_THEME_COLOR,
} from "@/lib/pwa";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: PWA_NAME,
    short_name: PWA_SHORT_NAME,
    description: PWA_DESCRIPTION,
    start_url: PWA_START_URL,
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    lang: "en",
    categories: ["education", "productivity"],
    background_color: PWA_BACKGROUND_COLOR,
    theme_color: PWA_THEME_COLOR,
    icons: PWA_ICONS.map((icon) => ({ ...icon })),
    shortcuts: [
      {
        name: "Dashboard",
        short_name: "Dashboard",
        description: "Open your grading dashboard",
        url: "/dashboard",
      },
      {
        name: "Sample demo",
        short_name: "Demo",
        description: "See a sample graded script",
        url: "/demo",
      },
    ],
  };
}
