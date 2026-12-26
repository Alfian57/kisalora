import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Kisalora",
    short_name: "Kisalora",
    description:
      "Plan long-form videos and series in Kisalora. Generate AI clips scene by scene and reuse character and location references across episodes.",
    start_url: "/en",
    display: "standalone",
    theme_color: "#101214",
    background_color: "#101214",
    icons: [
      {
        src: "/brand/kisalora-studio-icon.png",
        sizes: "192x192",
        type: "image/png",
      },
      {
        src: "/brand/kisalora-icon-512.png",
        sizes: "512x512",
        type: "image/png",
      },
    ],
  };
}
