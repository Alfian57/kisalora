import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import sharp from "sharp";
import type { Locale } from "@/i18n/routing";
import {
  CANONICAL_PRODUCTION_ORIGIN,
  SEO_COPY,
  sanitizeOgText,
  type OgVariant,
} from "@/lib/seo";

export const OG_IMAGE_SIZE = { width: 1200, height: 630 } as const;
export const OG_IMAGE_CONTENT_TYPE = "image/png";

let emblemDataUriPromise: Promise<string> | undefined;

function getEmblemDataUri(): Promise<string> {
  emblemDataUriPromise ??= (async () => {
    const emblemPath = join(
      process.cwd(),
      "public",
      "brand",
      "kisalora-emblem-transparent.png",
    );
    const raw = await readFile(emblemPath);
    const resized = await sharp(raw)
      .resize(96, 96, { fit: "contain", background: { r: 16, g: 37, b: 31, alpha: 0 } })
      .png({ compressionLevel: 9 })
      .toBuffer();
    return `data:image/png;base64,${resized.toString("base64")}`;
  })();
  return emblemDataUriPromise;
}

export async function renderKisaloraOgImage({
  locale = "en",
  variant = "home",
  title,
  subtitle,
  headers,
}: {
  locale?: Locale;
  variant?: OgVariant;
  title?: string | null;
  subtitle?: string | null;
  headers?: Record<string, string>;
}): Promise<ImageResponse> {
  const copy = SEO_COPY[locale];
  const resolvedTitle = sanitizeOgText(title, 96, copy.ogDefaultTitle);
  const resolvedSubtitle = sanitizeOgText(subtitle, 168, copy.ogDefaultSubtitle);
  const kicker = copy.ogVariantLabels[variant];
  const emblemSrc = await getEmblemDataUri();
  const titleSize = resolvedTitle.length > 56 ? 48 : resolvedTitle.length > 36 ? 56 : 64;
  const hostLabel = new URL(CANONICAL_PRODUCTION_ORIGIN).host;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "56px 68px",
          background:
            "linear-gradient(135deg, #0B1915 0%, #10251F 54%, #1A352C 100%)",
          color: "#F1EDE0",
          position: "relative",
        }}
      >
        <div
          style={{
            position: "absolute",
            top: 24,
            right: 24,
            bottom: 24,
            left: 24,
            border: "1px solid rgba(214, 181, 110, 0.28)",
            borderRadius: 16,
            display: "flex",
          }}
        />

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            width: "100%",
          }}
        >
          <div style={{ display: "flex", alignItems: "center" }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              alt=""
              height={72}
              src={emblemSrc}
              style={{ width: 72, height: 72, marginRight: 20 }}
              width={72}
            />
            <div style={{ display: "flex", flexDirection: "column" }}>
              <span
                style={{
                  fontSize: 34,
                  fontWeight: 700,
                  letterSpacing: "-0.02em",
                  color: "#F1EDE0",
                  lineHeight: 1.05,
                }}
              >
                Kisalora
              </span>
              <span
                style={{
                  fontSize: 16,
                  color: "#D6B56E",
                  letterSpacing: "0.14em",
                  textTransform: "uppercase",
                  marginTop: 6,
                }}
              >
                {kicker}
              </span>
            </div>
          </div>

          <span
            style={{
              fontSize: 16,
              color: "#8BAA91",
              letterSpacing: "0.12em",
              textTransform: "uppercase",
            }}
          >
            {locale.toUpperCase()}
          </span>
        </div>

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            maxWidth: 980,
          }}
        >
          <div
            style={{
              fontSize: titleSize,
              fontWeight: 700,
              color: "#F1EDE0",
              lineHeight: 1.12,
              letterSpacing: "-0.025em",
            }}
          >
            {resolvedTitle}
          </div>
          <div
            style={{
              fontSize: 24,
              color: "#C8D0C8",
              lineHeight: 1.45,
              marginTop: 22,
              maxWidth: 920,
            }}
          >
            {resolvedSubtitle}
          </div>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            width: "100%",
            borderTop: "1px solid rgba(214, 181, 110, 0.24)",
            paddingTop: 22,
          }}
        >
          <span
            style={{
              fontSize: 19,
              color: "#D6B56E",
              fontWeight: 600,
            }}
          >
            {copy.ogBrandTagline}
          </span>
          <span
            style={{
              fontSize: 19,
              color: "#B9C5BC",
              letterSpacing: "0.02em",
            }}
          >
            {hostLabel}
          </span>
        </div>
      </div>
    ),
    {
      ...OG_IMAGE_SIZE,
      headers,
    },
  );
}
