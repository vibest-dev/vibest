import { Schema } from "effect"

export const LOCAL_PATH_FORMAT = "local-path"

export const LocalPath = Schema.String.annotate({ format: LOCAL_PATH_FORMAT })
