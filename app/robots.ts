import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { buildRobotsConfig, getSiteOrigin } from "@/lib/seo";

export default async function robots(): Promise<MetadataRoute.Robots> {
  await connection();
  return buildRobotsConfig(getSiteOrigin(), process.env.KISALORA_ENV);
}
