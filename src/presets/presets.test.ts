import { describe, expect, it } from "vitest";
import { siteConfig } from "@/config/site";
import { getPreset, isPresetId, PRESET_IDS, PRESET_LIST } from "@/presets";

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

describe("industry vertical presets", () => {
  it("exposes all 5 freelance presets (fnb, spa, clinic, tech, fashion)", () => {
    expect(PRESET_IDS).toEqual(["fnb", "spa", "clinic", "tech", "fashion"]);
    expect(PRESET_LIST).toHaveLength(5);
    expect(isPresetId("fnb")).toBe(true);
    expect(isPresetId("unknown")).toBe(false);
    expect(getPreset("unknown").id).toBe("fashion");
  });

  it("validates theme hex colors, feature keys, unique slugs, and category references for every preset", () => {
    const validFeatureKeys = new Set(Object.keys(siteConfig.features));

    for (const preset of PRESET_LIST) {
      // Theme colors
      for (const [k, hex] of Object.entries(preset.theme)) {
        expect(hex, `${preset.id}.theme.${k}`).toMatch(HEX_RE);
      }

      // Feature keys exist in siteConfig.features
      for (const key of Object.keys(preset.features)) {
        expect(validFeatureKeys.has(key), `${preset.id}.features.${key}`).toBe(true);
      }

      // Categories & products referential integrity
      const catSlugs = new Set(preset.seed.categories.map((c) => c.slug));
      expect(catSlugs.size).toBe(preset.seed.categories.length);
      expect(preset.seed.products.length).toBeGreaterThanOrEqual(4);

      const prodSlugs = new Set<string>();
      const prodIds = new Set<string>();
      for (const p of preset.seed.products) {
        expect(catSlugs.has(p.category), `${preset.id} product ${p.slug} -> cat ${p.category}`).toBe(true);
        expect(prodSlugs.has(p.slug), `${preset.id} duplicate product slug ${p.slug}`).toBe(false);
        expect(prodIds.has(p.id), `${preset.id} duplicate product id ${p.id}`).toBe(false);
        expect(p.price).toBeGreaterThan(0);
        prodSlugs.add(p.slug);
        prodIds.add(p.id);
      }

      // Reviews point to existing products in that preset
      for (const r of preset.seed.reviews) {
        expect(prodIds.has(r.productId), `${preset.id} review ${r.id} -> product ${r.productId}`).toBe(true);
      }

      // Booking services & copy completeness
      expect(preset.bookingServices.length).toBeGreaterThan(0);
      expect(preset.copy.perks).toHaveLength(3);
      expect(preset.copy.marquee.length).toBeGreaterThanOrEqual(3);
      expect(preset.pitchPoints.length).toBeGreaterThanOrEqual(3);
    }
  });

  it("maps industry-appropriate Schema.org types", () => {
    expect(getPreset("fnb").schemaType).toBe("Restaurant");
    expect(getPreset("spa").schemaType).toBe("BeautySalon");
    expect(getPreset("clinic").schemaType).toBe("MedicalClinic");
    expect(getPreset("tech").schemaType).toBe("Store");
    expect(getPreset("fashion").schemaType).toBe("Store");
  });
});
