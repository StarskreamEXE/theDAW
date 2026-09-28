import { capabilityTags, type ExtractModel, type useExtractorProvider } from "./useExtractorProvider";

/** `Label — vision · thinking · JSON`: what the model can do, read off the catalog. */
function optionText(entry: ExtractModel): string {
  const name = entry.label || entry.id;
  const tags = capabilityTags(entry.capabilities);
  return tags.length ? `${name} — ${tags.join(" · ")}` : name;
}

export function ProviderControls({ provider, setProvider, model, setModel, availableModels, isLoading, error }: ReturnType<typeof useExtractorProvider>) {
  const usable = availableModels.filter((entry) => entry.compatible);
  const unusable = availableModels.filter((entry) => !entry.compatible);
  const selected = usable.find((entry) => entry.id === model);
  const usableOptions = usable.map((entry) => <option key={entry.id} value={entry.id}>{optionText(entry)}</option>);
  return <>
    <div className="flex items-center gap-1.5">
      <label htmlFor="extract-provider" className="text-xs text-app-muted">Provider</label>
      <select id="extract-provider" name="extract-provider" value={provider}
        onChange={(event) => { if (event.target.value === "gemini" || event.target.value === "openrouter") setProvider(event.target.value); }}
        className="bg-app-surface text-app-main text-sm py-1.5 px-3 rounded border border-app-border outline-none focus:border-app-accent">
        <option value="gemini">Gemini</option><option value="openrouter">OpenRouter</option>
      </select>
    </div>
    <div className="flex items-center gap-1.5">
      <label htmlFor="extract-model" className="text-xs text-app-muted">Model</label>
      <select id="extract-model" name="extract-model" value={model} disabled={isLoading || usable.length === 0}
        title={selected ? optionText(selected) : undefined}
        onChange={(event) => setModel(event.target.value)}
        className="bg-app-surface text-app-main text-sm py-1.5 px-3 rounded border border-app-border outline-none focus:border-app-accent max-w-72">
        {usable.length === 0
          ? <option value="">{isLoading ? "Loading models…" : error || (provider === "openrouter" ? "No vision models available" : "No models available")}</option>
          : unusable.length === 0 ? usableOptions
            : <>
              <optgroup label={`Works with Extract (${usable.length})`}>{usableOptions}</optgroup>
              <optgroup label={`Can't run Extract (${unusable.length})`}>
                {unusable.map((entry) => (
                  <option key={entry.id} value={entry.id} disabled>{`${optionText(entry)} (${entry.reason ?? "incompatible"})`}</option>
                ))}
              </optgroup>
            </>}
      </select>
    </div>
  </>;
}
