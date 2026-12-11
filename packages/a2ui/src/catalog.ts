import {
  CatalogConfig,
  ComponentPruningTransformer,
  FunctionPruningTransformer,
  InMemoryCatalogProvider,
} from "@a2ui/agent"

import basic from "../node_modules/@a2ui/web_core/src/v1_0/schemas/catalogs/basic/catalog.json" with { type: "json" }

export const COMPONENTS = [
  "Column",
  "Row",
  "Card",
  "Divider",
  "Text",
  "Button",
  "TextField",
  "CheckBox",
  "ChoicePicker",
] as const

export const FUNCTIONS = ["formatString", "required", "and", "or", "not"] as const

export const catalog = new CatalogConfig(new InMemoryCatalogProvider(basic, "v1.0").load(), [
  new ComponentPruningTransformer([...COMPONENTS]),
  new FunctionPruningTransformer([...FUNCTIONS]),
]).transformedCatalog
