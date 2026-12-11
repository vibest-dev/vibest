import {
  CatalogConfig,
  ComponentPruningTransformer,
  FunctionPruningTransformer,
  InMemoryCatalogProvider,
} from "@a2ui/agent"

import basic from "../node_modules/@a2ui/web_core/src/v1_0/schemas/catalogs/basic/catalog.json" with { type: "json" }
import { COMPONENTS, FUNCTIONS } from "./components.ts"

export const catalog = new CatalogConfig(new InMemoryCatalogProvider(basic, "v1.0").load(), [
  new ComponentPruningTransformer([...COMPONENTS]),
  new FunctionPruningTransformer([...FUNCTIONS]),
]).transformedCatalog
