import { analyticsPath } from "./events";

export const CAMPAIGN_CHANNELS = {
  google_ads: "Google Ads",
  meta_ads: "Meta Ads",
  tiktok_ads: "TikTok Ads",
  bing_ads: "Microsoft Ads",
  paid_other: "Altre ADS",
  campaign_other: "Altre campagne UTM",
} as const;

export type CampaignChannel = keyof typeof CAMPAIGN_CHANNELS;

export const CLICK_ID_TYPES = ["gclid", "gbraid", "wbraid", "fbclid", "ttclid", "msclkid"] as const;
export type ClickIdType = (typeof CLICK_ID_TYPES)[number];

export type CampaignAttribution = {
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmContent?: string;
  utmTerm?: string;
  clickIdType?: ClickIdType;
  landingPath?: string;
};

const MAX_FIELD_LEN = 80;
const PAID_MEDIUM_RE = /^(?:cpc|ppc|paid|paid[_-]?social|paidsocial|paid[_-]?search|paidsearch|ads?|display|shopping|pmax|performance[_-]?max|retargeting|remarketing|sponsored|cpm|cpv)$/i;
const GOOGLE_CLICK_IDS = new Set<ClickIdType>(["gclid", "gbraid", "wbraid"]);

function cleanCampaignToken(value: unknown, maxLen = MAX_FIELD_LEN): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value
    .trim()
    .replace(/[\u0000-\u001f\u007f<>'"`\\]/g, "")
    .replace(/\s+/g, " ")
    .slice(0, maxLen)
    .trim();
  return normalized.length ? normalized : undefined;
}

function cleanClickIdType(value: unknown): ClickIdType | undefined {
  if (typeof value !== "string") return undefined;
  const lower = value.trim().toLowerCase();
  return (CLICK_ID_TYPES as readonly string[]).includes(lower) ? (lower as ClickIdType) : undefined;
}

export function sanitizeCampaignAttribution(input: unknown): CampaignAttribution | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  const utmSource = cleanCampaignToken(raw.utmSource)?.toLowerCase();
  const utmMedium = cleanCampaignToken(raw.utmMedium)?.toLowerCase();
  const utmCampaign = cleanCampaignToken(raw.utmCampaign);
  const utmContent = cleanCampaignToken(raw.utmContent);
  const utmTerm = cleanCampaignToken(raw.utmTerm);
  const clickIdType = cleanClickIdType(raw.clickIdType);
  const landingPath = typeof raw.landingPath === "string" && raw.landingPath.trim()
    ? analyticsPath(raw.landingPath.trim())
    : undefined;

  if (!utmSource && !utmMedium && !utmCampaign && !utmContent && !utmTerm && !clickIdType) {
    return null;
  }

  return {
    ...(utmSource ? { utmSource } : {}),
    ...(utmMedium ? { utmMedium } : {}),
    ...(utmCampaign ? { utmCampaign } : {}),
    ...(utmContent ? { utmContent } : {}),
    ...(utmTerm ? { utmTerm } : {}),
    ...(clickIdType ? { clickIdType } : {}),
    ...(landingPath ? { landingPath } : {}),
  };
}

export function parseCampaignFromSearch(search: string, pathname?: string | null): CampaignAttribution | null {
  if (!search) return null;
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  } catch {
    return null;
  }

  let clickIdType: ClickIdType | undefined;
  for (const key of CLICK_ID_TYPES) {
    const val = params.get(key);
    if (val && val.trim().length > 0) {
      clickIdType = key;
      break;
    }
  }

  return sanitizeCampaignAttribution({
    utmSource: params.get("utm_source") ?? undefined,
    utmMedium: params.get("utm_medium") ?? undefined,
    utmCampaign: params.get("utm_campaign") ?? undefined,
    utmContent: params.get("utm_content") ?? undefined,
    utmTerm: params.get("utm_term") ?? undefined,
    clickIdType,
    landingPath: pathname ?? undefined,
  });
}

export function isPaidCampaign(campaign: CampaignAttribution): boolean {
  if (campaign.utmMedium && PAID_MEDIUM_RE.test(campaign.utmMedium)) return true;
  if (campaign.clickIdType && (GOOGLE_CLICK_IDS.has(campaign.clickIdType) || campaign.clickIdType === "ttclid" || campaign.clickIdType === "msclkid")) {
    return true;
  }
  const source = campaign.utmSource ?? "";
  if (/(?:google[_-]?ads|meta[_-]?ads|fb[_-]?ads|ig[_-]?ads|instagram[_-]?ads|facebook[_-]?ads|tiktok[_-]?ads)/i.test(source)) {
    return true;
  }
  return false;
}

/**
 * Only returns a campaign grouping key for intentional campaigns (UTM tags) or
 * unmistakable paid click-IDs (gclid/gbraid/wbraid/ttclid/msclkid). Bare fbclid
 * without any UTM parameters is often added to organic Facebook/Instagram links,
 * so it is not promoted to a campaign row on its own.
 */
