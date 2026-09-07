import { getPinoriaEffectDefinition, listPinoriaEffectDefinitions, type PinoriaEffectDefinition } from "../domain/pinoria-effect-catalog";

export class PinoriaEffectCatalogService {
  catalog(): PinoriaEffectDefinition[] {
    return listPinoriaEffectDefinitions();
  }

  get(key: string): PinoriaEffectDefinition | null {
    const definition = getPinoriaEffectDefinition(key);
    return definition ? { ...definition, capabilities: [...definition.capabilities] } : null;
  }
}
