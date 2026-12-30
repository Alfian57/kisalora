import { z } from "zod";
import type { ProductCreateParams } from "dodopayments/resources/products/products";
import { dodoClient, validateDodoProduct } from "@/modules/billing/dodo-provider";
import { topUps } from "@/modules/billing/contracts";
import { plansCatalog } from "@/modules/plans/catalog";

const mode = z.enum(["test", "live"]).parse(process.argv[2]);
const apply = process.argv.includes("--apply");
const client = dodoClient(mode);
const me = await client.me.retrieve();
if (me.live_mode !== (mode === "live") || me.business_name !== "Kisalora") throw new Error("Unexpected Dodo account or mode.");
const brand = (await client.brands.list()).items.find((item) => item.name === "Kisalora" && !item.archived_at);
if (!brand) throw new Error("Kisalora brand not found.");
const brandId = brand.brand_id;
const receipt = "Access your Kisalora Studio at https://kisalora.studio/en/studio/billing after payment is verified. Support: support@kisalora.studio. Refund policy: https://kisalora.studio/en/refund-policy";
const receiptId = "Akses Studio Kisalora di https://kisalora.studio/id/studio/billing setelah pembayaran terverifikasi. Bantuan: support@kisalora.studio. Kebijakan refund: https://kisalora.studio/id/refund-policy";
const products: Array<{
  env: string;
  sku: string;
  kind: "subscription" | "topup";
  interval: "month" | "year";
  cents: number;
  input: ProductCreateParams;
  nameId: string;
  descriptionId: string;
}> = [];
const suffix = mode.toUpperCase();
const common = { brand_id: brandId, tax_category: "saas" as const, receipt_note: receipt };
const fixed = { currency: "USD" as const, tax_inclusive: false, purchasing_power_parity: false, discount_bps: 0 };
for (const plan of plansCatalog.filter((item) => item.code !== "explorer")) {
  const name = plan.code[0]!.toUpperCase() + plan.code.slice(1);
  const collabEn = plan.limits.collaborators > 0
    ? `${plan.limits.collaborators} collaborators per world`
    : "solo workspace";
  const collabId = plan.limits.collaborators > 0
    ? `${plan.limits.collaborators} kolaborator per dunia`
    : "ruang kerja solo";
  for (const interval of ["month", "year"] as const) {
    const cents = interval === "month" ? plan.priceCents : plan.annualPriceCents;
    if (!cents) throw new Error("Missing paid plan price.");
    const annual = interval === "year";
    const sku = `${plan.code}_${interval}`;
    const description = `Kisalora ${name}, creative storytelling SaaS billed ${annual ? "annually" : "monthly"}. Includes ${plan.limits.credits.toLocaleString("en-US")} AI credits granted monthly, ${plan.limits.universes} creative worlds, ${plan.limits.storageBytes / 1e9} GB storage, ${collabEn}, and watermark-free 1080p MP4 exports. AI generation is subject to approved models and content policies. Renews unless cancelled.`;
    const descriptionId = `Kisalora ${name}, SaaS produksi cerita kreatif dengan tagihan ${annual ? "tahunan" : "bulanan"}. ${plan.limits.credits.toLocaleString("id-ID")} kredit AI setiap bulan, ${plan.limits.universes} dunia kreatif, penyimpanan ${plan.limits.storageBytes / 1e9} GB, ${collabId}, ekspor MP4 1080p tanpa watermark. Generasi AI mengikuti model dan kebijakan konten yang disetujui. Langganan diperpanjang kecuali dibatalkan.`;
    products.push({
      env: `DODO_PRODUCT_SUB_${plan.code.toUpperCase()}${annual ? "_ANNUAL" : ""}_${suffix}`,
      sku,
      kind: "subscription",
      interval,
      cents,
      nameId: `Kisalora ${name} (${annual ? "Tahunan" : "Bulanan"})`,
      descriptionId,
      input: {
        ...common,
        name: `Kisalora ${name} (${annual ? "Annual" : "Monthly"})`,
        description,
        metadata: { kisalora_sku: sku },
        price: { ...fixed, type: "recurring_price", price: cents, payment_frequency_count: 1, payment_frequency_interval: annual ? "Year" : "Month", subscription_period_count: 20, subscription_period_interval: "Year", trial_period_days: 0 },
      },
    });
  }
}
for (const [code, pack] of Object.entries(topUps)) {
  const sku = `topup_${code}`;
  products.push({
    env: `DODO_PRODUCT_TOPUP_${code.toUpperCase()}_${suffix}`,
    sku,
    kind: "topup",
    interval: "month",
    cents: pack.priceCents,
    nameId: `Kisalora ${pack.name} (${pack.credits.toLocaleString("id-ID")} Kredit)`,
    descriptionId: `Paket sekali beli ${pack.credits.toLocaleString("id-ID")} kredit AI Kisalora, hanya untuk fitur AI Kisalora yang disetujui. Berlaku selama akun aktif, tidak dapat dipindahtangankan atau ditukar dengan uang.`,
    input: {
      ...common,
      name: `Kisalora ${pack.name} (${pack.credits.toLocaleString("en-US")} Credits)`,
      metadata: { kisalora_sku: sku },
      description: `One-time ${pack.credits.toLocaleString("en-US")} Kisalora AI credits for approved Kisalora AI features. Valid while your account is active, non-transferable and no cash value.`,
      price: { ...fixed, type: "one_time_price", price: pack.priceCents, pay_what_you_want: false },
    },
  });
}
const existing = [];
for await (const item of client.products.list({ brand_id: brandId, archived: false, page_size: 100 })) existing.push(item);
const matchedIds = new Set<string>();
for (const item of products) {
  const configuredId = process.env[item.env]?.trim();
  const matches = existing.filter((product) => product.product_id === configuredId || product.name === item.input.name || product.metadata?.kisalora_sku === item.sku);
  if (matches.length > 1) throw new Error(`Ambiguous product ${item.sku}.`);
  if (configuredId && !matches.some((product) => product.product_id === configuredId)) throw new Error(`Invalid existing mapping ${item.env}.`);
  let id = matches[0]?.product_id;
  if (!id && !apply) { console.log(`MISSING ${item.env}`); continue; }
  if (!id) {
    id = (await client.products.create(item.input)).product_id;
  } else if (apply) {
    const details = await client.products.retrieve(id);
    if (details.brand_id !== brandId) throw new Error(`Unexpected brand for ${item.sku}.`);
    await client.products.update(id, {
      name: item.input.name,
      description: item.input.description,
      receipt_note: receipt,
      tax_category: "saas",
      price: item.input.price,
      metadata: { ...details.metadata, kisalora_sku: item.sku },
    });
  }
  if (apply) {
    await client.products.translations.update("id", {
      id,
      name: item.nameId,
      description: item.descriptionId,
      receipt_note: receiptId,
    });
  }
  const verified = await client.products.retrieve(id);
  if (verified.brand_id !== brandId || verified.tax_category !== "saas") {
    throw new Error(`Unexpected brand or tax category for ${item.sku}.`);
  }
  await validateDodoProduct(client, id, item.kind, item.cents, item.interval);
  matchedIds.add(id);
  console.log(`${item.env}=${id}`);
}
const unmanaged = existing.filter((product) => !matchedIds.has(product.product_id));
if (unmanaged.length > 0) {
  console.warn(`WARNING: ${unmanaged.length} unmanaged active product(s) found under brand ${brand.name}: ${unmanaged.map((product) => `${product.product_id} (${product.name ?? "unnamed"})`).join(", ")}`);
}
console.log(`DODO_BUSINESS_ID_${suffix}=${me.business_id}`);
