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
  if (model?.serviceTiers?.length) return model.serviceTiers.map(({ id, name, description }) => ({ value: id === "fast" ? "priority" : id, name, description }));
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
  replace('{ configId: SPEED_CONFIG_ID, value: previous.speedTier ?? SPEED_OFF }',
    '{ configId: SPEED_CONFIG_ID, value: previous.serviceTier }');
  replace(
    'currentServiceTier: previous.speedTier,',
    'currentServiceTier: previous.serviceTier === "default" ? null : previous.serviceTier,',
  );
  for (const model of ['currentModel', 'model']) {
    replace(`sessionState.currentModelSpeedTiers = modelSpeedTiers(${model});`, `sessionState.tierOptions = modelTierOptions(${model});
      sessionState.serviceTier = selectedServiceTier(sessionState.tierOptions, sessionState.serviceTier);`);
  }
  replace(`  applySpeedChange(sessionState, params) {
    const speedTier = parseSpeedValue(params.value);
    if (speedTier === void 0) {
      throw RequestError.invalidParams();
    }
    sessionState.speedTier = speedTier;
  }`, `  applySpeedChange(sessionState, params) {
    const value = params.value;
    const tier = value === true || value === "on" || value === "fast" ? "priority"
      : value === false || value === SPEED_OFF ? "default" : value;
    if (tier !== selectedServiceTier(sessionState.tierOptions, tier)) throw RequestError.invalidParams();
    sessionState.serviceTier = tier;
  }`);
  replace(`    const speedOption = createSpeedConfigOption(sessionState.speedTier, sessionState.currentModelSpeedTiers);
    if (speedOption !== null) {
      configOptions.push(speedOption);
    }`, `    if (sessionState.tierOptions.length) {
      configOptions.push({ id: SPEED_CONFIG_ID, name: "Service tier", category: SPEED_CATEGORY,
        type: "select", currentValue: sessionState.serviceTier,
        options: [{ value: "default", name: "Standard" }, ...sessionState.tierOptions] });
    }`);
  replace('resolveServiceTier(sessionState.speedTier, sessionState.currentModelSpeedTiers)', 'sessionState.serviceTier === "default" ? null : sessionState.serviceTier');
  // Load and resume share the same restoration path and one model catalog.
  replace('    const restoreModel = this.canRestoreModel(thread, modelProvider);', `    const models = await this.fetchAvailableModels();
    const savedModel = request._meta?.farming?.resumeModel;
    const restoreModel = this.canRestoreModel(thread, modelProvider);`);
  replace('      ...!restoreModel && { modelProvider },', `      ...!restoreModel && { modelProvider },
      ...(typeof savedModel === "string" && models.some(item => item.id === savedModel) ? { model: savedModel } : {}),`);
  replace('      response,\n      sessionId: request.sessionId,', '      response, models,\n      sessionId: request.sessionId,');
  replace('    const { response, ...metadata } = await this.restoreSession(request, onSubscribed, options);',
    '    const { response, models, ...metadata } = await this.restoreSession(request, onSubscribed, options);', 2);
  replace('    const models = await this.fetchAvailableModels();\n    const sessionTitle', '    const sessionTitle');
  replace('    const models = await this.fetchAvailableModels();\n    return {\n      ...metadata,', '    return {\n      ...metadata,');
  return source;
}
