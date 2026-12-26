import { renderKisaloraOgImage } from "./og/card";

export const alt = "Kisalora — AI Video Generator for Long-Form Stories and Series";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function OpenGraphImage() {
  return renderKisaloraOgImage({ locale: "en", variant: "home" });
}
