// Keep per-model capabilities attached to the authoritative model catalog.
export function integrateCodexModelConfig(source: string): string {
  const boundary = `function modelOptions(availableModels, currentBaseModelId) {
  const options = availableModels.map((model) => ({
    value: model.id,
    name: formatModelDisplayName(model.displayName),
    description: model.description
  }));`;
  if (source.split(boundary).length !== 2) {
    throw new Error('Expected one Codex model options boundary');
  }
  source = source.replace(boundary, boundary.replace('description: model.description', `description: model.description,
    _meta: { farming: { modelConfig: {
      version: 1,
      reasoningOptions: model.supportedReasoningEfforts.map((option) => ({
        value: option.reasoningEffort,
        name: capitalize(option.reasoningEffort)
      }))
    } } }`));
  const replace = (from: string, to: string, count = 1) => {
    if (source.split(from).length !== count + 1) throw new Error(`Unexpected Codex model config boundary: ${from}`);
    source = source.replaceAll(from, to);
  };
  replace('withAirMeta(void 0, AIR_MODEL_REASONING_EFFORTS_KEY, efforts)',
    'withAirMeta(option._meta, AIR_MODEL_REASONING_EFFORTS_KEY, efforts)');
  replace('function modelSpeedTiers(model) {', `function modelTierOptions(model) {
  if (model?.serviceTiers?.length) return model.serviceTiers.map(({ id, name, description }) => ({ value: id, name, description }));
  return (model?.additionalSpeedTiers ?? []).map(tier => tier === "fast"
    ? { value: "priority", name: "Fast" } : { value: tier, name: capitalize(tier) });
}
function selectedServiceTier(options, tier) {
  const value = tier === "fast" ? "priority" : tier;
  return options.some(option => option.value === value) ? value : "default";
}
function modelSpeedTiers(model) {`);
  replace(
    'speedTier: speedTierFromServiceTier(metadata.currentServiceTier),\n      currentModelSpeedTiers: modelSpeedTiers(model),',
    'serviceTier: selectedServiceTier(modelTierOptions(model), metadata.currentServiceTier),\n      tierOptions: modelTierOptions(model),',
  );
  replace(
    '        { configId: FAST_MODE_CONFIG_ID, type: "boolean", value: previous.speedTier === "fast" },\n        { configId: ULTRAFAST_MODE_CONFIG_ID, type: "boolean", value: previous.speedTier === "ultrafast" },',
    '        { configId: FAST_MODE_CONFIG_ID, value: previous.serviceTier },',
  );
  replace(
    'currentServiceTier: previous.speedTier,',
    'currentServiceTier: previous.serviceTier === "default" ? null : previous.serviceTier,',
  );
  for (const model of ['currentModel', 'model']) {
    replace(`sessionState.currentModelSpeedTiers = modelSpeedTiers(${model});`, `sessionState.tierOptions = modelTierOptions(${model});
      sessionState.serviceTier = selectedServiceTier(sessionState.tierOptions, sessionState.serviceTier);`);
  }
  replace(`  applySpeedChange(sessionState, tier, params) {
    const value = params.value;
    if (typeof value !== "boolean" && value !== FAST_MODE_ON && value !== FAST_MODE_OFF) {
      throw RequestError.invalidParams();
    }
    const enabled = value === true || value === FAST_MODE_ON;
    sessionState.speedTier = changeSpeedTier(sessionState.speedTier, tier, enabled);
  }`, `  applySpeedChange(sessionState, _tier, params) {
    const value = params.value;
    const tier = value === true || value === FAST_MODE_ON ? (_tier === "ultrafast" ? "ultrafast" : "priority")
      : value === false || value === FAST_MODE_OFF ? "default" : value;
    if (tier !== selectedServiceTier(sessionState.tierOptions, tier)) throw RequestError.invalidParams();
    sessionState.serviceTier = tier;
  }`);
  replace(`    const speedTiers = sessionState.currentModelSpeedTiers;
    if (speedTiers.fast) {
      configOptions.push(createFastModeConfigOption(
        sessionState.speedTier === "fast",
        this.booleanConfigOptionsSupported
      ));
    }
    if (speedTiers.ultrafast) {
      configOptions.push(createUltrafastModeConfigOption(
        sessionState.speedTier === "ultrafast",
        speedTiers.ultrafast,
        this.booleanConfigOptionsSupported
      ));
    }`, `    if (sessionState.tierOptions.some(option => option.value !== "priority")) {
      configOptions.push({ id: FAST_MODE_CONFIG_ID, name: "Service tier", category: FAST_MODE_CATEGORY,
        type: "select", currentValue: sessionState.serviceTier,
        options: [{ value: "default", name: "Standard" }, ...sessionState.tierOptions] });
    } else if (sessionState.tierOptions.length) {
      configOptions.push(createFastModeConfigOption(
        sessionState.serviceTier === "priority",
        this.booleanConfigOptionsSupported
      ));
    }`);
  replace('resolveServiceTier(sessionState.speedTier, sessionState.currentModelSpeedTiers)', 'sessionState.serviceTier === "default" ? null : sessionState.serviceTier');
  for (const method of ['loadSession', 'resumeSession']) {
    const begin = source.indexOf(`  async ${method}(request, onSubscribed, previousInstructions, live) {`);
    const end = source.indexOf('\n  }', begin);
    const body = source.slice(begin, end);
    const resume = '    const response = await this.resumeThreadWithInstructions({';
    const catalog = '    const codexModels = await this.fetchAvailableModels();';
    if (begin < 0 || !body.includes(resume) || !body.includes(catalog)) throw new Error(`Unexpected Codex ${method} boundary`);
    source = source.slice(0, begin) + body.replace(catalog, '')
      .replace(resume, `${catalog}
    const savedModel = request._meta?.farming?.resumeModel;
${resume}
      ...(typeof savedModel === "string" && codexModels.some(item => item.id === savedModel) ? { model: savedModel } : {}),`)
      + source.slice(end);
  }
  return source;
}