export function hasTrackableCampaign(campaign: CampaignAttribution | null | undefined): campaign is CampaignAttribution {
  if (!campaign) return false;
  if (campaign.utmCampaign || campaign.utmSource || campaign.utmMedium) return true;
  return Boolean(
    campaign.clickIdType &&
      (GOOGLE_CLICK_IDS.has(campaign.clickIdType) || campaign.clickIdType === "ttclid" || campaign.clickIdType === "msclkid"),
  );
}

export function classifyCampaignChannel(campaign: CampaignAttribution): {
  channel: CampaignChannel;
  channelLabel: string;
  isPaid: boolean;
} {
  const paid = isPaidCampaign(campaign);
  const source = (campaign.utmSource ?? "").toLowerCase();

  if (
    (campaign.clickIdType && GOOGLE_CLICK_IDS.has(campaign.clickIdType)) ||
    (paid && (source === "google" || source.includes("google") || source === "adwords" || source === "gads"))
  ) {
    return { channel: "google_ads", channelLabel: CAMPAIGN_CHANNELS.google_ads, isPaid: true };
  }

  if (
    paid &&
    (source === "meta" ||
      source === "ig" ||
      source === "fb" ||
      source.includes("instagram") ||
      source.includes("facebook") ||
      source.includes("meta") ||
      campaign.clickIdType === "fbclid")
  ) {
    return { channel: "meta_ads", channelLabel: CAMPAIGN_CHANNELS.meta_ads, isPaid: true };
  }

  if (campaign.clickIdType === "ttclid" || (paid && source.includes("tiktok"))) {
    return { channel: "tiktok_ads", channelLabel: CAMPAIGN_CHANNELS.tiktok_ads, isPaid: true };
  }

  if (campaign.clickIdType === "msclkid" || (paid && (source.includes("bing") || source.includes("microsoft")))) {
    return { channel: "bing_ads", channelLabel: CAMPAIGN_CHANNELS.bing_ads, isPaid: true };
  }

  if (paid) {
    return { channel: "paid_other", channelLabel: CAMPAIGN_CHANNELS.paid_other, isPaid: true };
  }

  return { channel: "campaign_other", channelLabel: CAMPAIGN_CHANNELS.campaign_other, isPaid: false };
}

export function campaignDisplayKey(campaign: CampaignAttribution): {
  key: string;
  label: string;
  source: string;
  medium: string;
} {
  const { channel } = classifyCampaignChannel(campaign);
  const source =
    campaign.utmSource ||
    (channel === "google_ads"
      ? "google"
      : channel === "meta_ads"
        ? "meta"
        : channel === "tiktok_ads"
          ? "tiktok"
          : channel === "bing_ads"
            ? "bing"
            : "diretto");
  const medium =
    campaign.utmMedium ||
    (channel === "google_ads" || channel === "bing_ads"
      ? "cpc"
      : channel === "meta_ads" || channel === "tiktok_ads"
        ? "paid_social"
        : "utm");
  const label =
    campaign.utmCampaign ||
    (channel === "google_ads"
      ? "Google Ads (auto-tag)"
      : channel === "tiktok_ads"
        ? "TikTok Ads (auto-tag)"
        : channel === "bing_ads"
          ? "Microsoft Ads (auto-tag)"
          : `${source} / ${medium}`);
  const key = `${label.toLowerCase()}::${source.toLowerCase()}::${medium.toLowerCase()}`;
  return { key, label, source, medium };
}

export function campaignAcquisitionHint(campaign: CampaignAttribution | null | undefined): "google" | "instagram" | "facebook" | null {
  if (!campaign) return null;
  const source = (campaign.utmSource ?? "").toLowerCase();
  if (source === "instagram" || source === "ig" || source.includes("instagram")) return "instagram";
  if (source === "facebook" || source === "fb" || source.includes("facebook")) return "facebook";
  if (source === "google" || source.includes("google") || source === "adwords" || source === "gads") return "google";
  if (campaign.clickIdType && GOOGLE_CLICK_IDS.has(campaign.clickIdType)) return "google";
  if (campaign.clickIdType === "fbclid") return "facebook";
  return null;
}

export function buildCampaignUrl(input: {
  baseUrl: string;
  path: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  utmContent?: string;
  utmTerm?: string;
}): string {
  const normalizedBase = input.baseUrl.replace(/\/+$/, "");
  const cleanPath = input.path.startsWith("/") ? input.path : `/${input.path}`;
  const url = new URL(`${normalizedBase}${cleanPath}`);
  const slugify = (v: string) =>
    v
      .trim()
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, MAX_FIELD_LEN);

  const source = slugify(input.utmSource);
  const medium = slugify(input.utmMedium);
  const campaign = slugify(input.utmCampaign);
  const content = input.utmContent ? slugify(input.utmContent) : "";
  const term = input.utmTerm ? slugify(input.utmTerm) : "";

  if (source) url.searchParams.set("utm_source", source);
  if (medium) url.searchParams.set("utm_medium", medium);
  if (campaign) url.searchParams.set("utm_campaign", campaign);
  if (content) url.searchParams.set("utm_content", content);
  if (term) url.searchParams.set("utm_term", term);
  return url.toString();
}
