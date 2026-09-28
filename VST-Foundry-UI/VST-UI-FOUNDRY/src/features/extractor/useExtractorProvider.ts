import { useEffect, useRef, useState } from "react";
import { LS_PROVIDER_KEYS } from "../../components/orb/constants";

export type ExtractProvider = "gemini" | "openrouter";
/** A model as the extractor picker sees it. `compatible` is whether it can run
 *  Extract at all; `reason` says why not when it cannot. */
export interface ExtractModel { id: string; label: string; capabilities: string[]; compatible: boolean; reason?: string }

const EXTRACT_DEFAULT_MODEL = "gemini-3.5-flash-lite";
const OPENROUTER_MODEL_PREFERENCE = [
  /^google\/gemini[^:]*flash[^:]*lite[^:]*$/,
  /^google\/gemini[^:]*flash[^:]*$/,
  /^google\/gemini/,
];

/** Short tags for the capabilities the server reads off OpenRouter's live
 *  catalog (`capabilitiesFromOpenRouterModel`), always in this order. */
const CAPABILITY_TAGS: [capability: string, tag: string][] = [
  ["vision", "vision"],
  ["reasoning", "thinking"],
  ["structured_output", "JSON"],
  ["tools", "tools"],
];

export function capabilityTags(capabilities: readonly string[]): string[] {
  return CAPABILITY_TAGS.filter(([capability]) => capabilities.includes(capability)).map(([, tag]) => tag);
}

/** Every Extract call sends the canvas as an image, so a model that cannot take
 *  image input cannot run it. Native Gemini models are all multimodal; an
 *  OpenRouter model has to say so in its catalog entry. */
export function extractCompatibility(provider: ExtractProvider, capabilities: readonly string[]): { compatible: boolean; reason?: string } {
  if (provider === "gemini" || capabilities.includes("vision")) return { compatible: true };
  return { compatible: false, reason: "no image input" };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function entries(value: unknown, field: string): unknown[] {
  if (Array.isArray(value)) return value;
  if (isRecord(value) && Array.isArray(value[field])) return value[field];
  return [];
}

function readApiKey(provider: ExtractProvider): string {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(LS_PROVIDER_KEYS) || "{}");
    return isRecord(parsed) && typeof parsed[provider] === "string" ? parsed[provider] : "";
  } catch {
    return "";
  }
}

/** Only a compatible model is ever chosen — not the remembered one, not a
 *  preference match, not the provider's default. */
export function chooseExtractorModel(provider: ExtractProvider, models: ExtractModel[], previous: string, defaultModel: string): string {
  const usable = models.filter((entry) => entry.compatible);
  if (usable.some((entry) => entry.id === previous)) return previous;
  if (provider === "openrouter") {
    for (const preference of OPENROUTER_MODEL_PREFERENCE) {
      const match = usable.find((entry) => preference.test(entry.id));
      if (match) return match.id;
    }
  } else if (usable.some((entry) => entry.id === EXTRACT_DEFAULT_MODEL)) return EXTRACT_DEFAULT_MODEL;
  return usable.find((entry) => entry.id === defaultModel)?.id || usable[0]?.id || "";
}

export function useExtractorProvider(isOpen: boolean) {
  const [provider, setProvider] = useState<ExtractProvider>("gemini");
  const previousModels = useRef<Partial<Record<ExtractProvider, string>>>({});
  const [state, setState] = useState({
    provider, apiKey: "", model: "", availableModels: [] as ExtractModel[],
    isLoading: true, error: "",
  });

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    const apiKey = readApiKey(provider);
    setState({ provider, apiKey, model: "", availableModels: [], isLoading: true, error: "" });
    const load = async () => {
      try {
        const url = `/api/assistant/models/${provider}${apiKey ? `?apiKey=${encodeURIComponent(apiKey)}` : ""}`;
        const response = await fetch(url);
        if (!response.ok) throw new Error("Models unavailable");
        const data: unknown = await response.json();
        // The whole catalog is kept: models that cannot run Extract are tagged
        // with the reason and listed after the ones that can, not dropped.
        const availableModels = entries(data, "models").flatMap((entry): ExtractModel[] => {
          if (!isRecord(entry) || typeof entry.id !== "string" || !entry.id) return [];
          const capabilities = Array.isArray(entry.capabilities)
            ? entry.capabilities.filter((capability): capability is string => typeof capability === "string") : [];
          return [{
            id: entry.id,
            label: typeof entry.label === "string" ? entry.label : entry.id,
            capabilities,
            ...extractCompatibility(provider, capabilities),
          }];
        });
        // Stable sort: compatible first, catalog order kept within each group.
        availableModels.sort((a, b) => Number(b.compatible) - Number(a.compatible));
        if (cancelled) return;
        let defaultModel = "";
        try {
          const defaultsResponse = await fetch("/api/assistant/providers");
          if (defaultsResponse.ok) {
            const defaults: unknown = await defaultsResponse.json();
            const entry = entries(defaults, "providers").find((candidate) => isRecord(candidate) && candidate.id === provider);
            if (isRecord(entry) && typeof entry.defaultModel === "string") defaultModel = entry.defaultModel;
          }
        } catch { defaultModel = ""; }
        if (cancelled) return;
        const model = chooseExtractorModel(provider, availableModels, previousModels.current[provider] || "", defaultModel);
        previousModels.current[provider] = model;
        setState({ provider, apiKey, model, availableModels, isLoading: false, error: "" });
      } catch {
        if (!cancelled) setState({ provider, apiKey, model: "", availableModels: [], isLoading: false, error: "Could not load models" });
      }
    };
    void load();
    return () => { cancelled = true; };
  }, [isOpen, provider]);

  const current = state.provider === provider ? state : {
    provider, apiKey: "", model: "", availableModels: [], isLoading: true, error: "",
  };
  const setModel = (model: string) => {
    if (!current.availableModels.some((entry) => entry.id === model && entry.compatible)) return;
    previousModels.current[provider] = model;
    setState((previous) => ({ ...previous, model }));
  };

  return { ...current, provider, setProvider, setModel, ready: !current.isLoading && !!current.model };
}
