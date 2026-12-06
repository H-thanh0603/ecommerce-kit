import { clinicPreset } from "@/presets/clinic";
import { fashionPreset } from "@/presets/fashion";
import { fnbPreset } from "@/presets/fnb";
import { spaPreset } from "@/presets/spa";
import { techPreset } from "@/presets/tech";
import type { IndustryPreset, IndustryPresetId } from "@/presets/types";

export type {
  IndustryPreset,
  IndustryPresetId,
  PresetBookingService,
  PresetCopy,
  PresetReview,
  PresetShowcase,
  SchemaOrgType,
} from "@/presets/types";

export const PRESETS: Record<IndustryPresetId, IndustryPreset> = {
  fashion: fashionPreset,
  fnb: fnbPreset,
  spa: spaPreset,
  clinic: clinicPreset,
  tech: techPreset,
};

export const PRESET_IDS: IndustryPresetId[] = ["fnb", "spa", "clinic", "tech", "fashion"];

export const PRESET_LIST: IndustryPreset[] = PRESET_IDS.map((id) => PRESETS[id]);

export function isPresetId(value: string | undefined | null): value is IndustryPresetId {
  return Boolean(value && value in PRESETS);
}

export function getPreset(id: string | undefined | null): IndustryPreset {
  if (isPresetId(id)) return PRESETS[id];
  return PRESETS.fashion;
}
