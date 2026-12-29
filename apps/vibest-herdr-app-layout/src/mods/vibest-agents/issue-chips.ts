import type { IssueRow } from "@vibest/state/issues"

import { controlName, withControlNames } from "../../shared/control-name.ts"

export const namedChips = ({ issue, chips }: Pick<IssueRow, "issue" | "chips">) =>
  withControlNames(chips, (chip) => controlName(chip.name, `for I-${issue.number}`)).map((chip) =>
    chip.note ? { ...chip, controlName: `${chip.controlName}. ${chip.note}` } : chip,
  )
